# Login e permissões por base, ciclo 1: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entrar no servidor da GUI com o login da empresa (OIDC) e ver e fazer, em cada base, só o que o papel permite.

**Architecture:** Uma pasta nova, `apps/gui/server/auth/`, com uma peça por arquivo: configuração, papéis, sessão, emissor e rotas de `/auth`. O `handler` de `app.ts` pergunta quem é a pessoa e o que ela pode antes de rodar qualquer rota de `/api`; cada rota declara a capacidade que exige. Sem `auth` na configuração, nada disso é criado.

**Tech Stack:** Node ≥ 22.18 com TypeScript direto; `openid-client` 6.9.1 e `jose` 6.3.1 (só em `apps/gui`); React 18; `node:test`, vitest, playwright-core; Keycloak em contêiner no CI.

**Spec:** `docs/superpowers/specs/2026-12-28-login-e-permissoes-design.md` (ciclo 1)

## Global Constraints

- Linha v1: branch a partir de `origin/next`, um PR para a `next`. O núcleo (`scripts/`) não ganha dependência; só mudam nele a opção `--no-auth` e a ajuda do `serve`.
- Uso local intacto: sem `auth`, em `localhost`, nenhuma rota, resposta, chave de `localStorage` ou tela muda. A única exceção é base desconhecida: de 400 para 404.
- Falha fecha: qualquer dúvida sobre pessoa, grupo ou papel dá menos acesso.
- Segredo nunca no JSON, em mensagem de erro, no log ou na resposta; o JSON traz só o nome da variável.
- Códigos: 401 `E_GUI_LOGIN`; 403 `E_GUI_FORBIDDEN`; base alheia ou inexistente, 404 `E_GUI_BASE`, com o mesmo corpo; configuração, `E_GUI_CONFIG`.
- Papéis: `leitor` = `ver`; `analista` = `ver`, `perguntar`; `editor` = `ver`, `perguntar`, `planejar`, `aplicar`.
- Textos de tela e de erro em português; comentários do servidor em inglês, como os vizinhos. Sem `any` nem `@ts-*`; nada de `on*=` nem recurso externo.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`. archlens-ask: sem impacto neste ciclo.

## O que a prova com a biblioteca mostrou

Feita em 2026-12-28 com um emissor falso. O construtor não precisa redescobrir:

- `authorizationCodeGrant` recusa sozinho `state`, `nonce`, `aud`, `iss` e validade errados.
- **Assinatura falsa passa** se não ligar `enableNonRepudiationChecks` em `discovery(..., { execute: [...] })`. Ligar sempre.
- `http:` no emissor exige `allowInsecureRequests`. Ligar só quando o host do emissor é local.
- `buildEndSessionUrl` lança `OAUTH_MISSING_SERVER_METADATA` se o emissor não publica endereço de saída.
- O pedido recusado pelo emissor chega como `AuthorizationResponseError`, com `error: 'access_denied'`.
- Um cookie com 30 grupos em GUID fica com cerca de 1,7 KB; o navegador aceita perto de 4 KB.

## Review Focus

1. **Duas abas entrando ao mesmo tempo:** a segunda troca o cookie do login em curso. Quem volta com `state` velho e já tem sessão vai para `/`; sem sessão, vê "Tentar de novo", nunca um erro cru. (Tarefa 4)
2. **Mesmo repositório em duas bases, liberado só numa:** o clone guardado da primeira não atende a segunda. (Tarefa 6)
3. **Endereço que burla o prefixo liberado** (`…/loja-x/../corporativo`, `%2e%2e`, `?`): não recebe credencial. (Tarefa 6)
4. **Sessão vencida durante uma pergunta ou com texto num editor:** aparece o aviso e nada do que foi escrito se perde. (Tarefa 8)
5. **Outra pessoa entra no mesmo navegador:** não vê base, rascunho nem conversa da anterior. (Tarefas 7 e 8)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/auth/config.ts` | Lê e confere `auth` e `access` |
| `apps/gui/server/auth/access.ts` | Papéis, capacidades, `User`, `Authorizer` |
| `apps/gui/server/auth/session.ts` | Cookies cifrados |
| `apps/gui/server/auth/issuer.ts` | Único a importar `openid-client` |
| `apps/gui/server/auth/routes.ts` | `/auth/login`, `callback`, `logout`, `me` |
| `apps/gui/server/plan/repo-access.ts` | Que credencial um clone pode usar |
| `apps/gui/server/test-issuer.ts` | Emissor falso dos testes |
| `apps/gui/web/src/login/` | Portão, página de entrada, aviso de sessão |
| `docs/login.md`, `docs/login/keycloak/` | Guia e exemplo |

