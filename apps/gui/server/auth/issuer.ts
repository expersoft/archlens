// The conversation with the company's OIDC issuer: the only file that knows openid-client.
import * as oidc from 'openid-client';
import { isLocalUrl } from './config.ts';
import { namedGroups } from './access.ts';
import { log } from '../log.ts';
import type { Access, User } from './access.ts';
import type { CodedError } from '../../../../scripts/lib/index.ts';
import type { AuthConfig } from './config.ts';
import type { LoginState } from './session.ts';

/** Why a login did not happen, as the screen tells it: refused there, took too long, issuer unreachable, or not to be trusted. */
export type LoginFailure = 'recusado' | 'expirado' | 'indisponivel' | 'invalido';
/** `groups`: as they came in the token, before the ones nobody names are dropped. */
export interface Entered { user: User; groups: { count: number; claim: 'presente' | 'ausente' | 'incompleta' } }
/** What the issuer publishes of itself, or why it does not serve; `detail`: the issuer it says it is, in 'outro-emissor'. */
export type Probe = { issuer: string; claims?: string[]; scopes?: string[] } | { failure: 'indisponivel' | 'outro-emissor' | 'qualquer-empresa' | 'invalido'; detail: string };
export interface Issuer {
  start(): Promise<{ url: URL; login: LoginState }>;
  /** `search`: the query of the callback. */
  finish(search: string, login: LoginState): Promise<Entered>;
  /** Where to end the session of the issuer; null when it has no such address. Never throws. */
  logoutUrl(): Promise<string | null>;
  /** Asks the issuer who it is, without a login. Never throws. */
  probe(): Promise<Probe>;
}

const TIMEOUT_S = 10;

const failed = (reason: LoginFailure) => Object.assign(new Error(`login não concluído: ${reason}`), { code: 'E_GUI_LOGIN_FAILED', reason });

/** Of an error of the library, only what is safe to log: its cause may carry the token, the code or the secret. */
function describe(e: unknown): string {
  const { name, code, error, message, cause } = e as { name?: string; code?: string; error?: string; message?: string; cause?: { code?: string } };
  return [name, code, error, message, cause?.code].filter(x => typeof x === 'string' && x).join(' | ');
}

/** An issuer of Entra for every company ("common", "organizations"): the library would take a token of any of them. */
const ANY_TENANT = 'E_GUI_ANY_TENANT';
const isAnyTenant = (e: unknown) => (e as CodedError).code === ANY_TENANT;

/** Why the discovery failed, for who is setting the login up: the status, or the code of the network under the error. */
function whyNot(e: unknown): Probe {
  if (isAnyTenant(e)) return { failure: 'qualquer-empresa', detail: '' };
  const chain: { code?: string; status?: number; attribute?: string; body?: { issuer?: unknown } }[] = [];
  for (let x = e; x !== null && typeof x === 'object' && chain.length < 5; x = (x as { cause?: unknown }).cause) chain.push(x);
  const other = chain.find(x => x.attribute === 'issuer');
  if (other) return { failure: 'outro-emissor', detail: String(other.body?.issuer) };
  const answer = chain.find(x => x instanceof Response);
  const detail = answer ? `HTTP ${answer.status}` : chain.map(x => x.code).filter(c => typeof c === 'string').at(-1) ?? describe(e);
  return { failure: (answer ? answer.status! >= 500 : isUnavailable(e)) ? 'indisponivel' : 'invalido', detail };
}

/** No answer, or an answer of a server in trouble: not the login's fault. */
function isUnavailable(e: unknown): boolean {
  const { name, code, status, cause } = e as { name?: string; code?: string; status?: number; cause?: unknown };
  if (name === 'TimeoutError' || code === 'OAUTH_TIMEOUT' || (e instanceof TypeError && /fetch failed|terminated/.test(e.message))) return true;
  const answer = status ?? (cause instanceof Response ? cause.status : undefined);
  return answer !== undefined && answer >= 500;
}

