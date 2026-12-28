import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getMe, onSessionLost, type Me } from '../api';
import { setDraftOwner } from '../plan/draftStore';
import { useTheme } from '../theme';
import { reload } from './go';
import { LoginPage, reasonText, Unreachable } from './LoginPage';
import { SessionNotice } from './SessionNotice';

type State = { at: 'asking' } | { at: 'out' } | { at: 'failed'; error: string } | { at: 'in'; user?: Me };

/** O motivo do login que não terminou, lido uma vez: some do endereço para não voltar ao recarregar a página. */
function takeReason(): string | undefined {
  const url = new URL(window.location.href);
  const reason = url.searchParams.get('login');
  if (reason === null) return undefined;
  url.searchParams.delete('login');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return reasonText(reason);
}

/** Só mostra a GUI a quem entrou, quando o servidor tem login; sem ele, mostra direto. */
export function LoginGate({ children }: { children: (user?: Me) => ReactNode }) {
  const [state, setState] = useState<State>({ at: 'asking' });
  const [lost, setLost] = useState(false);
  const [theme] = useTheme();
  const problem = useRef<{ text?: string } | null>(null);
  problem.current ??= { text: takeReason() };

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => onSessionLost(() => setLost(true)), []);

  const look = useCallback(() => {
    setState({ at: 'asking' });
    getMe().then((me) => {
      if (me.login && !me.user) { setState({ at: 'out' }); return; }
      const user = me.login ? me.user ?? undefined : undefined;
      setDraftOwner(user?.id ?? null); // antes de a GUI montar e ler o rascunho
      setState({ at: 'in', user });
    }).catch((e: unknown) => setState({ at: 'failed', error: e instanceof Error ? e.message : String(e) }));
  }, []);
  useEffect(look, [look]);

  // De volta à aba: a sessão pode ter voltado (o aviso some), acabado, ou ser de outra pessoa, que não pode ver nem mudar
  // o que está nesta tela.
  const id = state.at === 'in' ? state.user?.id : undefined;
  useEffect(() => {
    if (id === undefined) return;
    const on = () => {
      if (document.visibilityState !== 'visible') return;
      getMe().then((me) => {
        if (me.login && me.user && me.user.id !== id) reload();
        else setLost(me.login && !me.user);
      }).catch(() => { /* sem servidor agora: fica como está */ });
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [id]);

  if (state.at === 'asking') return null;
  if (state.at === 'out') return <LoginPage problem={problem.current.text} />;
  if (state.at === 'failed') return <Unreachable error={state.error} onRetry={look} />;
  return <>{children(state.user)}{lost && <SessionNotice />}</>;
}
