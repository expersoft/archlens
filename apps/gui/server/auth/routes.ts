// /auth/*: in, back from the issuer, out, and who is here. It always goes back to "/": the GUI has no address per screen, so
// there is no address of return to be told, nor to be checked.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { User } from './access.ts';
import type { Issuer, LoginFailure } from './issuer.ts';
import type { Sessions } from './session.ts';

export interface AuthRoutesOptions {
  issuer: Issuer; sessions: Sessions;
  send(res: ServerResponse, status: number, body: unknown, headers?: OutgoingHttpHeaders): void;
  /** The guard of every POST; throws when it comes from another site. */
  checkPost(req: IncomingMessage): void;
}

/** What the screen is told of a person. */
const shown = ({ id, name, email, groups, incomplete }: User) => ({ id, name, ...(email ? { email } : {}), groups, ...(incomplete ? { incomplete } : {}) });

/** Answers a request to /auth; false: there is no such route. */
export function createAuthRoutes({ issuer, sessions, send, checkPost }: AuthRoutesOptions) {
  const go = (res: ServerResponse, location: string, cookies: string[] = []) => send(res, 302, {}, { location, ...(cookies.length ? { 'set-cookie': cookies } : {}) });
  const reasonOf = (e: unknown): LoginFailure => {
    const { code, reason } = e as { code?: string; reason?: LoginFailure };
    if (code !== 'E_GUI_LOGIN_FAILED' || !reason) throw e;
    return reason;
  };

  const routes: Record<string, { method: string; run(req: IncomingMessage, res: ServerResponse, search: string): Promise<void> }> = {
    '/auth/login': { method: 'GET', async run(_req, res) {
      try {
        const { url, login } = await issuer.start();
        go(res, url.href, [await sessions.sealLogin(login)]);
      } catch (e) { go(res, `/?login=${reasonOf(e)}`); }
    } },
    '/auth/callback': { method: 'GET', async run(req, res, search) {
      const { cookie } = req.headers;
      const login = await sessions.openLogin(cookie);
      const [, ended] = sessions.clear();
      if (!login || new URLSearchParams(search).get('state') !== login.state) {
        // Another tab began a login after this one, or it took too long.
        return go(res, await sessions.open(cookie) ? '/' : '/?login=expirado');
      }
      try { go(res, '/', [await sessions.seal(await issuer.finish(search, login)), ended]); } catch (e) { go(res, `/?login=${reasonOf(e)}`, [ended]); }
    } },
    '/auth/logout': { method: 'POST', async run(req, res) {
      checkPost(req);
      send(res, 200, { url: await issuer.logoutUrl() ?? '/' }, { 'set-cookie': sessions.clear() });
    } },
    '/auth/me': { method: 'GET', async run(req, res) {
      const user = await sessions.open(req.headers.cookie);
      send(res, 200, { login: true, user: user && shown(user) });
    } },
  };

  return async (req: IncomingMessage, res: ServerResponse, pathname: string, search: string): Promise<boolean> => {
    if (!Object.hasOwn(routes, pathname)) return false;
    const { method, run } = routes[pathname];
    if (req.method !== method) send(res, 405, { error: `método ${req.method} não permitido` });
    else await run(req, res, search);
    return true;
  };
}