/** The secret in the header, as the standard has it by default; in the body when that is all the issuer says it takes. */
function clientAuth(secret: string): oidc.ClientAuth {
  const basic = oidc.ClientSecretBasic(secret), post = oidc.ClientSecretPost(secret);
  return (server, ...rest) => {
    const methods = server.token_endpoint_auth_methods_supported;
    return (!methods || methods.includes('client_secret_basic') ? basic : post)(server, ...rest);
  };
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

export function createIssuer(auth: AuthConfig, access: Access): Issuer {
  const named = namedGroups(access);
  let found: oidc.Configuration | undefined;

  // Asked on the first use, not when the server starts: with the issuer down, who is already in goes on.
  async function discover(): Promise<oidc.Configuration> {
    if (found) return found;
    const config = await oidc.discovery(new URL(auth.issuer), auth.clientId, undefined, clientAuth(auth.clientSecret), {
      timeout: TIMEOUT_S,
      // Without the first one the library takes the token for good because it came from the token endpoint, whatever its signature.
      execute: [oidc.enableNonRepudiationChecks, ...(isLocalUrl(new URL(auth.issuer)) ? [oidc.allowInsecureRequests] : [])],
    });
    if (config.serverMetadata().issuer.includes('{tenantid}')) throw Object.assign(new Error('o emissor do login atende qualquer empresa: em auth.issuer, use o endereço com o id do diretório'), { code: ANY_TENANT });
    return found = config;
  }
  const available = () => discover().catch(e => {
    if (isAnyTenant(e)) { log.error(`archlens: ${(e as Error).message}`); throw failed('invalido'); }
    log.error(`archlens: o emissor do login não respondeu: ${describe(e)}`);
    throw failed('indisponivel');
  });

  function entered(claims: oidc.IDToken): Entered {
    const raw = claims[auth.groupsClaim];
    // Entra leaves the list out when it is too long, and says so in one of these two.
    const elsewhere = claims._claim_names;
    const incomplete = (auth.groupsClaim === 'groups' && String(claims.hasgroups) === 'true')
      || (elsewhere !== null && typeof elsewhere === 'object' && Object.hasOwn(elsewhere, auth.groupsClaim));
    const list = [...new Set((incomplete ? [] : Array.isArray(raw) ? raw : [raw]).filter((g): g is string => text(g) !== undefined))];
    const email = text(claims.email);
    const user: User = {
      org: 'default', id: claims.sub, name: text(claims.name) ?? text(claims.preferred_username) ?? claims.sub, ...(email ? { email } : {}),
      groups: list.filter(g => named.has(g)), ...(incomplete ? { incomplete } : {}),
    };
    return { user, groups: { count: list.length, claim: incomplete ? 'incompleta' : raw === undefined || raw === null ? 'ausente' : 'presente' } };
  }

  return {
    async start() {
      const config = await available();
      const login: LoginState = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: `${auth.publicUrl}/auth/callback`, scope: auth.scopes, state: login.state, nonce: login.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(login.verifier), code_challenge_method: 'S256',
      });
      return { url, login };
    },
    async finish(search, login) {
      const config = await available();
      try {
        const tokens = await oidc.authorizationCodeGrant(config, new URL(`${auth.publicUrl}/auth/callback${search}`), {
          expectedState: login.state, expectedNonce: login.nonce, pkceCodeVerifier: login.verifier, idTokenExpected: true,
        });
        return entered(tokens.claims()!); // idTokenExpected: there is one
      } catch (e) {
        log.error(`archlens: login não concluído: ${describe(e)}`);
        if ((e as { error?: string }).error === 'access_denied') throw failed('recusado');
        throw failed(isUnavailable(e) ? 'indisponivel' : 'invalido');
      }
    },
    async probe() {
      try {
        const { issuer, claims_supported: claims, scopes_supported: scopes } = (await discover()).serverMetadata();
        // For Entra and B2C the library lets the two differ.
        if (new URL(issuer).href !== new URL(auth.issuer).href) return { failure: 'outro-emissor', detail: issuer };
        return { issuer, ...(claims ? { claims: claims as string[] } : {}), ...(scopes ? { scopes } : {}) };
      } catch (e) { return whyNot(e); }
    },
    async logoutUrl() {
      if (auth.logoutUrl) return auth.logoutUrl;
      try { return oidc.buildEndSessionUrl(await discover(), { post_logout_redirect_uri: `${auth.publicUrl}/` }).href; } catch { return null; }
    },
  };
}
