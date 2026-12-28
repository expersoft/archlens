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
