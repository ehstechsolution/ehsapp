import { FormEvent, useEffect, useState } from 'react';
import { Hash, Lock, MessageSquarePlus, Users, X } from 'lucide-react';
import { chatApi } from '../services/api';
import { ChatRoom, DirectoryUser } from '../types/chat';
import { Avatar } from './Avatar';

interface NewConversationModalProps {
  open: boolean;
  onClose: () => void;
  onRoomReady: (room: ChatRoom) => void;
}

export function NewConversationModal({ open, onClose, onRoomReady }: NewConversationModalProps) {
  const [mode, setMode] = useState<'channel' | 'direct'>('channel');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (mode === 'direct') {
      setLoadingUsers(true);
      chatApi
        .getUsers()
        .then((data) => setUsers(data.users))
        .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao listar usuários.'))
        .finally(() => setLoadingUsers(false));
    }
  }, [open, mode]);

  if (!open) return null;

  const handleCreateChannel = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Digite um nome para o canal.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { room } = await chatApi.createChannel({
        name: trimmed.slice(0, 80),
        description: description.trim().slice(0, 240),
        isPublic,
      });
      setName('');
      setDescription('');
      onRoomReady(room);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar canal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartDirect = async (targetUid: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const { room } = await chatApi.createDirectConversation(targetUid);
      onRoomReady(room);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao iniciar conversa direta.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredUsers = users.filter((u) =>
    u.displayName.toLowerCase().includes(userSearch.trim().toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-conv-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <MessageSquarePlus className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 id="new-conv-title" className="font-display text-base font-semibold">
              Nova conversa
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 mb-6">
            <button
              type="button"
              onClick={() => setMode('channel')}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'channel'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Criar canal
            </button>
            <button
              type="button"
              onClick={() => setMode('direct')}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'direct'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Mensagem direta
            </button>
          </div>

          {error && (
            <div role="alert" className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {mode === 'channel' ? (
            <form onSubmit={handleCreateChannel} className="space-y-4">
              <div>
                <label htmlFor="channel-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Nome do canal
                </label>
                <input
                  id="channel-name"
                  type="text"
                  maxLength={80}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Engenharia, Suporte, Produto"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="channel-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Descrição (opcional)
                </label>
                <textarea
                  id="channel-desc"
                  rows={2}
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Assunto principal deste canal"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  className={`flex items-center gap-2.5 p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    isPublic
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Hash className="w-4 h-4 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">Público</p>
                    <p className="text-[11px] opacity-80">Visível para todos</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  className={`flex items-center gap-2.5 p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    !isPublic
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">Privado</p>
                    <p className="text-[11px] opacity-80">Apenas membros</p>
                  </div>
                </button>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Criando...' : 'Criar canal'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Buscar pessoa pelo nome..."
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />

              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {loadingUsers ? (
                  <div className="p-6 text-center text-xs text-slate-500">Carregando usuários...</div>
                ) : filteredUsers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    <Users className="w-6 h-6 mx-auto mb-2 opacity-60" />
                    Nenhum outro usuário cadastrado ainda. Compartilhe o link do ZL Chat para conversar.
                  </div>
                ) : (
                  filteredUsers.map((person) => (
                    <button
                      key={person.uid}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleStartDirect(person.uid)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar name={person.displayName} src={person.photoURL} size="sm" online={person.online} />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{person.displayName}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {person.online ? 'Online agora' : 'Offline'}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0">
                        Conversar
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
