// Who is logged in, kept in an encrypted cookie: the server keeps nothing, so it can restart or have copies.
import { hkdfSync } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import type { JWTPayload } from 'jose';
import type { User } from './access.ts';
import type { AuthConfig } from './config.ts';

/** What the callback has to match with the request that opened the login. */
export interface LoginState { state: string; nonce: string; verifier: string }
export interface Sessions {
  /** Null on any doubt; never throws. */
  open(cookieHeader: string | undefined): Promise<User | null>;
  /** The Set-Cookie of a new session. */
  seal(user: User): Promise<string>;
  openLogin(cookieHeader: string | undefined): Promise<LoginState | null>;
  sealLogin(login: LoginState): Promise<string>;
  /** The Set-Cookies that end both. */
  clear(): string[];
}

const LOGIN_SECONDS = 600;
/** Browsers drop a cookie past about 4 KB, name and attributes included. */
const VALUE_MAX = 3800;

function cookieOf(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function createSessions(auth: AuthConfig, now: () => Date = () => new Date()): Sessions {
  const secure = auth.publicUrl.startsWith('https:');
  // A key for each purpose, tied to the issuer and to the application: a cookie of one is nothing to the other, and
  // changing the issuer ends every session.
  const jar = (purpose: 'session' | 'login', seconds: number) => {
    const key = new Uint8Array(hkdfSync('sha256', auth.sessionKey, '', `${purpose}\n${auth.issuer}\n${auth.clientId}`, 32));
    const name = `${secure ? '__Host-' : ''}archlens-${purpose}`;
    const cookie = (value: string, age: number) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
    return {
      cookie,
      clear: () => cookie('', 0),
      async value(data: object) {
        const at = Math.floor(now().getTime() / 1000);
        return new EncryptJWT({ data }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setIssuedAt(at).setExpirationTime(at + seconds).encrypt(key);
      },
      async read(header: string | undefined): Promise<unknown> {
        const value = cookieOf(header, name);
        if (!value) return null;
        try {
          const { payload } = await jwtDecrypt<JWTPayload & { data?: unknown }>(value, key, {
            currentDate: now(), requiredClaims: ['exp'], keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
          });
          return payload.data ?? null;
        } catch { return null; }
      },
    };
  };
  const sessionSeconds = auth.sessionHours * 3600;
  const session = jar('session', sessionSeconds), login = jar('login', LOGIN_SECONDS);
  // what read() gives was written here with the same key: its shape is known
  return {
    open: async header => await session.read(header) as User | null,
    async seal(user) {
      let value = await session.value(user);
      if (value.length > VALUE_MAX) value = await session.value({ ...user, groups: [], incomplete: true });
      return session.cookie(value, sessionSeconds);
    },
    openLogin: async header => await login.read(header) as LoginState | null,
    sealLogin: async state => login.cookie(await login.value(state), LOGIN_SECONDS),
    clear: () => [session.clear(), login.clear()],
  };
}