---

### Tarefa 1: papéis e configuração

**Files:** Create `apps/gui/server/auth/config.ts`, `apps/gui/server/auth/access.ts`; Modify `apps/gui/server/config.ts`; Test `apps/gui/server/auth-config.test.mjs`

**Interfaces — Produces:**

```ts
// access.ts
export type Capability = 'ver' | 'perguntar' | 'planejar' | 'aplicar';
export type Role = 'leitor' | 'analista' | 'editor';
export const CAPABILITIES: Record<Role, readonly Capability[]>;
export type Access = Record<string, Record<string, Role>>; // base ou "*" → grupo ou "*" → papel
export interface User { org: 'default'; id: string; name: string; email?: string; groups: string[]; incomplete?: true }
export interface Authorizer { can(user: User, target: { org: string; base: string; capability: Capability }): boolean }
export function createAuthorizer(access: Access): Authorizer;
export function capabilitiesOf(a: Authorizer, user: User, base: string): Capability[];
// config.ts
export interface AuthConfig { issuer: string; clientId: string; clientSecret: string; sessionKey: string; publicUrl: string;
  scopes: string; groupsClaim: string; sessionHours: number; logoutUrl?: string }
export function checkAuth(raw: unknown, env: Env): AuthConfig;
export function checkAccess(raw: unknown, baseIds: string[]): { access: Access; unreachable: string[] };
// GuiConfig ganha: auth?: AuthConfig | false; access?: Access; warnings?: string[]
// ConfigOptions ganha: noAuth?: boolean
```

- [ ] **Passo 1: testes que falham.** Por `loadConfig` com arquivo temporário e `.env` ao lado:
  - `papel: vale o maior entre "*" e o da base`: com `access` do spec, `arquitetura-corporativa` tem as quatro capacidades em `varejo`; quem não tem grupo tem `['ver']` em `corporativo` e `[]` em `varejo`.
  - `grupo ou base chamados __proto__ ou constructor não dão acesso` (ler com `Object.hasOwn`).
  - `padrões`: `scopes` `'openid profile email'`, `groupsClaim` `'groups'`, `sessionHours` 8.
  - Uma recusa `E_GUI_CONFIG` por linha, com o nome do campo na mensagem: sem `issuer`; sem `clientId`; `publicUrl` com caminho, com consulta ou `http` fora de `localhost`; `issuer` `http` fora de `localhost`; `sessionHours` 0, 25 e 1.5; `scopes` sem `openid`; `logoutUrl` inválida; variável do segredo ausente; chave de sessão com 31 bytes; `auth` sem `access`; `access` sem `auth`; `auth: false` com `access`; papel `"admin"`; base `"outra"`.
  - `a mensagem de segredo ausente ou curto não traz o valor` e, na chave de sessão, traz `openssl rand -base64 32`.
  - `base sem ninguém vira aviso`: `warnings` com o id.
  - `--no-auth vence o arquivo`: `loadConfig({ file, noAuth: true }).auth === false`, sem ler o segredo.
- [ ] **Passo 2:** `node --test apps/gui/server/auth-config.test.mjs`. Esperado: falha por módulo ausente.
- [ ] **Passo 3: implementar.** O `.env` hoje só é lido com `llm` (`llmPart`); passa a ser lido também com `auth`, uma vez só. `publicUrl` é guardada como `origin` (sem barra no fim).
- [ ] **Passo 4:** rodar o teste e `node --test apps/gui/server/config.test.mjs`. Esperado: tudo passa.
- [ ] **Passo 5:** commit `GUI: papéis por base e configuração do login`.

### Tarefa 2: sessão em cookie cifrado

