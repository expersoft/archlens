import { useState } from 'react';
import { CloseIcon } from '../icons';

/** O provedor cortou a lista de grupos: a pessoa entra só com o que vale para todos, e pode ter menos do que deveria. */
export const INCOMPLETE = 'O provedor não enviou todos os seus grupos. Quem administra pode resolver isso usando papéis de aplicativo.';
export function IncompleteNotice() {
  const [shown, setShown] = useState(true);
  if (!shown) return null;
  return (
    <div className="session-lost low" role="status">
      <span>{INCOMPLETE} Até lá, você pode ver e fazer menos do que deveria.</span>
      <button type="button" aria-label="Fechar o aviso" onClick={() => setShown(false)}><CloseIcon /></button>
    </div>
  );
}

/**
 * A sessão venceu com a tela aberta. O login abre em outra aba: nesta, o que a pessoa escrevia continua onde está, e o
 * aviso some quando ela volta.
 */
export function SessionNotice() {
  return (
    <div className="session-lost" role="alert">
      <span>Sua sessão venceu.</span>
      <a href="/auth/login" target="_blank" rel="noopener">Entrar de novo</a>
    </div>
  );
}
