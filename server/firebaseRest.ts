import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface AuthUserContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  photoURL: string;
  providerId?: string;
}

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

function loadServerFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let fileConfig: Partial<FirebaseAppletConfig> = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf-8');
    fileConfig = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || fileConfig.projectId || '';
  const apiKey = process.env.FIREBASE_API_KEY || fileConfig.apiKey || '';
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN || fileConfig.authDomain || '';
  const appId = process.env.FIREBASE_APP_ID || fileConfig.appId || '';
  const firestoreDatabaseId =
    process.env.FIREBASE_DATABASE_ID || fileConfig.firestoreDatabaseId || '(default)';

  if (!projectId || !apiKey || !authDomain || !appId) {
    throw new Error(
      'Missing Firebase server configuration. Provide firebase-applet-config.json or FIREBASE_* environment variables.'
    );
  }

  return {
    projectId,
    apiKey,
    authDomain,
    appId,
    firestoreDatabaseId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || fileConfig.storageBucket,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || fileConfig.messagingSenderId,
  };
}

const serverConfig = loadServerFirebaseConfig();
const DATABASE_ID = serverConfig.firestoreDatabaseId || '(default)';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  serverConfig.projectId
)}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && Object.keys(cachedCerts).length > 0 && Date.now() < certsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google public keys: ${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

export interface DecodedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp?: number;
  firebase?: {
    sign_in_provider?: string;
  };
}

export function getFirebaseProjectInfo() {
  return {
    projectId: serverConfig.projectId,
    databaseId: DATABASE_ID,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  docPath: string | null,
  user?: AuthUserContext | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path: docPath,
    authInfo: {
      userId: user?.uid ?? null,
      email: user?.email ?? null,
      emailVerified: user?.emailVerified ?? null,
      providerInfo: user?.providerId
        ? [{ providerId: user.providerId, email: user.email }]
        : [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedFirebaseToken> {
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase ID token algorithm or key ID.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Matching Google signing certificate not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    firebase?: { sign_in_provider?: string };
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${serverConfig.projectId}`;

  if (payload.aud !== serverConfig.projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new Error('Firebase ID token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Invalid token issued-at timestamp.');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 60) {
    throw new Error('Invalid token auth_time.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    email_verified: payload.email_verified,
    name: payload.name,
    picture: payload.picture,
    exp: payload.exp,
    firebase: payload.firebase,
  };
}

export async function refreshFirebaseIdToken(refreshToken: string): Promise<{
  idToken: string;
  refreshToken: string;
  expiresIn: number;
}> {
  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(serverConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token refresh failed: ${res.status} ${body}`);
  }
  const data = (await res.json()) as {
    id_token: string;
    refresh_token: string;
    expires_in: string;
  };
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresIn: Number(data.expires_in) || 3600,
  };
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    const res = await fetch(`${FIRESTORE_BASE}/test/connection`);
    // A 200, 403 (PERMISSION_DENIED by security rules), or 404 confirms live connectivity to Firestore
    if (res.status >= 500) {
      console.error('Please check your Firebase configuration. Firestore returned', res.status);
      return false;
    }
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    } else {
      console.error('Firestore startup connectivity check failed:', error);
    }
    return false;
  }
}

export type FirestoreValue =
  | { stringValue: string }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

export function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFirestoreValue(v));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue.fields || {});
  }
  return null;
}

export function fromFirestoreFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export function buildDocumentName(docPath: string): string {
  const clean = docPath.replace(/^\/+/, '');
  return `projects/${serverConfig.projectId}/databases/${DATABASE_ID}/documents/${clean}`;
}

export async function getFirestoreDocument<T extends Record<string, unknown>>(
  idToken: string,
  docPath: string,
  user: AuthUserContext
): Promise<T | null> {
  const cleanPath = docPath.replace(/^\/+/, '');
  const res = await fetch(`${FIRESTORE_BASE}/${cleanPath}`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const errText = await res.text();
    handleFirestoreError(new Error(`HTTP ${res.status}: ${errText}`), OperationType.GET, cleanPath, user);
  }
  const doc = (await res.json()) as { fields?: Record<string, FirestoreValue> };
  return fromFirestoreFields(doc.fields || {}) as T;
}