**Files:** Create `apps/gui/server/auth/session.ts`; Modify `apps/gui/package.json` e o lock (`jose` 6.3.1, `openid-client` 6.9.1, versões exatas); Test `apps/gui/server/auth-session.test.mjs`

**Interfaces — Consumes:** `AuthConfig`, `User`. **Produces:**

```ts
export interface LoginState { state: string; nonce: string; verifier: string }
export interface Sessions {
  open(cookieHeader: string | undefined): Promise<User | null>;      // null em qualquer dúvida, nunca lança
  seal(user: User): Promise<string>;                                  // valor de Set-Cookie
  openLogin(cookieHeader: string | undefined): Promise<LoginState | null>;
  sealLogin(s: LoginState): Promise<string>;                          // 10 minutos
  clear(): string[];                                                  // apaga os dois
}
export function createSessions(auth: AuthConfig, now?: () => Date): Sessions;
```

- [ ] **Passo 1: testes que falham.**
  - Ida e volta de `User` e de `LoginState`.
  - `null` para: cookie ausente, texto qualquer, um caractere trocado, vencido (relógio adiantado `sessionHours`), outra chave, outro `issuer`, outro `clientId`, e **o cookie do login no lugar do da sessão** (e o contrário).
  - Atributos exatos com `https`: nome `__Host-archlens-session`, `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`; com `http://localhost`: nome `archlens-session`, sem `Secure`.
  - Cookie acima de 3.800 caracteres: `seal` grava a pessoa com `groups: []` e `incomplete: true`, e o valor cabe.
- [ ] **Passo 2:** `node --test apps/gui/server/auth-session.test.mjs`. Esperado: falha por módulo ausente.
- [ ] **Passo 3: implementar** com `EncryptJWT`/`jwtDecrypt` (`dir`, `A256GCM`). Chave por `hkdfSync('sha256', sessionKey, '', info, 32)`, com `info` = propósito (`session` ou `login`) + emissor + aplicativo, separados por `\n`. É isso que faz trocar o emissor derrubar as sessões e um cookie não servir no lugar do outro.
- [ ] **Passo 4:** rodar o teste e `npm --prefix apps/gui audit --audit-level=high`. Esperado: passa, sem alerta.
- [ ] **Passo 5:** commit `GUI: sessão em cookie cifrado`.

### Tarefa 3: conversa com o emissor

**Files:** Create `apps/gui/server/auth/issuer.ts`, `apps/gui/server/test-issuer.ts`; Test `apps/gui/server/auth-issuer.test.mjs`

**Interfaces — Consumes:** `AuthConfig`, `Access`, `LoginState`, `User`. **Produces:**

```ts
export type LoginFailure = 'recusado' | 'expirado' | 'indisponivel' | 'invalido'; // E_GUI_LOGIN_FAILED, em `reason`
export interface Issuer {
  start(): Promise<{ url: URL; login: LoginState }>;
  finish(search: string, login: LoginState): Promise<User>;
  logoutUrl(): Promise<string | null>;   // nunca lança
}
export function createIssuer(auth: AuthConfig, access: Access): Issuer;
// test-issuer.ts
export interface TestIssuer { url: string; claims: Record<string, unknown>; mode: 'ok' | 'down' | 'badSignature' | 'denied' | 'noLogout'; close(): Promise<void> }
export function startTestIssuer(opts?: { port?: number }): Promise<TestIssuer>;
```

O emissor falso assina com `jose`, confere o PKCE (`S256`), aceita cada código uma vez e autoriza sem perguntar. `claims` sobrepõe os campos do token, inclusive `iss`, `aud`, `exp` e `nonce`.

- [ ] **Passo 1: testes que falham.**
  - Sucesso: `User` com `id` = `sub`, nome de `name`, senão `preferred_username`, senão `sub`.
  - `invalido` para: assinatura falsa, `iss`, `aud` e `nonce` errados, token vencido, código repetido, `state` trocado. Teste separado, por ser o que a biblioteca não faz sozinha: `assinatura falsa é recusada`.
  - `recusado` com `access_denied`; `indisponivel` com o emissor fora do ar, **e a tentativa seguinte, com ele de volta, funciona**.
  - Grupos: só os citados em `access` ficam; texto vira lista de um; número, objeto e ausência dão `[]`; `hasgroups: true` ou `_claim_names: { groups: … }` dão `groups: []` e `incomplete: true`.
  - `logoutUrl`: o de `auth.logoutUrl` tal como escrito, quando existe; senão o do emissor com `client_id` e `post_logout_redirect_uri=<publicUrl>/`; `null` quando ele não publica ou está fora do ar.
