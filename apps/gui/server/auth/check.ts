// login-check: what can be known of the login without going in, for who is setting it up.
import { existsSync } from 'node:fs';
import { loadConfig } from '../config.ts';
import { checkAccess } from './config.ts';
import { createIssuer } from './issuer.ts';
import type { GuiConfig } from '../config.ts';
import type { Probe } from './issuer.ts';

/** What was checked, for people, and what to do when it is not right; never a secret. */
export interface LoginCheck { ok: boolean; text: string; warn?: true }

const good = (text: string): LoginCheck => ({ ok: true, text });
const bad = (text: string): LoginCheck => ({ ok: false, text });
const warning = (text: string): LoginCheck => ({ ok: true, text, warn: true });
const withoutSlash = (s: string) => s.replace(/\/+$/, '');

function failureOf(probe: Extract<Probe, { failure: string }>, issuer: string): LoginCheck {
  const { failure, detail } = probe;
  if (failure === 'indisponivel') return bad(`o emissor "${issuer}" não respondeu (${detail}): confira o endereço, a rede do servidor e, com autoridade própria, NODE_EXTRA_CA_CERTS`);
  if (failure === 'invalido') return bad(`o emissor "${issuer}" não publica uma configuração de login válida (${detail}): confira o endereço`);
  if (failure === 'qualquer-empresa') return bad(`o emissor "${issuer}" atende qualquer empresa, e o archlens o recusa: em "issuer", use o endereço com o id do diretório da sua`);
  const slash = withoutSlash(detail) === withoutSlash(issuer) ? '; a diferença é só a barra no fim' : '';
  return bad(`o emissor é outro: a configuração diz "${issuer}", e ele se apresenta como "${detail}"${slash}. Copie para "issuer" o endereço exato do provedor`);
}

/** Every check over the configuration in `file`; `envFile`: as in `serve`. */
export async function checkLogin(file: string, envFile?: string): Promise<LoginCheck[]> {
  if (!existsSync(file)) return [bad(`arquivo não encontrado: ${file}`)];
  let config: GuiConfig;
  try { config = loadConfig({ file, envFile }); } catch (e) {
    return [bad(e instanceof SyntaxError ? `${file} não é um JSON válido: ${e.message}` : (e as Error).message)];
  }
  const { auth, access } = config;
  if (!auth || !access) return [bad(`${file} não tem login: falta o bloco "auth" (docs/login.md)`)];
  const checks = [good('a configuração é válida, e as variáveis dos segredos existem')];
  const probe = await createIssuer(auth, access).probe();
  if ('failure' in probe) checks.push(failureOf(probe, auth.issuer));
  else {
    checks.push(good(`o emissor respondeu: ${probe.issuer}`));
    const { scopes, claims } = probe;
    const missing = scopes ? auth.scopes.split(/\s+/).filter(s => s && !scopes.includes(s)) : [];
    if (missing.length) checks.push(warning(`o emissor não lista o escopo ${missing.map(s => `"${s}"`).join(', ')}; se ele o recusar, o login falha`));
    if (claims && !claims.includes(auth.groupsClaim)) checks.push(warning(`o emissor não lista "${auth.groupsClaim}" entre o que manda no token. É comum não listar: entre com uma pessoa e veja se ela abre a base`));
  }
  const { unreachable } = checkAccess(access, config.bases.map(b => b.id));
  checks.push(unreachable.length ? bad(`ninguém tem acesso a: ${unreachable.map(id => `"${id}"`).join(', ')}; cite um grupo para cada base em "access"`) : good('toda base tem alguém no "access"'));
  checks.push(good(`registre no provedor o endereço de retorno ${auth.publicUrl}/auth/callback e o de saída ${auth.publicUrl}/`));
  return checks;
}
