// A small OIDC issuer for the tests: it signs what it is told to, wrong on purpose if asked, and lets anybody in.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { AddressInfo } from 'node:net';

type Mode = 'ok' | 'down' | 'badSignature' | 'denied' | 'noLogout';
export interface TestIssuer {
  url: string;
  /** Over the claims of the next tokens, `iss`, `aud`, `exp` and `nonce` included. */
  claims: Record<string, unknown>;
  mode: Mode;
  /** What the issuer was asked: the paths, in order. */
  seen: string[];
  /** What it says it takes, and how the secret came the last time. */
  authMethods?: string[]; secret?: { header?: string; body: string | null };
  /** The discovery answers under this path too. */
  prefix?: string;
  /** Over the document of the discovery. */
  publishes?: Record<string, unknown>;
  close(): Promise<void>;
}

export async function startTestIssuer({ port = 0 }: { port?: number } = {}): Promise<TestIssuer> {
  const [good, other] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('RS256')]);
  const jwk = { ...await exportJWK(good.publicKey), kid: 'k', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { challenge: string; nonce: string; clientId: string; redirect: string }>();
  const issuer: TestIssuer = { url: '', claims: {}, mode: 'ok', seen: [], close: async () => {} };
  const server = createServer((req, res) => {
    const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const url = new URL(req.url!, issuer.url);
    issuer.seen.push(url.pathname);
    if (issuer.mode === 'down') return void res.destroy();
    if (url.pathname === '/.well-known/openid-configuration' || url.pathname === `${issuer.prefix}/.well-known/openid-configuration`) {
      return json(200, {
        issuer: issuer.url, authorization_endpoint: `${issuer.url}/authorize`, token_endpoint: `${issuer.url}/token`, jwks_uri: `${issuer.url}/jwks`,
        response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
        ...(issuer.authMethods ? { token_endpoint_auth_methods_supported: issuer.authMethods } : {}),
        ...(issuer.mode === 'noLogout' ? {} : { end_session_endpoint: `${issuer.url}/logout` }),
        ...issuer.publishes,
      });
    }
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
    if (url.pathname === '/authorize') {
      const q = (k: string) => url.searchParams.get(k) ?? '';
      const back = new URL(q('redirect_uri'));
      back.searchParams.set('state', q('state'));
      if (issuer.mode === 'denied') back.searchParams.set('error', 'access_denied');
      else {
        if (q('code_challenge_method') !== 'S256') return json(400, { error: 'invalid_request' });
        const code = randomUUID();
        codes.set(code, { challenge: q('code_challenge'), nonce: q('nonce'), clientId: q('client_id'), redirect: q('redirect_uri') });
        back.searchParams.set('code', code);
      }
      res.writeHead(302, { location: back.href });
      return void res.end();
    }
    if (url.pathname === '/logout') {
      res.writeHead(302, { location: url.searchParams.get('post_logout_redirect_uri') ?? '/' });
      return void res.end();
    }
    if (url.pathname === '/token') {
      let text = '';
      req.on('data', (c: Buffer) => { text += c.toString(); });
      req.on('end', () => {
        const form = new URLSearchParams(text);
        issuer.secret = { header: req.headers.authorization, body: form.get('client_secret') };
        const code = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? ''); // once
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!code || code.challenge !== challenge || code.redirect !== form.get('redirect_uri')) return json(400, { error: 'invalid_grant' });
        const now = Math.floor(Date.now() / 1000);
        void new SignJWT({ iss: issuer.url, aud: code.clientId, sub: 'ana-1', iat: now, exp: now + 300, nonce: code.nonce, ...issuer.claims })
          .setProtectedHeader({ alg: 'RS256', kid: 'k' }).sign((issuer.mode === 'badSignature' ? other : good).privateKey)
          .then(id_token => json(200, { access_token: randomUUID(), token_type: 'Bearer', expires_in: 300, id_token }));
      });
      return;
    }
    json(404, { error: 'not_found' });
  });
  // the address of the servers of the GUI: on "localhost" (::1 where there is IPv6) both could get the same port, and answer for each other
  await new Promise<void>(ok => { server.listen(port, '127.0.0.1', ok); });
  issuer.url = `http://localhost:${(server.address() as AddressInfo).port}`;
  issuer.close = () => new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); });
  return issuer;
}