- [ ] **Passo 2:** `node --test apps/gui/server/auth-issuer.test.mjs`. Esperado: falha por módulo ausente.
- [ ] **Passo 3: implementar.** A descoberta é feita no primeiro uso e guardada; se falhar, não é guardada. Limite de 10 s. O endereço passado a `authorizationCodeGrant` é `publicUrl + '/auth/callback' + search`, nunca o do pedido. A causa vai para o log do servidor, sem token nem código.
- [ ] **Passo 4:** rodar o teste. Esperado: passa.
- [ ] **Passo 5:** commit `GUI: login OIDC com o emissor da empresa`.

### Tarefa 4: rotas de login

**Files:** Create `apps/gui/server/auth/routes.ts`; Modify `apps/gui/server/app.ts`; Test `apps/gui/server/auth-routes.test.mjs`

**Interfaces — Consumes:** `Sessions`, `Issuer`. **Produces:** `createAuthRoutes(opts): (req, res, pathname, search) => Promise<boolean>` (true: respondeu); no `app.ts`, `userOf(req): Promise<User | null>`.

| Rota | Resposta |
|---|---|
| `GET /auth/login` | 302 ao emissor, com o cookie do login; emissor fora: 302 a `/?login=indisponivel` |
| `GET /auth/callback` | 302 a `/`, com a sessão e sem o cookie do login; falha: 302 a `/?login=<motivo>` |
| `POST /auth/logout` | 200 `{ url }`: o endereço de saída ou `/`; apaga os cookies |
| `GET /auth/me` | `{ login: false }`, `{ login: true, user: null }` ou `{ login: true, user: { id, name, email?, groups, incomplete? } }` |

- [ ] **Passo 1: testes que falham,** com o servidor e o emissor falso de pé (porta livre escolhida antes, para compor `publicUrl`):
  - Login completo seguindo os redirecionamentos; `me` devolve a pessoa.
  - `volta com state velho`: com sessão válida vai a `/`; sem ela, a `/?login=expirado`.
  - `/auth/login?next=https://mal.example` ignora o parâmetro e termina em `/`.
  - `logout` de outra origem: 403; `GET /auth/logout`: 405.
  - Sem `auth`: `me` diz `{ login: false }` e as outras rotas de `/auth` são 404.
  - Todas respondem com `cache-control: no-store` e os cabeçalhos de segurança.
- [ ] **Passo 2:** `node --test apps/gui/server/auth-routes.test.mjs`. Esperado: falha com 404 em `/auth/me`.
- [ ] **Passo 3: implementar.** A volta é sempre a `/`: a GUI não tem endereço por tela, então não há parâmetro de volta a validar.
- [ ] **Passo 4:** rodar o teste. Esperado: passa.
- [ ] **Passo 5:** commit `GUI: rotas de entrada e saída`.

### Tarefa 5: autorização em toda rota

**Files:** Modify `apps/gui/server/app.ts`, `apps/gui/server/plan/routes.ts`, `apps/gui/server/bases.ts`, `apps/gui/server/index.ts`, `scripts/lib/cli/commands/serve.ts`, `scripts/lib/cli/args.ts`, `scripts/lib/cli/help.ts`; Test `apps/gui/server/auth-access.test.mjs` e ajustes em `app.test.mjs`

**Interfaces — Produces:**

```ts
export type Need = Capability | 'entrar' | 'sem-login';
export type Route = [method: string, path: RegExp, need: Need, handler: …]; // sem `need` não compila
// GuiServer ganha: routes: readonly { method: string; path: RegExp; need: Need }[]; publicUrl: string (sem login, igual a url)
// GET /api/bases: cada base ganha can: Capability[] (sem login, as quatro)
```

