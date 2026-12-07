import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronUp,
  Copy,
  Hash,
  Info,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  Search,
  Send,
  Smile,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from './components/Avatar';
import { LoginView } from './components/LoginView';
import { MembersDrawer } from './components/MembersDrawer';
import { NewConversationModal } from './components/NewConversationModal';
import { useWebSocket, WsIncomingEvent } from './hooks/useWebSocket';
import { chatApi } from './services/api';
import {
  AuthUser,
  ChatMessage,
  ChatRoom,
  OnlineUserSummary,
  RoomMember,
} from './types/chat';

const QUICK_EMOJIS = ['👍', '👏', '🎉', '🔥', '✅', '👀', '❤️', '🚀', '💡', '😄', '🙏', '⚡'];

function formatTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'Hoje';
  if (d.toDateString() === yesterday.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatSidebarTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [roomFilter, setRoomFilter] = useState<'all' | 'channel' | 'direct'>('all');
  const [roomSearch, setRoomSearch] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);

  const [members, setMembers] = useState<RoomMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUserSummary[]>([]);
  const [typingByRoom, setTypingByRoom] = useState<Record<string, Record<string, string>>>({});

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [messageSearchQuery, setMessageSearchQuery] = useState('');
  const [showMembersDrawer, setShowMembersDrawer] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingLocalRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const loadWorkspace = useCallback(async () => {
    const me = await chatApi.getMe();
    setUser(me.user);
    setOnlineUsers(me.onlineUsers || []);

    setRoomsLoading(true);
    try {
      const { rooms: loadedRooms } = await chatApi.getRooms();
      setRooms(loadedRooms);
      setActiveRoomId((prev) => {
        if (prev && loadedRooms.some((r) => r.id === prev)) return prev;
        return loadedRooms[0]?.id ?? null;
      });
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace()
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthLoading(false);
      });
  }, [loadWorkspace]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  // Load messages & members whenever activeRoomId changes
  useEffect(() => {
    if (!user || !activeRoomId) {
      setMessages([]);
      setMembers([]);
      return;
    }

    let cancelled = false;
    setMessagesLoading(true);
    setHasMoreMessages(false);
    setEditingMsgId(null);
    setConfirmDeleteId(null);
    setErrorBanner(null);

    const roomObj = rooms.find((r) => r.id === activeRoomId);
    if (roomObj?.isPublic) {
      void chatApi.joinRoom(activeRoomId).catch(() => {
        // Ignore if already joined
      });
    }

    Promise.all([
      chatApi.getMessages(activeRoomId),
      chatApi.getRoomMembers(activeRoomId).catch(() => ({ members: [] })),
    ])
      .then(([msgRes, memRes]) => {
        if (cancelled) return;
        setMessages(msgRes.messages);
        setHasMoreMessages(msgRes.hasMore);
        setMembers(memRes.members);
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao carregar mensagens da nuvem.');
      })
      .finally(() => {
        if (!cancelled) {
          setMessagesLoading(false);
          setMembersLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user, activeRoomId]);

  const handleWsEvent = useCallback(
    (evt: WsIncomingEvent) => {
      if (evt.type === 'connected' || evt.type === 'presence:global') {
        setOnlineUsers(evt.onlineUsers);
        return;
      }

      if (evt.type === 'typing:update') {
        if (user && evt.userId === user.uid) return;
        setTypingByRoom((prev) => {
          const roomMap = { ...(prev[evt.roomId] || {}) };
          if (evt.isTyping) {
            roomMap[evt.userId] = evt.displayName;
          } else {
            delete roomMap[evt.userId];
          }
          return { ...prev, [evt.roomId]: roomMap };
        });
        return;
      }

      if (evt.type === 'message:created') {
        if (evt.message.roomId === activeRoomId) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === evt.message.id)) return prev;
            return [...prev, evt.message];
          });
          requestAnimationFrame(() => {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
          });
        }
        return;
      }

      if (evt.type === 'message:updated') {
        if (evt.message.roomId === activeRoomId) {
          setMessages((prev) =>
            prev.map((m) => (m.id === evt.message.id ? evt.message : m))
          );
        }
        return;
      }

      if (evt.type === 'message:deleted') {
        if (evt.roomId === activeRoomId) {
          setMessages((prev) => prev.filter((m) => m.id !== evt.messageId));
        }
        return;
      }

      if (evt.type === 'room:created') {
        setRooms((prev) => {
          if (prev.some((r) => r.id === evt.room.id)) return prev;
          return [evt.room, ...prev];
        });
        return;
      }

      if (evt.type === 'room:updated') {
        setRooms((prev) => {
          const updated = prev.map((r) =>
            r.id === evt.roomId
              ? {
                  ...r,
                  lastMessageText: evt.lastMessageText,
                  lastMessageAuthor: evt.lastMessageAuthor,
                  lastMessageAt: evt.lastMessageAt,
                }
              : r
          );
          return [...updated].sort(
            (a, b) =>
              new Date(b.lastMessageAt || b.createdAt).getTime() -
              new Date(a.lastMessageAt || a.createdAt).getTime()
          );
        });
      }
    },
    [activeRoomId, user]
  );

  const { status: wsStatus, emitTyping } = useWebSocket({
    enabled: Boolean(user),
    activeRoomId,
    onEvent: handleWsEvent,
  });

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (!activeRoomId) return;

    if (value.trim().length > 0) {
      if (!isTypingLocalRef.current) {
        isTypingLocalRef.current = true;
        emitTyping(activeRoomId, true);
      }
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        isTypingLocalRef.current = false;
        emitTyping(activeRoomId, false);
      }, 2000);
    } else if (isTypingLocalRef.current) {
      isTypingLocalRef.current = false;
      emitTyping(activeRoomId, false);
    }
  };

  const handleSendMessage = async () => {
    if (!activeRoomId || sending) return;
    const text = draft.trim();
    if (!text) return;

    setSending(true);
    setErrorBanner(null);
    setShowEmojiPicker(false);
    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    if (isTypingLocalRef.current) {
      isTypingLocalRef.current = false;
      emitTyping(activeRoomId, false);
    }

    try {
      const { message } = await chatApi.sendMessage(activeRoomId, text.slice(0, 2000));
      setDraft('');
      setMessages((prev) => {
        if (prev.some((m) => m.id === message.id)) return prev;
        return [...prev, message];
      });
      requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erro ao enviar mensagem.');
    } finally {
      setSending(false);
    }
  };

  const handleLoadOlder = async () => {
    if (!activeRoomId || loadingOlder || messages.length === 0) return;
    setLoadingOlder(true);
    try {
      const oldest = messages[0].createdAt;
      const res = await chatApi.getMessages(activeRoomId, oldest);
      setHasMoreMessages(res.hasMore);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueOlder = res.messages.filter((m) => !existingIds.has(m.id));
        return [...uniqueOlder, ...prev];
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erro ao carregar mensagens antigas.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSaveEdit = async (messageId: string) => {
    if (!activeRoomId) return;
    const text = editingText.trim();
    if (!text) return;
    try {
      const { message } = await chatApi.editMessage(activeRoomId, messageId, text.slice(0, 2000));
      setMessages((prev) => prev.map((m) => (m.id === messageId ? message : m)));
      setEditingMsgId(null);
      setEditingText('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Não foi possível salvar edição.');
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!activeRoomId) return;
    try {
      await chatApi.deleteMessage(activeRoomId, messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Não foi possível excluir a mensagem.');
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleLogout = async () => {
    await chatApi.logout().catch(() => {});
    setUser(null);
    setRooms([]);
    setMessages([]);
    setActiveRoomId(null);
  };

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return rooms.filter((r) => {
      if (roomFilter !== 'all' && r.type !== roomFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [rooms, roomFilter, roomSearch]);

  const visibleMessages = useMemo(() => {
    const q = messageSearchQuery.trim().toLowerCase();
    if (!showMessageSearch || !q) return messages;
    return messages.filter(
      (m) => m.text.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q)
    );
  }, [messages, showMessageSearch, messageSearchQuery]);

  const typingNames = useMemo(() => {
    if (!activeRoomId) return [];
    return Object.values(typingByRoom[activeRoomId] || {});
  }, [typingByRoom, activeRoomId]);

  const onlineUserIds = useMemo(() => new Set(onlineUsers.map((u) => u.uid)), [onlineUsers]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-600/15 border border-blue-600/30 animate-pulse" />
          <p className="text-sm font-medium">Conectando ao ZL Chat...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onAuthenticated={loadWorkspace}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((prev) => !prev)}
      />
    );
  }

  const wsStatusLabel =
    wsStatus === 'connected'
      ? 'Tempo real ativo'
      : wsStatus === 'reconnecting'
      ? 'Reconectando...'
      : wsStatus === 'connecting'
      ? 'Conectando...'
      : 'Desconectado';

  return (
    <div className="h-screen flex overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <div
          onClick={() => setMobileSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
            <span className="font-display text-base font-bold tracking-tight truncate">
              ZL Chat
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            title="Nova conversa"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova</span>
          </button>
        </div>

        <div className="p-3 space-y-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={roomSearch}
              onChange={(e) => setRoomSearch(e.target.value)}
              placeholder="Filtrar conversas..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                { id: 'all', label: 'Todas' },
                { id: 'channel', label: 'Canais' },
                { id: 'direct', label: 'Diretas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoomFilter(tab.id)}
                className={`py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  roomFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <nav aria-label="Conversas" className="flex-1 overflow-y-auto p-2 space-y-1">
          {roomsLoading ? (
            <div className="space-y-2 p-1">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              <p className="mb-3">Nenhuma conversa encontrada.</p>
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Criar conversa
              </button>
            </div>
          ) : (
            filteredRooms.map((room) => {
              const isSelected = room.id === activeRoomId;
              const isPeerOnline = room.peerId ? onlineUserIds.has(room.peerId) : undefined;
              return (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => {
                    setActiveRoomId(room.id);
                    setMobileSidebarOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-lg flex items-center gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/40 text-slate-900 dark:text-white'
                      : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {room.type === 'direct' ? (
                    <Avatar
                      name={room.name}
                      src={room.peerPhoto}
                      size="sm"
                      online={isPeerOnline}
                    />
                  ) : (
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                        isSelected
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {room.isPublic ? <Hash className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{room.name}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0">
                        {formatSidebarTime(room.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {room.lastMessageText || 'Sem mensagens ainda'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </nav>

        {/* User Footer Bar */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar name={user.displayName} src={user.photoURL} size="sm" online={wsStatus === 'connected'} />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{user.displayName}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Ativar tema claro' : 'Ativar tema escuro'}
              title={darkMode ? 'Tema claro' : 'Tema escuro'}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sair da conta"
              title="Sair"
              className="p-2 rounded-lg text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Conversation Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Conversation Header */}
        <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Abrir lista de conversas"
              className="p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            {activeRoom ? (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {activeRoom.type === 'direct' ? (
                    <MessageCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : activeRoom.isPublic ? (
                    <Hash className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <h1 className="font-display text-base font-bold truncate">{activeRoom.name}</h1>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
                  <span>
                    {activeRoom.type === 'direct'
                      ? 'Mensagem direta'
                      : activeRoom.isPublic
                      ? 'Canal público'
                      : 'Canal privado'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{wsStatusLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{onlineUsers.length} online</span>
                </div>
              </div>
            ) : (
              <h1 className="font-display text-base font-bold">ZL Chat</h1>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowMessageSearch((prev) => !prev);
                setMessageSearchQuery('');
              }}
              aria-label="Buscar no histórico"
              title="Buscar no histórico"
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                showMessageSearch
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowMembersDrawer((prev) => !prev)}
              aria-label="Detalhes e participantes"
              title="Detalhes e participantes"
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                showMembersDrawer
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Optional In-Conversation Search Bar */}
        {showMessageSearch && (
          <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-center gap-3">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={messageSearchQuery}
              onChange={(e) => setMessageSearchQuery(e.target.value)}
              placeholder="Buscar no histórico carregado por texto ou autor..."
              className="flex-1 bg-transparent text-sm focus:outline-none text-slate-900 dark:text-white"
            />
            {messageSearchQuery && (
              <span className="font-mono-tabular text-xs text-slate-500">
                {visibleMessages.length} resultado(s)
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMessageSearch(false);
                setMessageSearchQuery('');
              }}
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Error Alert */}
        {errorBanner && (
          <div
            role="alert"
            className="mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Message Stream + Optional Right Drawer */}
        <div className="flex-1 min-h-0 flex">
          <main className="flex-1 min-w-0 flex flex-col">
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
              {!activeRoom ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto">
                  <MessageSquare className="w-10 h-10 text-slate-400 mb-3" />
                  <h2 className="font-display text-base font-semibold mb-1">
                    Selecione uma conversa
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
                    Escolha um canal na barra lateral ou inicie uma nova conversa.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowNewModal(true)}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Nova conversa
                  </button>
                </div>
              ) : messagesLoading ? (
                <div className="space-y-4">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-32 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                        <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {hasMoreMessages && (
                    <div className="flex justify-center mb-6">
                      <button
                        type="button"
                        onClick={handleLoadOlder}
                        disabled={loadingOlder}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                        <span>{loadingOlder ? 'Carregando...' : 'Carregar histórico anterior'}</span>
                      </button>
                    </div>
                  )}

                  {visibleMessages.length === 0 ? (
                    <div className="py-16 text-center max-w-sm mx-auto">
                      <p className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-1">
                        {messageSearchQuery
                          ? 'Nenhuma mensagem encontrada para esta busca'
                          : 'Nenhuma mensagem neste histórico ainda'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {messageSearchQuery
                          ? 'Tente outro termo ou limpe o filtro de busca.'
                          : 'Envie a primeira mensagem abaixo para iniciar e salvar na nuvem.'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {visibleMessages.map((msg, idx) => {
                        const prev = idx > 0 ? visibleMessages[idx - 1] : null;
                        const currentDay = formatDateLabel(msg.createdAt);
                        const prevDay = prev ? formatDateLabel(prev.createdAt) : '';
                        const showDateDivider = currentDay && currentDay !== prevDay;

                        const sameSenderAsPrev =
                          !showDateDivider &&
                          prev &&
                          prev.senderId === msg.senderId &&
                          new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() <
                            5 * 60 * 1000;

                        const isOwn = msg.senderId === user.uid;
                        const isEditing = editingMsgId === msg.id;

                        return (
                          <div key={msg.id}>
                            {showDateDivider && (
                              <div className="my-5 flex items-center gap-3">
                                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                  {currentDay}
                                </span>
                                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                              </div>
                            )}

                            <div
                              className={`group relative flex items-start gap-3 px-2.5 py-1.5 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition-colors ${
                                sameSenderAsPrev ? '' : 'mt-3'
                              }`}
                            >
                              {sameSenderAsPrev ? (
                                <div className="w-9 shrink-0 text-right pr-1 pt-0.5">
                                  <span className="font-mono-tabular text-[10px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity">
                                    {formatTime(msg.createdAt)}
                                  </span>
                                </div>
                              ) : (
                                <Avatar
                                  name={msg.senderName}
                                  src={msg.senderPhoto}
                                  size="md"
                                  online={onlineUserIds.has(msg.senderId)}
                                />
                              )}

                              <div className="min-w-0 flex-1">
                                {!sameSenderAsPrev && (
                                  <div className="flex items-baseline gap-2 mb-0.5">
                                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                                      {msg.senderName}
                                    </span>
                                    <span className="font-mono-tabular text-[11px] text-slate-400">
                                      {formatTime(msg.createdAt)}
                                    </span>
                                    {msg.edited && (
                                      <span className="text-[11px] text-slate-400">(editada)</span>
                                    )}
                                  </div>
                                )}

                                {isEditing ? (
                                  <div className="mt-1 space-y-2">
                                    <textarea
                                      rows={2}
                                      maxLength={2000}
                                      value={editingText}
                                      onChange={(e) => setEditingText(e.target.value)}
                                      className="w-full px-3 py-2 text-sm rounded-lg border border-blue-600 bg-white dark:bg-slate-950 focus:outline-none resize-none"
                                    />
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => handleSaveEdit(msg.id)}
                                        className="px-3 py-1 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
                                      >
                                        Salvar
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingMsgId(null);
                                          setEditingText('');
                                        }}
                                        className="px-3 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                                    {msg.text}
                                    {sameSenderAsPrev && msg.edited && (
                                      <span className="ml-1.5 text-[11px] text-slate-400">(editada)</span>
                                    )}
                                  </p>
                                )}

                                {confirmDeleteId === msg.id && (
                                  <div className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs">
                                    <span className="text-red-700 dark:text-red-300">
                                      Excluir mensagem da nuvem?
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteMessage(msg.id)}
                                      className="font-semibold text-red-700 dark:text-red-300 hover:underline cursor-pointer"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Message Hover Actions */}
                              {!isEditing && (
                                <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1 py-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleCopyMessage(msg)}
                                    title="Copiar texto"
                                    aria-label="Copiar texto"
                                    className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                  >
                                    {copiedId === msg.id ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {isOwn && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingMsgId(msg.id);
                                          setEditingText(msg.text);
                                          setConfirmDeleteId(null);
                                        }}
                                        title="Editar mensagem"
                                        aria-label="Editar mensagem"
                                        className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(msg.id)}
                                        title="Excluir mensagem"
                                        aria-label="Excluir mensagem"
                                        className="p-1.5 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Typing Indicator & Message Composer */}
            {activeRoom && (
              <div className="px-4 sm:px-6 pb-4 pt-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="h-5 mb-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    {typingNames.length > 0
                      ? `${typingNames.join(', ')} ${
                          typingNames.length === 1 ? 'está digitando...' : 'estão digitando...'
                        }`
                      : ''}
                  </span>
                  {draft.length > 1600 && (
                    <span className="font-mono-tabular text-[11px]">
                      {draft.length}/2000
                    </span>
                  )}
                </div>

                <div className="relative rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus-within:border-blue-600 transition-colors">
                  {showEmojiPicker && (
                    <div className="absolute bottom-full left-0 mb-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg flex flex-wrap gap-1 max-w-xs z-20">
                      {QUICK_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            handleDraftChange(`${draft}${emoji}`);
                            setShowEmojiPicker(false);
                          }}
                          className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-base cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={draft}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendMessage();
                      }
                    }}
                    placeholder={`Enviar mensagem em ${activeRoom.name}...`}
                    className="w-full px-4 pt-3 pb-2 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none resize-none"
                  />

                  <div className="px-3 pb-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setShowEmojiPicker((prev) => !prev)}
                        aria-label="Inserir emoji"
                        title="Inserir emoji"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Smile className="w-4 h-4" />
                      </button>
                      <span className="text-[11px] text-slate-400 hidden sm:inline">
                        Enter para enviar · Shift+Enter quebra linha
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={sending || !draft.trim()}
                      onClick={() => void handleSendMessage()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>{sending ? 'Enviando...' : 'Enviar'}</span>
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </main>

          <MembersDrawer
            open={showMembersDrawer}
            onClose={() => setShowMembersDrawer(false)}
            room={activeRoom}
            members={members}
            onlineUsers={onlineUsers}
            loading={membersLoading}
          />
        </div>
      </div>

      <NewConversationModal
        open={showNewModal}
        onClose={() => setShowNewModal(false)}
        onRoomReady={(room) => {
          setRooms((prev) => {
            if (prev.some((r) => r.id === room.id)) return prev;
            return [room, ...prev];
          });
          setActiveRoomId(room.id);
        }}
      />
    </div>
  );
}