export async function runFirestoreQuery<T extends Record<string, unknown>>(
  idToken: string,
  parentPath: string | null,
  structuredQuery: Record<string, unknown>,
  user: AuthUserContext
): Promise<T[]> {
  const cleanParent = parentPath ? parentPath.replace(/^\/+/, '') : '';
  const url = cleanParent
    ? `${FIRESTORE_BASE}/${cleanParent}:runQuery`
    : `${FIRESTORE_BASE}:runQuery`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const errText = await res.text();
    handleFirestoreError(
      new Error(`HTTP ${res.status}: ${errText}`),
      OperationType.LIST,
      cleanParent || 'root',
      user
    );
  }

  const rows = (await res.json()) as Array<{
    document?: { name: string; fields?: Record<string, FirestoreValue> };
  }>;

  const items: T[] = [];
  for (const row of rows) {
    if (row.document && row.document.fields) {
      items.push(fromFirestoreFields(row.document.fields) as T);
    }
  }
  return items;
}

export interface CommitWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  delete?: string;
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
  currentDocument?: {
    exists: boolean;
  };
}

export async function commitFirestoreWrites(
  idToken: string,
  writes: CommitWrite[],
  operationType: OperationType,
  targetPath: string,
  user: AuthUserContext
): Promise<string> {
  const res = await fetch(`${FIRESTORE_BASE}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });

  if (!res.ok) {
    const errText = await res.text();
    handleFirestoreError(
      new Error(`HTTP ${res.status}: ${errText}`),
      operationType,
      targetPath,
      user
    );
  }

  const data = (await res.json()) as { commitTime?: string };
  return data.commitTime || new Date().toISOString();
}

export function renderGoogleAuthPopupHtml(): string {
  const safeConfig = JSON.stringify({
    apiKey: serverConfig.apiKey,
    authDomain: serverConfig.authDomain,
    projectId: serverConfig.projectId,
    appId: serverConfig.appId,
  });

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ZL Chat — Entrar com Google</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f8fafc;
      color: #0f172a;
      font-family: system-ui, -apple-system, sans-serif;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 32px;
      text-align: center;
    }
    h1 { font-size: 20px; font-weight: 700; margin: 0 0 8px; }
    p { font-size: 14px; color: #475569; margin: 0 0 24px; line-height: 1.5; }
    button {
      width: 100%;
      padding: 12px 20px;
      border-radius: 10px;
      border: none;
      background: #2563eb;
      color: #ffffff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #1d4ed8; }
    button:disabled { opacity: 0.6; cursor: wait; }
    .status { margin-top: 16px; font-size: 13px; color: #475569; min-height: 20px; }
    .err { color: #dc2626; }
    .ok { color: #16a34a; }
  </style>
</head>
<body>
  <div class="card">
    <h1>ZL Chat</h1>
    <p>Conecte sua conta Google para iniciar sua sessão com segurança e sincronizar seu histórico na nuvem.</p>
    <button id="googleBtn" type="button">Continuar com Google</button>
    <div id="status" class="status"></div>
  </div>
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

    const config = ${safeConfig};
    const app = initializeApp(config);
    const auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    const btn = document.getElementById('googleBtn');
    const status = document.getElementById('status');

    function notifyParent() {
      try {
        const ch = new BroadcastChannel('zl-chat-auth');
        ch.postMessage({ type: 'ZL_AUTH_SUCCESS' });
        ch.close();
      } catch {}
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: 'ZL_AUTH_SUCCESS' }, window.location.origin);
        }
      } catch {}
    }

    btn.addEventListener('click', async () => {
      btn.disabled = true;
      status.className = 'status';
      status.textContent = 'Abrindo autenticação Google...';
      try {
        const cred = await signInWithPopup(auth, provider);
        const idToken = await cred.user.getIdToken();
        const refreshToken = cred.user.refreshToken;
        status.textContent = 'Validando sessão no servidor...';
        const res = await fetch('/api/auth/session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ZLChat'
          },
          credentials: 'include',
          body: JSON.stringify({ idToken, refreshToken })
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Falha ao criar sessão.');
        }
        status.className = 'status ok';
        status.textContent = 'Conectado! Você já pode voltar para a aba do ZL Chat.';
        notifyParent();
        setTimeout(() => { window.close(); }, 350);
      } catch (err) {
        btn.disabled = false;
        status.className = 'status err';
        status.textContent = err instanceof Error ? err.message : 'Erro ao autenticar com Google.';
      }
    });
  </script>
</body>
</html>`;
}