- [ ] **Passo 1: testes que falham.**
  - **Matriz:** percorre `srv.routes`, com um exemplo de caminho por rota; rota sem exemplo falha o teste. Para cada uma: sem sessão, 401 `E_GUI_LOGIN`; com cada papel, 403 `E_GUI_FORBIDDEN` quando falta a capacidade e outra resposta quando não falta; numa base alheia, 404. Inclui `ask` e `plan`, que respondem em fluxo.
  - A tabela `need` bate com a do spec, escrita à mão no teste.
  - `base alheia e base inexistente respondem igual`: mesmo status e mesmo corpo, trocado o id.
  - `caminho desconhecido de /api sem sessão é 401`.
  - `/api/bases` só traz as bases da pessoa, com `can`; `telemetry` é 403 com login e 200 sem.
  - `o papel segue a configuração atual`: o mesmo cookie, num servidor reiniciado com outro `access`, muda de papel.
  - Com login: Host diferente do de `publicUrl` é 403 mesmo com `host: '0.0.0.0'`; POST com `Origin` diferente de `publicUrl` é 403; `X-Forwarded-Host` não muda nada; `/api` responde `no-store`.
  - Iniciar em `0.0.0.0` sem `auth` rejeita com `E_GUI_CONFIG` e cita `--no-auth`; com `auth: false`, sobe.
- [ ] **Passo 2:** `node --test apps/gui/server/auth-access.test.mjs`. Esperado: falha.
- [ ] **Passo 3: implementar.** Ordem no `handler`: Host, origem do POST, sessão, rota, base, capacidade, corpo. A recusa de iniciar fica em `startServer`, para valer também a quem não passa pela CLI. Os testes de `app.test.mjs` que usam `0.0.0.0` passam a declarar `auth: false`. No `serve`: `--no-auth`, o endereço mostrado e aberto é `publicUrl`, e `config.warnings` sai no terminal. O aviso de Planejar aberto na rede só vale com `auth: false`.
- [ ] **Passo 4:** rodar o teste, `npm run cli-doc`, `node --test tests/cli*.test.mjs` e `npm --prefix apps/gui run test:server`. Esperado: tudo passa.
- [ ] **Passo 5:** commit `GUI: toda rota exige a permissão da base`.

### Tarefa 6: repositórios liberados por base

**Files:** Create `apps/gui/server/plan/repo-access.ts`; Modify `apps/gui/server/plan/repo.ts`, `apps/gui/server/plan/routes.ts`, `apps/gui/server/config.ts`; Test `apps/gui/server/repo-access.test.mjs`, `repo.test.mjs`

**Interfaces — Produces:**

```ts
export type RepoRules = Record<string, string[]>;                    // PlanConfig.repositories
export function isReleased(rules: RepoRules | undefined, base: string, url: string): boolean;
// GitSettings ganha: credentials?: 'server' | 'none'   (ausente = 'server', o uso de hoje)
```

- [ ] **Passo 1: testes que falham.**
  - `isReleased`: endereço exato, com e sem `.git` e barra no fim; `loja-*` aceita `loja-web`; `"*"` vale para toda base; host sem diferença de maiúscula, caminho com. Falso para `…/loja-x/../corporativo`, `…/loja-%2e%2e/x`, `…/loja-x?y`, `…/loja-x//y`, `github.com.mal.example`, outra base e lista ausente.
  - Configuração: recusa entrada sem caminho depois do host (`https://*`, `https://github.com*`), `*` no meio, credencial no endereço, base desconhecida, `file://`.
  - `gitEnv` com `credentials: 'none'`: sem `GIT_ASKPASS`, token, `SSH_*` nem `GIT_SSH*`; `GIT_CONFIG_GLOBAL` = `/dev/null` (`NUL` no Windows), `GIT_CONFIG_NOSYSTEM` = `1`, `HOME` e `USERPROFILE` numa pasta vazia da própria clonagem, `GIT_ALLOW_PROTOCOL` = `https`, `credential.helper` vazio.
  - `o clone anônimo não usa .netrc nem insteadOf da máquina`: com os dois numa casa falsa, um servidor `https` local de teste não recebe `Authorization`, e o endereço não é trocado. Certificado de teste só por `GIT_SSL_CAINFO`.
  - `ssh` e `file://` com `'none'`: `E_GUI_REPO`, "este repositório não está liberado para esta base (plan.repositories); fora da lista, só leio repositórios públicos por https".
  - `o clone de uma base não atende outra`: o mesmo endereço aberto com `'server'` e depois com `'none'` clona de novo, inclusive com os dois pedidos ao mesmo tempo.
  - `o repositório que vem no rascunho passa pela mesma regra`: `POST plan` com um rascunho que cita um repositório não liberado não o clona com credencial.
