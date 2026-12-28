import type { ReactNode } from 'react';
import type { Me } from '../api';
import { ArchlensMark } from '../icons';

/** O que o servidor diz em `/?login=<motivo>` quando o login não termina. */
const REASONS = new Map([
  ['recusado', 'O login foi recusado pelo provedor da empresa.'],
  ['expirado', 'O login demorou demais ou foi aberto em outra aba. Tente de novo.'],
  ['indisponivel', 'Não consegui falar com o provedor de login. Tente de novo em alguns minutos.'],
  ['invalido', 'O provedor respondeu, mas o login não pôde ser confirmado. Avise quem administra o archlens.'],
]);
export const reasonText = (reason: string | null) => (reason === null ? undefined : REASONS.get(reason));

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="login">
      <div className="login-in">
        {/* a marca do archlens: o logo da empresa só é servido a quem entrou */}
        <h1><ArchlensMark />archlens</h1>
        {children}
      </div>
    </main>
  );
}

export function LoginPage({ problem }: { problem?: string }) {
  return (
    <Page>
      {problem && <p className="warn" role="alert">{problem}</p>}
      <p>Entre para consultar a arquitetura da empresa.</p>
      <a className="login-go primary" href="/auth/login">Entrar com o login da empresa</a>
    </Page>
  );
}

export function Unreachable({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <Page>
      <p className="warn" role="alert">Não consegui falar com o servidor: {error}</p>
      <button type="button" className="login-go primary" onClick={onRetry}>Tentar de novo</button>
    </Page>
  );
}

/** Entrou, mas nenhuma base é liberada para a conta. */
export function NoAccess({ user, problem, onLogout }: { user: Me; problem?: string | null; onLogout: () => void }) {
  return (
    <Page>
      <p><b>Sua conta não tem acesso a nenhuma base.</b></p>
      <p>{user.name}{user.email && user.email !== user.name && <><br />{user.email}</>}</p>
      <p>Grupos reconhecidos: {user.groups.length ? user.groups.join(', ') : 'nenhum'}</p>
      {user.incomplete && <p className="warn">O provedor não enviou todos os seus grupos. Quem administra pode resolver isso usando papéis de aplicativo.</p>}
      {problem && <p className="warn" role="alert">{problem}</p>}
      <button type="button" className="login-go" onClick={onLogout}>Sair</button>
    </Page>
  );
}
