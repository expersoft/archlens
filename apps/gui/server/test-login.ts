// A server with login over the test issuer, for the tests of the login and of the permissions.
import { createServer } from 'node:net';
import { startServer } from './app.ts';
import { startTestIssuer } from './test-issuer.ts';
import type { AddressInfo } from 'node:net';
import type { GuiServer, ServerOptions } from './app.ts';
import type { Access } from './auth/access.ts';
import type { AuthConfig } from './auth/config.ts';
import type { GuiConfig } from './config.ts';
import type { TestIssuer } from './test-issuer.ts';

/** The public address goes in the config, so the port is chosen before the server listens. */
const freePort = () => new Promise<number>(ok => {
  const s = createServer().listen(0, 'localhost', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); });
});
/** The `name=value` of the Set-Cookies that keep something. */
export const cookiesOf = (res: Response): string => res.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ');

export interface LoginServer {
  srv: GuiServer; url: string; idp: TestIssuer; auth: AuthConfig;
  /** A whole login, as the browser does it: the cookie of the session. */
  loginAs(claims: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
}
export async function startWithLogin({ config, access, auth: extra, idp: shared, ...opts }: { config: GuiConfig; access: Access; auth?: Partial<AuthConfig>; idp?: TestIssuer } & Omit<ServerOptions, 'config'>): Promise<LoginServer> {
  const idp = shared ?? await startTestIssuer();
  const port = await freePort();
  const auth: AuthConfig = {
    issuer: idp.url, clientId: 'archlens', clientSecret: 'segredo', sessionKey: 'k'.repeat(32), publicUrl: `http://localhost:${port}`,
    scopes: 'openid profile email', groupsClaim: 'groups', sessionHours: 8, ...extra,
  };
  const srv = await startServer({ config: { ...config, port, auth, access }, ...opts });
  await srv.ready;
  const url = `http://localhost:${port}`;
  return {
    srv, url, idp, auth,
    async loginAs(claims) {
      idp.claims = claims;
      const start = await fetch(`${url}/auth/login`, { redirect: 'manual' });
      const there = await fetch(start.headers.get('location')!, { redirect: 'manual' });
      const back = new URL(there.headers.get('location')!);
      const end = await fetch(`${url}${back.pathname}${back.search}`, { redirect: 'manual', headers: { cookie: cookiesOf(start) } });
      return cookiesOf(end);
    },
    async close() { await srv.close(); if (!shared) await idp.close(); },
  };
}