- [ ] **Passo 2:** `node --test apps/gui/server/repo-access.test.mjs`. Esperado: falha por módulo ausente.
- [ ] **Passo 3: implementar.** A decisão mora em `openRepo`, por onde todo clone passa: as chaves de `entries`, `latest` e `pending` ganham o tipo de credencial. A rota calcula `credentials` com login ligado; sem login, não informa.
- [ ] **Passo 4:** rodar os dois testes. Esperado: passam.
- [ ] **Passo 5:** commit `GUI: a credencial do servidor só clona o que a base libera`.

### Tarefa 7: rascunho por pessoa

**Files:** Modify `apps/gui/web/src/plan/draftStore.ts`; Test `apps/gui/web/src/plan/draftStore.test.ts`

**Interfaces — Produces:** `setDraftOwner(id: string | null): void`. Chaves: sem dono, `archlens-gui-draft:<base>`, como hoje; com dono, `archlens-gui-draft:<id codificado>:<base>`; idem para `chat`.

- [ ] **Passo 1: testes que falham:** `sem dono, a chave é a de hoje` (chave literal); `uma pessoa não lê o rascunho nem a conversa da outra`, por `load`, `save`, `clear` e `unreadable`; `o id com ":" não se confunde com o de outra base`.
- [ ] **Passo 2:** `npx vitest run web/src/plan/draftStore.test.ts` em `apps/gui`. Esperado: falha, função ausente.
- [ ] **Passo 3: implementar** (`encodeURIComponent` no id).
- [ ] **Passo 4:** rodar de novo. Esperado: passa.
- [ ] **Passo 5:** commit `GUI: rascunho separado por pessoa`.

### Tarefa 8: a tela

**Files:** Create `apps/gui/web/src/login/LoginGate.tsx`, `LoginPage.tsx`, `SessionNotice.tsx` e `login.test.tsx`; Modify `api.ts`, `main.tsx`, `App.tsx`, `Shell.tsx`, `styles.css`

**Interfaces — Consumes:** `/auth/me`, `can` das bases, `setDraftOwner`. **Produces:** `getMe()`, `logout()`, `onSessionLost(fn): () => void` em `api.ts`; `BaseInfo.can: Capability[]`; `App` recebe `user?: Me`.

- [ ] **Passo 1: testes que falham.**
  - Sem login no servidor: o `App` abre direto, sem nome nem "Sair".
  - `user: null`: botão-link "Entrar com o login da empresa" para `/auth/login`, sem redirecionar sozinho; o `App` não é montado.
  - `?login=<motivo>` mostra a frase e sai do endereço:

    | Motivo | Frase |
    |---|---|
    | `recusado` | O login foi recusado pelo provedor da empresa. |
    | `expirado` | O login demorou demais ou foi aberto em outra aba. Tente de novo. |
    | `indisponivel` | Não consegui falar com o provedor de login. Tente de novo em alguns minutos. |
    | `invalido` | O provedor respondeu, mas o login não pôde ser confirmado. Avise quem administra o archlens. |

  - Sem nenhuma base: "Sua conta não tem acesso a nenhuma base.", nome, email e "Grupos reconhecidos: …" ou "nenhum"; com `incomplete`: "O provedor não enviou todos os seus grupos. Quem administra pode resolver isso usando papéis de aplicativo."
  - Barra do topo: nome da pessoa e "Sair", que chama `logout` e vai ao endereço devolvido.
  - Sem `perguntar`: a busca não oferece perguntas e a aba do histórico não mostra o campo de conversa; sem `planejar`: sem "Planejar" e sem editar no Navegar. Trocar de base troca o que aparece.
  - 401 `E_GUI_LOGIN` em chamada comum ou em fluxo: um só aviso, "Sua sessão venceu.", com "Entrar de novo"; a tela e o texto num editor continuam lá.
  - O dono do rascunho é definido antes de o `App` montar.
