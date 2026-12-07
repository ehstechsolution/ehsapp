import { Hash, Lock, MessageCircle, X } from 'lucide-react';
import { ChatRoom, OnlineUserSummary, RoomMember } from '../types/chat';
import { Avatar } from './Avatar';

interface MembersDrawerProps {
  open: boolean;
  onClose: () => void;
  room: ChatRoom | null;
  members: RoomMember[];
  onlineUsers: OnlineUserSummary[];
  loading: boolean;
}

export function MembersDrawer({
  open,
  onClose,
  room,
  members,
  onlineUsers,
  loading,
}: MembersDrawerProps) {
  if (!open || !room) return null;

  const onlineIds = new Set(onlineUsers.map((u) => u.uid));

  return (
    <aside className="w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full">
      <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          Detalhes da conversa
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar detalhes"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        <div>
          <div className="flex items-center gap-2 text-slate-900 dark:text-white font-display font-semibold text-sm mb-1.5">
            {room.type === 'direct' ? (
              <MessageCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            ) : room.isPublic ? (
              <Hash className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            ) : (
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="truncate">{room.name}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {room.description || 'Conversa com histórico persistido no Cloud Firestore.'}
          </p>
        </div>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Participantes
            </h3>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              {members.length}
            </span>
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : members.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nenhum participante listado ainda.
            </p>
          ) : (
            <ul className="space-y-2">
              {members.map((member) => {
                const isOnline = Boolean(member.online || onlineIds.has(member.userId));
                return (
                  <li
                    key={member.userId}
                    className="flex items-center justify-between gap-2.5 p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        name={member.displayName}
                        src={member.photoURL}
                        size="sm"
                        online={isOnline}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                          {member.displayName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isOnline ? 'Online' : 'Offline'} · {member.role === 'owner' ? 'Criador' : 'Membro'}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
