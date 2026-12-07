import { useEffect, useState } from 'react';
import { ArrowUpRight, MessageSquare, Moon, RefreshCw, ShieldCheck, Sun } from 'lucide-react';

interface LoginViewProps {
  onAuthenticated: () => Promise<void>;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export function LoginView({ onAuthenticated, darkMode, onToggleTheme }: LoginViewProps) {
  const [waitingAuth, setWaitingAuth] = useState(false);
  const [checking, setChecking] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('zl-chat-auth') : null;

    const handleSuccess = async () => {
      setChecking(true);
      setErrorMsg(null);
      try {
        await onAuthenticated();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Não foi possível validar a sessão.');
      } finally {
        setChecking(false);
        setWaitingAuth(false);
      }
    };

    if (channel) {
      channel.onmessage = (evt) => {
        if (evt.data?.type === 'ZL_AUTH_SUCCESS') {
          void handleSuccess();
        }
      };
    }

    const handleWindowMessage = (evt: MessageEvent) => {
      if (evt.origin === window.location.origin && evt.data?.type === 'ZL_AUTH_SUCCESS') {
        void handleSuccess();
      }
    };

    const handleFocus = () => {
      if (waitingAuth) {
        void onAuthenticated().catch(() => {
          // User may still be completing sign-in
        });
      }
    };

    window.addEventListener('message', handleWindowMessage);
    window.addEventListener('focus', handleFocus);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('message', handleWindowMessage);
      window.removeEventListener('focus', handleFocus);
    };
  }, [onAuthenticated, waitingAuth]);

  const handleManualVerify = async () => {
    setChecking(true);
    setErrorMsg(null);
    try {
      await onAuthenticated();
    } catch {
      setErrorMsg('Sessão ainda não concluída. Finalize o login na aba do Google e tente novamente.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <MessageSquare className="w-4 h-4" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight">ZL Chat</span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'Tema claro' : 'Tema escuro'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-center">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400 mb-3">
              Mensagens em tempo real · Histórico na nuvem
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance] mb-4">
              Comunicação direta com persistência segura no servidor.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed mb-8">
              Converse em canais públicos ou mensagens diretas com entrega instantânea via WebSockets,
              histórico armazenado no Cloud Firestore e autenticação isolada no back-end Node.js.
            </p>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-start gap-3 mb-5">
                <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Acesso protegido via Firebase Auth
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    Suas credenciais e tokens permanecem exclusivamente no servidor em sessão HttpOnly.
                  </p>
                </div>
              </div>

              <a
                href="/api/auth/google/popup"
                target="_blank"
                rel="opener"
                onClick={() => {
                  setWaitingAuth(true);
                  setErrorMsg(null);
                }}
                className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>{checking ? 'Validando sessão...' : 'Entrar com Google'}</span>
                <ArrowUpRight className="w-4 h-4" />
              </a>

              {waitingAuth && (
                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Concluiu o login na nova aba?
                  </span>
                  <button
                    type="button"
                    onClick={handleManualVerify}
                    disabled={checking}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                    <span>Verificar sessão</span>
                  </button>
                </div>
              )}

              {errorMsg && (
                <p role="alert" className="mt-4 text-xs text-red-600 dark:text-red-400">
                  {errorMsg}
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-7 flex">
            <div className="w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 flex items-stretch min-h-[340px]">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/zl_chat_workspace_hero_1796664320922.jpg"
                  alt="Ambiente de trabalho moderno utilizando o ZL Chat"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-10 text-center bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-900 dark:to-slate-800">
                  <MessageSquare className="w-10 h-10 text-blue-600 dark:text-blue-400 mb-3" />
                  <p className="font-display text-base font-semibold">ZL Chat Workspace</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Canais em tempo real e histórico persistente na nuvem.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