- [ ] **Passo 2:** `npx vitest run web/src/login` em `apps/gui`. Esperado: falha.
- [ ] **Passo 3: implementar** com os tokens de cor e o tema existentes; nada de cor nova. A página de entrada usa o logo só depois do login, porque `/api/brand` exige sessão.
- [ ] **Passo 4:** `npm --prefix apps/gui run test:web` e `npm --prefix apps/gui run build`. Esperado: passam.
- [ ] **Passo 5:** commit `GUI: página de entrada, saída e aviso de sessão`.

### Tarefa 9: ponta a ponta e Keycloak

**Files:** Create `apps/gui/e2e/login.test.mjs`, `apps/gui/e2e/keycloak.test.mjs`, `docs/login/keycloak/compose.yaml`, `realm.json`, `archlens-gui.json`; Modify `.github/workflows/ci.yml`

- [ ] **Passo 1: `login.test.mjs`,** com o emissor falso: entrar; ver só as próprias bases; leitor sem Planejar; sair volta à página de entrada; cookie apagado no meio, com rascunho: aviso, entrar de novo, rascunho presente; segunda pessoa no mesmo navegador não o vê; nenhuma violação de CSP.
- [ ] **Passo 2:** `npm --prefix apps/gui run build && node --test apps/gui/e2e/login.test.mjs`. Esperado: passa. Defeito achado aqui vira teste na tarefa dona.
- [ ] **Passo 3: `keycloak.test.mjs`,** pulado sem `KEYCLOAK_URL`: uma pessoa por papel entra pela página do Keycloak e recebe as capacidades certas; sair encerra; o segredo e as senhas do `realm.json` são de exemplo, e o arquivo diz isso.
- [ ] **Passo 4: job novo `login`** ("Login com Keycloak"): sobe a imagem `quay.io/keycloak/keycloak:26.8.4` com `start-dev --import-realm`, espera a descoberta responder, roda o teste. Não roda neste contêiner, que não tem Docker: a prova é o CI do PR.
- [ ] **Passo 5:** commit `GUI: login testado no navegador e com o Keycloak`.

### Tarefa 10: documentação

**Files:** Create `docs/login.md`; Modify `docs/GUI.md`, `docs/modelo-de-ameacas.md`, `README.md`, `CHANGELOG.md`, `docs/superpowers/roadmap.md`

- [ ] **Passo 1: `docs/login.md`:** configuração campo a campo; papéis; Entra ID (papéis de aplicativo, `groupsClaim: "roles"`), Okta, Cognito (`cognito:groups`, `logoutUrl` própria, grupos de SAML por gatilho Lambda), Keycloak com o exemplo; quem só tem SAML; `plan.repositories`; servidor atrás de proxy TLS; computador compartilhado e o que "Sair" encerra; aviso sobre `"*"` em emissor de cadastro aberto; trocar a chave derruba todos; `--no-auth`. Cada passo de provedor cita a página oficial, relida na hora de escrever.
- [ ] **Passo 2:** no modelo de ameaças, o modo "servidor com login", os riscos que o ciclo fecha ou reduz (credencial do clone, telemetria, Host livre em `0.0.0.0`) e os quatro riscos aceitos do spec. Em `GUI.md`, trocar os avisos de "ponha um proxy na frente". No `CHANGELOG.md`, como incompatíveis: a recusa de escutar na rede sem login e base desconhecida em 404.
- [ ] **Passo 3:** `npm run check-docs`. Esperado: `✓ documentação`.
- [ ] **Passo 4:** commit `Documentação do login e das permissões`.

## Fechamento

- [ ] `npm run ci`, `npm run gui:test` e `npm --prefix apps/gui run test:e2e`. Esperado: passam. "12. foco visível" falha só neste contêiner; conferir no CI.
- [ ] Conferir os critérios de aceite 2, 3, 4 e 7 do spec, um a um. O 1 (provedor da empresa) é do dono; o 5 e o 6 são dos ciclos 2 e 3.
