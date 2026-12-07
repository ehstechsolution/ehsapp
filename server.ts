import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type AuthUserContext,
  buildDocumentName,
  commitFirestoreWrites,
  getFirebaseProjectInfo,
  getFirestoreDocument,
  OperationType,
  refreshFirebaseIdToken,
  renderGoogleAuthPopupHtml,
  runFirestoreQuery,
  testFirestoreConnection,
  toFirestoreFields,
  verifyFirebaseIdToken,
} from './server/firebaseRest.ts';
import {
  BLUEPRINT_LIMITS,
  buildDirectRoomId,
  generateSafeId,
  isValidId,
  sanitizePhotoUrl,
  sanitizeString,
} from './server/validation.ts';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

interface SessionRecord {
  id: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
  user: AuthUserContext;
}

interface AuthenticatedRequest extends Request {
  sessionRecord?: SessionRecord;
}

interface RoomRecord extends Record<string, unknown> {
  id: string;
  name: string;
  description: string;
  type: 'channel' | 'direct';
  isPublic: boolean;
  ownerId: string;
  lastMessageText: string;
  lastMessageAuthor: string;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

interface RoomMemberRecord extends Record<string, unknown> {
  userId: string;
  roomId: string;
  displayName: string;
  photoURL: string;
  role: 'owner' | 'member';
  joinedAt: string;
}

interface MessageRecord extends Record<string, unknown> {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderPhoto: string;
  text: string;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UserProfileRecord extends Record<string, unknown> {
  uid: string;
  displayName: string;
  photoURL: string;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

const SESSION_COOKIE_NAME = 'zl_session';
const sessions = new Map<string, SessionRecord>();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function buildCookieString(req: Request, value: string, maxAgeSeconds: number): string {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

async function getValidSession(sessionId: string | undefined): Promise<SessionRecord | null> {
  if (!sessionId) return null;
  const session = sessions.get(sessionId);
  if (!session) return null;

  if (Date.now() > session.expiresAt - 120_000) {
    try {
      const refreshed = await refreshFirebaseIdToken(session.refreshToken);
      session.idToken = refreshed.idToken;
      session.refreshToken = refreshed.refreshToken;
      session.expiresAt = Date.now() + refreshed.expiresIn * 1000;
    } catch {
      sessions.delete(sessionId);
      return null;
    }
  }
  return session;
}

function verifyMutationOrigin(req: Request): boolean {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'ZLChat') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      return parsed.host === host;
    } catch {
      return false;
    }
  }
  return false;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  const session = await getValidSession(cookies[SESSION_COOKIE_NAME]);
  if (!session) {
    res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
    return;
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !verifyMutationOrigin(req)) {
    res.status(403).json({ error: 'Origem da requisição não autorizada.' });
    return;
  }
  req.sessionRecord = session;
  next();
}

async function ensureUserDocuments(idToken: string, user: AuthUserContext) {
  const privatePath = `users/${user.uid}`;
  const publicPath = `userProfiles/${user.uid}`;

  const [existingPrivate, existingPublic] = await Promise.all([
    getFirestoreDocument(idToken, privatePath, user),
    getFirestoreDocument(idToken, publicPath, user),
  ]);

  const writes = [];

  if (!existingPrivate) {
    writes.push({
      update: {
        name: buildDocumentName(privatePath),
        fields: toFirestoreFields({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
        }),
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
      ],
      currentDocument: { exists: false },
    });
  } else {
    writes.push({
      update: {
        name: buildDocumentName(privatePath),
        fields: toFirestoreFields({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
          createdAt: existingPrivate.createdAt,
        }),
      },
      updateMask: { fieldPaths: ['displayName', 'photoURL'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const }],
      currentDocument: { exists: true },
    });
  }

  if (!existingPublic) {
    writes.push({
      update: {
        name: buildDocumentName(publicPath),
        fields: toFirestoreFields({
          uid: user.uid,
          displayName: user.displayName,
          photoURL: user.photoURL,
          isPublic: true,
        }),
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
      ],
      currentDocument: { exists: false },
    });
  } else {
    writes.push({
      update: {
        name: buildDocumentName(publicPath),
        fields: toFirestoreFields({
          uid: user.uid,
          displayName: user.displayName,
          photoURL: user.photoURL,
          isPublic: true,
          createdAt: existingPublic.createdAt,
        }),
      },
      updateMask: { fieldPaths: ['displayName', 'photoURL', 'isPublic'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const }],
      currentDocument: { exists: true },
    });
  }

  await commitFirestoreWrites(idToken, writes, OperationType.WRITE, privatePath, user);
}

async function ensureDefaultGeneralRoom(idToken: string, user: AuthUserContext) {
  const roomId = 'geral';
  const existing = await getFirestoreDocument<RoomRecord>(idToken, `rooms/${roomId}`, user);
  if (existing) return existing;

  const writes = [
    {
      update: {
        name: buildDocumentName(`rooms/${roomId}`),
        fields: toFirestoreFields({
          id: roomId,
          name: 'Geral',
          description: 'Canal principal do workspace ZL Chat com histórico salvo na nuvem.',
          type: 'channel',
          isPublic: true,
          ownerId: user.uid,
          lastMessageText: 'Canal criado. Envie a primeira mensagem.',
          lastMessageAuthor: user.displayName,
        }),
      },
      updateTransforms: [
        { fieldPath: 'lastMessageAt', setToServerValue: 'REQUEST_TIME' as const },
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
      ],
      currentDocument: { exists: false },
    },
    {
      update: {
        name: buildDocumentName(`rooms/${roomId}/members/${user.uid}`),
        fields: toFirestoreFields({
          userId: user.uid,
          roomId,
          displayName: user.displayName,
          photoURL: user.photoURL,
          role: 'owner',
        }),
      },
      updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
      currentDocument: { exists: false },
    },
    {
      update: {
        name: buildDocumentName(`users/${user.uid}/memberships/${roomId}`),
        fields: toFirestoreFields({
          userId: user.uid,
          roomId,
          role: 'owner',
        }),
      },
      updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
      currentDocument: { exists: false },
    },
  ];

  try {
    const commitTime = await commitFirestoreWrites(
      idToken,
      writes,
      OperationType.CREATE,
      `rooms/${roomId}`,
      user
    );
    return {
      id: roomId,
      name: 'Geral',
      description: 'Canal principal do workspace ZL Chat com histórico salvo na nuvem.',
      type: 'channel',
      isPublic: true,
      ownerId: user.uid,
      lastMessageText: 'Canal criado. Envie a primeira mensagem.',
      lastMessageAuthor: user.displayName,
      lastMessageAt: commitTime,
      createdAt: commitTime,
      updatedAt: commitTime,
    } as RoomRecord;
  } catch {
    return getFirestoreDocument<RoomRecord>(idToken, `rooms/${roomId}`, user);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  const httpServer = http.createServer(app);

  // Real-time WebSocket hub attached to the HTTP server
  const wss = new WebSocketServer({ noServer: true });

  interface WsClientState {
    user: AuthUserContext;
    roomId: string | null;
    sessionId: string;
  }

  const wsClients = new Map<WebSocket, WsClientState>();

  function getOnlineUsersList(roomId?: string) {
    const unique = new Map<string, { uid: string; displayName: string; photoURL: string }>();
    for (const state of wsClients.values()) {
      if (!roomId || state.roomId === roomId) {
        unique.set(state.user.uid, {
          uid: state.user.uid,
          displayName: state.user.displayName,
          photoURL: state.user.photoURL,
        });
      }
    }
    return Array.from(unique.values());
  }

  function broadcastToRoom(roomId: string, payload: unknown, excludeSocket?: WebSocket) {
    const raw = JSON.stringify(payload);
    for (const [client, state] of wsClients.entries()) {
      if (client !== excludeSocket && client.readyState === WebSocket.OPEN && state.roomId === roomId) {
        client.send(raw);
      }
    }
  }

  function broadcastGlobalPresence() {
    const online = getOnlineUsersList();
    const raw = JSON.stringify({ type: 'presence:global', onlineUsers: online });
    for (const client of wsClients.keys()) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }

  function broadcastRoomPresence(roomId: string) {
    const online = getOnlineUsersList(roomId);
    broadcastToRoom(roomId, { type: 'presence:room', roomId, onlineUsers: online });
  }

  function broadcastToUsers(targetUids: string[] | 'all', payload: unknown) {
    const raw = JSON.stringify(payload);
    for (const [client, state] of wsClients.entries()) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (targetUids === 'all' || targetUids.includes(state.user.uid)) {
        client.send(raw);
      }
    }
  }

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const sessionId = cookies[SESSION_COOKIE_NAME];
      const session = await getValidSession(sessionId);

      if (!session) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, session);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, session: SessionRecord) => {
    wsClients.set(ws, {
      user: session.user,
      roomId: null,
      sessionId: session.id,
    });

    ws.send(
      JSON.stringify({
        type: 'connected',
        onlineUsers: getOnlineUsersList(),
      })
    );
    broadcastGlobalPresence();

    ws.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as { type?: string; roomId?: string };
        const state = wsClients.get(ws);
        if (!state) return;

        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
          return;
        }

        if (msg.type === 'room:subscribe' && isValidId(msg.roomId)) {
          const activeSession = await getValidSession(state.sessionId);
          if (!activeSession) {
            ws.close(4001, 'Session expired');
            return;
          }
          // Verify authorization against Firestore before subscribing
          const room = await getFirestoreDocument<RoomRecord>(
            activeSession.idToken,
            `rooms/${msg.roomId}`,
            activeSession.user
          );
          if (!room) {
            ws.send(JSON.stringify({ type: 'error', message: 'Sala não encontrada ou acesso negado.' }));
            return;
          }
          const prevRoom = state.roomId;
          state.roomId = msg.roomId;
          if (prevRoom && prevRoom !== msg.roomId) {
            broadcastRoomPresence(prevRoom);
          }
          broadcastRoomPresence(msg.roomId);
          return;
        }

        if (msg.type === 'typing:start' && state.roomId && msg.roomId === state.roomId) {
          broadcastToRoom(
            state.roomId,
            {
              type: 'typing:update',
              roomId: state.roomId,
              userId: state.user.uid,
              displayName: state.user.displayName,
              isTyping: true,
            },
            ws
          );
          return;
        }

        if (msg.type === 'typing:stop' && state.roomId && msg.roomId === state.roomId) {
          broadcastToRoom(
            state.roomId,
            {
              type: 'typing:update',
              roomId: state.roomId,
              userId: state.user.uid,
              displayName: state.user.displayName,
              isTyping: false,
            },
            ws
          );
        }
      } catch {
        // Ignore malformed websocket frames
      }
    });

    ws.on('close', () => {
      const state = wsClients.get(ws);
      wsClients.delete(ws);
      if (state?.roomId) {
        broadcastToRoom(state.roomId, {
          type: 'typing:update',
          roomId: state.roomId,
          userId: state.user.uid,
          displayName: state.user.displayName,
          isTyping: false,
        });
        broadcastRoomPresence(state.roomId);
      }
      broadcastGlobalPresence();
    });
  });

  // Health route
  app.get('/api/health', (_req, res) => {
    const info = getFirebaseProjectInfo();
    res.json({ ok: true, service: 'ZL Chat', projectId: info.projectId });
  });

  // Server-served Google Auth bridge popup (keeps all Firebase config strictly off src/ frontend)
  app.get('/api/auth/google/popup', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(renderGoogleAuthPopupHtml());
  });

  // Exchange Firebase ID token for HttpOnly server session
  app.post('/api/auth/session', async (req, res) => {
    if (!verifyMutationOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição não autorizada.' });
      return;
    }

    const { idToken, refreshToken } = req.body as { idToken?: unknown; refreshToken?: unknown };
    if (typeof idToken !== 'string' || idToken.length < 20 || typeof refreshToken !== 'string' || !refreshToken) {
      res.status(400).json({ error: 'Credenciais de sessão inválidas.' });
      return;
    }

    try {
      const decoded = await verifyFirebaseIdToken(idToken);
      if (!decoded.email || decoded.email_verified !== true) {
        res.status(403).json({ error: 'A conta Google precisa ter um e-mail verificado.' });
        return;
      }

      const displayName =
        sanitizeString(decoded.name, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX) ||
        decoded.email.split('@')[0].slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
      const photoURL = sanitizePhotoUrl(decoded.picture);

      const user: AuthUserContext = {
        uid: decoded.uid,
        email: decoded.email.slice(0, BLUEPRINT_LIMITS.EMAIL_MAX),
        emailVerified: true,
        displayName,
        photoURL,
        providerId: decoded.firebase?.sign_in_provider || 'google.com',
      };

      await ensureUserDocuments(idToken, user);

      const sessionId = crypto.randomBytes(32).toString('hex');
      const expMs = decoded.exp ? decoded.exp * 1000 : Date.now() + 3600_000;

      sessions.set(sessionId, {
        id: sessionId,
        idToken,
        refreshToken,
        expiresAt: expMs,
        user,
      });

      res.setHeader('Set-Cookie', buildCookieString(req, sessionId, 60 * 60 * 24 * 7));
      res.json({
        user: {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
        },
      });
    } catch (err) {
      console.error('Auth session error:', err);
      res.status(401).json({ error: 'Não foi possível verificar o token de autenticação.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.sessionRecord!.user;
    res.json({
      user: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
      },
      onlineUsers: getOnlineUsersList(),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!verifyMutationOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid) {
      sessions.delete(sid);
    }
    res.setHeader('Set-Cookie', buildCookieString(req, '', 0));
    res.json({ ok: true });
  });

  // Public directory of users (zero PII)
  app.get('/api/users', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    try {
      const profiles = await runFirestoreQuery<UserProfileRecord>(
        idToken,
        null,
        {
          from: [{ collectionId: 'userProfiles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'isPublic' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          limit: 50,
        },
        user
      );

      const onlineIds = new Set(getOnlineUsersList().map((u) => u.uid));
      res.json({
        users: profiles
          .filter((p) => p.uid !== user.uid)
          .map((p) => ({
            uid: p.uid,
            displayName: p.displayName,
            photoURL: p.photoURL,
            online: onlineIds.has(p.uid),
          })),
      });
    } catch (err) {
      console.error('List users error:', err);
      res.status(500).json({ error: 'Erro ao carregar diretório de usuários.' });
    }
  });

  // List public channels + user's private/direct rooms
  app.get('/api/rooms', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    try {
      const [publicRooms, memberships] = await Promise.all([
        runFirestoreQuery<RoomRecord>(
          idToken,
          null,
          {
            from: [{ collectionId: 'rooms' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'isPublic' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
            limit: 50,
          },
          user
        ),
        runFirestoreQuery<{ roomId: string }>(
          idToken,
          `users/${user.uid}`,
          {
            from: [{ collectionId: 'memberships' }],
            limit: 50,
          },
          user
        ),
      ]);

      const roomMap = new Map<string, RoomRecord>();
      for (const r of publicRooms) {
        roomMap.set(r.id, r);
      }

      if (roomMap.size === 0) {
        const defaultRoom = await ensureDefaultGeneralRoom(idToken, user);
        if (defaultRoom) {
          roomMap.set(defaultRoom.id, defaultRoom);
        }
      }

      const missingRoomIds = memberships
        .map((m) => m.roomId)
        .filter((rid) => isValidId(rid) && !roomMap.has(rid));

      if (missingRoomIds.length > 0) {
        const privateRooms = await Promise.all(
          missingRoomIds.map((rid) =>
            getFirestoreDocument<RoomRecord>(idToken, `rooms/${rid}`, user).catch(() => null)
          )
        );
        for (const r of privateRooms) {
          if (r) {
            roomMap.set(r.id, r);
          }
        }
      }

      // Enrich direct conversations with peer display name and avatar
      const roomsList = await Promise.all(
        Array.from(roomMap.values()).map(async (room) => {
          if (room.type === 'direct') {
            try {
              const members = await runFirestoreQuery<RoomMemberRecord>(
                idToken,
                `rooms/${room.id}`,
                { from: [{ collectionId: 'members' }], limit: 10 },
                user
              );
              const peer = members.find((m) => m.userId !== user.uid);
              if (peer) {
                return {
                  ...room,
                  name: peer.displayName,
                  peerPhoto: peer.photoURL,
                  peerId: peer.userId,
                };
              }
            } catch {
              // Fallback to stored room name
            }
          }
          return room;
        })
      );

      roomsList.sort((a, b) => {
        const tA = new Date(a.lastMessageAt || a.createdAt).getTime();
        const tB = new Date(b.lastMessageAt || b.createdAt).getTime();
        return tB - tA;
      });

      res.json({ rooms: roomsList });
    } catch (err) {
      console.error('List rooms error:', err);
      res.status(500).json({ error: 'Erro ao carregar conversas da nuvem.' });
    }
  });

  // Create channel or 1:1 direct conversation
  app.post('/api/rooms', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const body = req.body as {
      type?: unknown;
      name?: unknown;
      description?: unknown;
      isPublic?: unknown;
      targetUserId?: unknown;
    };

    const roomType = body.type === 'direct' ? 'direct' : 'channel';

    try {
      if (roomType === 'direct') {
        if (!isValidId(body.targetUserId) || body.targetUserId === user.uid) {
          res.status(400).json({ error: 'Selecione um usuário válido para iniciar conversa.' });
          return;
        }
        const targetUid = body.targetUserId;
        const targetProfile = await getFirestoreDocument<UserProfileRecord>(
          idToken,
          `userProfiles/${targetUid}`,
          user
        );
        if (!targetProfile) {
          res.status(404).json({ error: 'Usuário não encontrado.' });
          return;
        }

        const roomId = buildDirectRoomId(user.uid, targetUid);
        const existingRoom = await getFirestoreDocument<RoomRecord>(idToken, `rooms/${roomId}`, user);
        if (existingRoom) {
          res.json({
            room: {
              ...existingRoom,
              name: targetProfile.displayName,
              peerPhoto: targetProfile.photoURL,
              peerId: targetProfile.uid,
            },
          });
          return;
        }

        const roomName = sanitizeString(
          `${user.displayName} & ${targetProfile.displayName}`,
          BLUEPRINT_LIMITS.ROOM_NAME_MAX
        );
        const preview = sanitizeString('Conversa direta iniciada', BLUEPRINT_LIMITS.LAST_MESSAGE_TEXT_MAX);

        const writes = [
          {
            update: {
              name: buildDocumentName(`rooms/${roomId}`),
              fields: toFirestoreFields({
                id: roomId,
                name: roomName,
                description: 'Conversa direta privada',
                type: 'direct',
                isPublic: false,
                ownerId: user.uid,
                lastMessageText: preview,
                lastMessageAuthor: user.displayName,
              }),
            },
            updateTransforms: [
              { fieldPath: 'lastMessageAt', setToServerValue: 'REQUEST_TIME' as const },
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
            ],
            currentDocument: { exists: false },
          },
          {
            update: {
              name: buildDocumentName(`rooms/${roomId}/members/${user.uid}`),
              fields: toFirestoreFields({
                userId: user.uid,
                roomId,
                displayName: user.displayName,
                photoURL: user.photoURL,
                role: 'owner',
              }),
            },
            updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
            currentDocument: { exists: false },
          },
          {
            update: {
              name: buildDocumentName(`users/${user.uid}/memberships/${roomId}`),
              fields: toFirestoreFields({
                userId: user.uid,
                roomId,
                role: 'owner',
              }),
            },
            updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
            currentDocument: { exists: false },
          },
          {
            update: {
              name: buildDocumentName(`rooms/${roomId}/members/${targetUid}`),
              fields: toFirestoreFields({
                userId: targetUid,
                roomId,
                displayName: targetProfile.displayName,
                photoURL: targetProfile.photoURL,
                role: 'member',
              }),
            },
            updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
            currentDocument: { exists: false },
          },
          {
            update: {
              name: buildDocumentName(`users/${targetUid}/memberships/${roomId}`),
              fields: toFirestoreFields({
                userId: targetUid,
                roomId,
                role: 'member',
              }),
            },
            updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
            currentDocument: { exists: false },
          },
        ];

        const commitTime = await commitFirestoreWrites(
          idToken,
          writes,
          OperationType.CREATE,
          `rooms/${roomId}`,
          user
        );

        const createdForCaller = {
          id: roomId,
          name: targetProfile.displayName,
          description: 'Conversa direta privada',
          type: 'direct' as const,
          isPublic: false,
          ownerId: user.uid,
          lastMessageText: preview,
          lastMessageAuthor: user.displayName,
          lastMessageAt: commitTime,
          createdAt: commitTime,
          updatedAt: commitTime,
          peerPhoto: targetProfile.photoURL,
          peerId: targetProfile.uid,
        };

        const createdForPeer = {
          ...createdForCaller,
          name: user.displayName,
          peerPhoto: user.photoURL,
          peerId: user.uid,
        };

        broadcastToUsers([user.uid], { type: 'room:created', room: createdForCaller });
        broadcastToUsers([targetUid], { type: 'room:created', room: createdForPeer });

        res.status(201).json({ room: createdForCaller });
        return;
      }

      // Create channel
      const name = sanitizeString(body.name, BLUEPRINT_LIMITS.ROOM_NAME_MAX);
      if (name.length < BLUEPRINT_LIMITS.ROOM_NAME_MIN) {
        res.status(400).json({ error: 'Informe um nome para o canal.' });
        return;
      }
      const description = sanitizeString(body.description, BLUEPRINT_LIMITS.ROOM_DESC_MAX);
      const isPublic = body.isPublic !== false;
      const roomId = generateSafeId('ch');
      const preview = sanitizeString('Canal criado. Envie a primeira mensagem.', BLUEPRINT_LIMITS.LAST_MESSAGE_TEXT_MAX);

      const writes = [
        {
          update: {
            name: buildDocumentName(`rooms/${roomId}`),
            fields: toFirestoreFields({
              id: roomId,
              name,
              description,
              type: 'channel',
              isPublic,
              ownerId: user.uid,
              lastMessageText: preview,
              lastMessageAuthor: user.displayName,
            }),
          },
          updateTransforms: [
            { fieldPath: 'lastMessageAt', setToServerValue: 'REQUEST_TIME' as const },
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
          ],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: buildDocumentName(`rooms/${roomId}/members/${user.uid}`),
            fields: toFirestoreFields({
              userId: user.uid,
              roomId,
              displayName: user.displayName,
              photoURL: user.photoURL,
              role: 'owner',
            }),
          },
          updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: buildDocumentName(`users/${user.uid}/memberships/${roomId}`),
            fields: toFirestoreFields({
              userId: user.uid,
              roomId,
              role: 'owner',
            }),
          },
          updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
          currentDocument: { exists: false },
        },
      ];

      const commitTime = await commitFirestoreWrites(
        idToken,
        writes,
        OperationType.CREATE,
        `rooms/${roomId}`,
        user
      );

      const createdRoom: RoomRecord = {
        id: roomId,
        name,
        description,
        type: 'channel',
        isPublic,
        ownerId: user.uid,
        lastMessageText: preview,
        lastMessageAuthor: user.displayName,
        lastMessageAt: commitTime,
        createdAt: commitTime,
        updatedAt: commitTime,
      };

      broadcastToUsers(isPublic ? 'all' : [user.uid], { type: 'room:created', room: createdRoom });
      res.status(201).json({ room: createdRoom });
    } catch (err) {
      console.error('Create room error:', err);
      res.status(500).json({ error: 'Não foi possível criar a conversa.' });
    }
  });

  // Get room members
  app.get('/api/rooms/:roomId/members', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId } = req.params;
    if (!isValidId(roomId)) {
      res.status(400).json({ error: 'Identificador de sala inválido.' });
      return;
    }

    try {
      const members = await runFirestoreQuery<RoomMemberRecord>(
        idToken,
        `rooms/${roomId}`,
        {
          from: [{ collectionId: 'members' }],
          limit: 50,
        },
        user
      );
      const onlineIds = new Set(getOnlineUsersList().map((u) => u.uid));
      res.json({
        members: members.map((m) => ({
          ...m,
          online: onlineIds.has(m.userId),
        })),
      });
    } catch (err) {
      console.error('List room members error:', err);
      res.status(403).json({ error: 'Sem permissão para visualizar membros desta conversa.' });
    }
  });

  // Join public channel
  app.post('/api/rooms/:roomId/join', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId } = req.params;
    if (!isValidId(roomId)) {
      res.status(400).json({ error: 'Identificador de sala inválido.' });
      return;
    }

    try {
      const existingMember = await getFirestoreDocument<RoomMemberRecord>(
        idToken,
        `rooms/${roomId}/members/${user.uid}`,
        user
      );
      if (existingMember) {
        res.json({ joined: true });
        return;
      }

      const writes = [
        {
          update: {
            name: buildDocumentName(`rooms/${roomId}/members/${user.uid}`),
            fields: toFirestoreFields({
              userId: user.uid,
              roomId,
              displayName: user.displayName,
              photoURL: user.photoURL,
              role: 'member',
            }),
          },
          updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: buildDocumentName(`users/${user.uid}/memberships/${roomId}`),
            fields: toFirestoreFields({
              userId: user.uid,
              roomId,
              role: 'member',
            }),
          },
          updateTransforms: [{ fieldPath: 'joinedAt', setToServerValue: 'REQUEST_TIME' as const }],
          currentDocument: { exists: false },
        },
      ];

      await commitFirestoreWrites(
        idToken,
        writes,
        OperationType.CREATE,
        `rooms/${roomId}/members/${user.uid}`,
        user
      );
      res.json({ joined: true });
    } catch (err) {
      console.error('Join room error:', err);
      res.status(403).json({ error: 'Não foi possível entrar nesta conversa.' });
    }
  });

  // Load room cloud message history (cursor pagination by createdAt)
  app.get('/api/rooms/:roomId/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId } = req.params;
    if (!isValidId(roomId)) {
      res.status(400).json({ error: 'Identificador de sala inválido.' });
      return;
    }

    const before = typeof req.query.before === 'string' ? req.query.before : null;
    const pageLimit = 40;

    try {
      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId: 'messages' }],
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        limit: pageLimit + 1,
      };

      if (before && !Number.isNaN(Date.parse(before))) {
        structuredQuery.where = {
          fieldFilter: {
            field: { fieldPath: 'createdAt' },
            op: 'LESS_THAN',
            value: { timestampValue: new Date(before).toISOString() },
          },
        };
      }

      const raw = await runFirestoreQuery<MessageRecord>(
        idToken,
        `rooms/${roomId}`,
        structuredQuery,
        user
      );

      const hasMore = raw.length > pageLimit;
      const sliced = raw.slice(0, pageLimit).reverse();

      res.json({
        messages: sliced,
        hasMore,
      });
    } catch (err) {
      console.error('List messages error:', err);
      res.status(403).json({ error: 'Não foi possível carregar o histórico desta conversa.' });
    }
  });

  // Send message (persist to Firestore + broadcast over WebSocket)
  app.post('/api/rooms/:roomId/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId } = req.params;
    if (!isValidId(roomId)) {
      res.status(400).json({ error: 'Identificador de sala inválido.' });
      return;
    }

    const text = sanitizeString((req.body as { text?: unknown }).text, BLUEPRINT_LIMITS.MESSAGE_TEXT_MAX);
    if (text.length < BLUEPRINT_LIMITS.MESSAGE_TEXT_MIN) {
      res.status(400).json({ error: 'A mensagem não pode estar vazia.' });
      return;
    }

    try {
      const room = await getFirestoreDocument<RoomRecord>(idToken, `rooms/${roomId}`, user);
      if (!room) {
        res.status(404).json({ error: 'Conversa não encontrada ou acesso negado.' });
        return;
      }

      const messageId = generateSafeId('msg');
      const preview = sanitizeString(text, BLUEPRINT_LIMITS.LAST_MESSAGE_TEXT_MAX);

      const writes = [
        {
          update: {
            name: buildDocumentName(`rooms/${roomId}/messages/${messageId}`),
            fields: toFirestoreFields({
              id: messageId,
              roomId,
              senderId: user.uid,
              senderName: user.displayName,
              senderPhoto: user.photoURL,
              text,
              edited: false,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' as const },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
          ],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: buildDocumentName(`rooms/${roomId}`),
            fields: toFirestoreFields({
              id: room.id,
              name: room.name,
              description: room.description,
              type: room.type,
              isPublic: room.isPublic,
              ownerId: room.ownerId,
              lastMessageText: preview,
              lastMessageAuthor: user.displayName,
              createdAt: room.createdAt,
            }),
          },
          updateMask: { fieldPaths: ['lastMessageText', 'lastMessageAuthor'] },
          updateTransforms: [
            { fieldPath: 'lastMessageAt', setToServerValue: 'REQUEST_TIME' as const },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const },
          ],
          currentDocument: { exists: true },
        },
      ];

      const commitTime = await commitFirestoreWrites(
        idToken,
        writes,
        OperationType.CREATE,
        `rooms/${roomId}/messages/${messageId}`,
        user
      );

      const persisted: MessageRecord = {
        id: messageId,
        roomId,
        senderId: user.uid,
        senderName: user.displayName,
        senderPhoto: user.photoURL,
        text,
        edited: false,
        createdAt: commitTime,
        updatedAt: commitTime,
      };

      broadcastToRoom(roomId, { type: 'message:created', message: persisted });
      broadcastToUsers('all', {
        type: 'room:updated',
        roomId,
        lastMessageText: preview,
        lastMessageAuthor: user.displayName,
        lastMessageAt: commitTime,
      });

      res.status(201).json({ message: persisted });
    } catch (err) {
      console.error('Send message error:', err);
      res.status(500).json({ error: 'Erro ao salvar mensagem na nuvem.' });
    }
  });

  // Edit own message
  app.patch('/api/rooms/:roomId/messages/:messageId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId, messageId } = req.params;
    if (!isValidId(roomId) || !isValidId(messageId)) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }

    const text = sanitizeString((req.body as { text?: unknown }).text, BLUEPRINT_LIMITS.MESSAGE_TEXT_MAX);
    if (text.length < BLUEPRINT_LIMITS.MESSAGE_TEXT_MIN) {
      res.status(400).json({ error: 'A mensagem não pode estar vazia.' });
      return;
    }

    try {
      const msgPath = `rooms/${roomId}/messages/${messageId}`;
      const existingMsg = await getFirestoreDocument<MessageRecord>(idToken, msgPath, user);
      if (!existingMsg) {
        res.status(404).json({ error: 'Mensagem não encontrada.' });
        return;
      }
      if (existingMsg.senderId !== user.uid) {
        res.status(403).json({ error: 'Você só pode editar suas próprias mensagens.' });
        return;
      }

      const writes = [
        {
          update: {
            name: buildDocumentName(msgPath),
            fields: toFirestoreFields({
              id: existingMsg.id,
              roomId: existingMsg.roomId,
              senderId: existingMsg.senderId,
              senderName: existingMsg.senderName,
              senderPhoto: existingMsg.senderPhoto,
              text,
              edited: true,
              createdAt: existingMsg.createdAt,
            }),
          },
          updateMask: { fieldPaths: ['text', 'edited'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' as const }],
          currentDocument: { exists: true },
        },
      ];

      const commitTime = await commitFirestoreWrites(
        idToken,
        writes,
        OperationType.UPDATE,
        msgPath,
        user
      );

      const updated: MessageRecord = {
        ...existingMsg,
        text,
        edited: true,
        updatedAt: commitTime,
      };

      broadcastToRoom(roomId, { type: 'message:updated', message: updated });
      res.json({ message: updated });
    } catch (err) {
      console.error('Edit message error:', err);
      res.status(500).json({ error: 'Não foi possível editar a mensagem.' });
    }
  });

  // Delete own message (or as room owner)
  app.delete('/api/rooms/:roomId/messages/:messageId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { idToken, user } = req.sessionRecord!;
    const { roomId, messageId } = req.params;
    if (!isValidId(roomId) || !isValidId(messageId)) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }

    try {
      const msgPath = `rooms/${roomId}/messages/${messageId}`;
      await commitFirestoreWrites(
        idToken,
        [
          {
            delete: buildDocumentName(msgPath),
            currentDocument: { exists: true },
          },
        ],
        OperationType.DELETE,
        msgPath,
        user
      );

      broadcastToRoom(roomId, { type: 'message:deleted', roomId, messageId });
      res.json({ deleted: true });
    } catch (err) {
      console.error('Delete message error:', err);
      res.status(403).json({ error: 'Não foi possível excluir a mensagem.' });
    }
  });

  // Ensure unknown /api/* routes return JSON 404 instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  // Mount Vite middleware in development or serve built dist/ in production
  const distDir = path.resolve(process.cwd(), 'dist');
  let hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && hasBuiltDist);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!hasBuiltDist) {
      const { build } = await import('vite');
      await build();
      hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ZL Chat server listening on http://0.0.0.0:${PORT}`);
    void testFirestoreConnection();
  });
}

startServer().catch((err) => {
  console.error('Failed to start ZL Chat server:', err);
  process.exit(1);
});
