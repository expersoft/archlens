# Empacotamento e operação, entrega 1 (servidor e imagem): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma imagem do archlens que roda sem privilégio, diz se está saudável, registra e mede o que faz, e copia e restaura as bases.

**Architecture:** Três módulos novos no servidor (`log`, `metrics`, `internal`), ligados pelo contexto do pedido. Copiar e restaurar é do núcleo e sai pela CLI; o agendamento do servidor chama a própria CLI num processo à parte, para não ocupar quem responde às pessoas.

**Tech Stack:** o de hoje, mais `prom-client` (em `apps/gui`), carregado só com a porta interna ligada. Imagem: Node 22 sobre Debian `slim`, `git`, `openssh-client`, `tini`.

**Spec:** `docs/superpowers/specs/2027-01-01-empacotamento-e-operacao-design.md` (seção "Entrega 1")

**O que muda para quem usa:** nada na tela, salvo um código no erro interno. Quem administra ganha a imagem e os comandos `backup` e `restore`.

## Global Constraints

- Branch a partir de `origin/next`; um PR para a `next`.
- `archlens serve architecture` continua como hoje: sem porta interna, log em texto, nada novo para configurar.
- Porta interna **9464**, rotas `/healthz`, `/readyz`, `/metrics`; a porta pública não as conhece.
- Sinal a cada **15 s** parados. Cópia tenta até **cinco** vezes.
- Nenhuma métrica traz pessoa, pergunta, elemento ou mensagem de erro. Nenhum log traz token, cookie, email, pergunta ou conteúdo da base.
- Falha de modelo, de emissor ou de cópia nunca derruba o servidor.
- UID e GID **10001**, raiz só para leitura; escrita só em `/data`, `/backups` e `/tmp`.
- O servidor da GUI importa do núcleo só `scripts/lib/index.ts`; nome novo entra em `tests/core-boundary.test.mjs`.
- Textos em português; comentários em inglês.

## Decisões deste plano

1. **O contexto do pedido viaja por `AsyncLocalStorage`.** Assim o log e a contagem de erros sabem de qual pedido se trata sem mudar a assinatura de todo mundo.
2. **Identificador curto** (12 caracteres hexadecimais), para dar para ditar por telefone.
3. **A pasta da base na imagem é `/data/<id>/architecture`.** O `ARCHITECTURE.md` é gravado **ao lado** da pasta da base: duas bases direto em `/data` disputariam o mesmo arquivo.
4. **Arquivo temporário recente na base conta como "mudando".** É o que fecha a brecha de copiar entre duas trocas de arquivo. Com mais de 60 s, é sobra de um processo morto: ignora e não copia.
5. **Link simbólico dentro da base é recusado na cópia,** com o nome dele. Seguir poderia trazer o que está fora da base; copiar o link daria uma cópia incompleta.
6. **`tini` como primeiro processo.** O segundo `SIGTERM`, que sai sem esperar, não funciona quando o Node é o processo 1.
7. **Certificado da empresa com um ajuste só.** `GIT_SSL_CAINFO` **substitui** a lista do sistema, em vez de somar. A entrada da imagem junta as duas quando só `NODE_EXTRA_CA_CERTS` foi dado.
8. **Erro fatal ao iniciar continua em texto,** na saída de erro. Só o que o servidor no ar escreve vira JSON.

## Review Focus

1. **Alguém grava sem parar enquanto a cópia roda, ou o processo morre no meio dela:** nunca fica uma pasta com nome de cópia pronta e conteúdo misturado. (Tarefa 6)
2. **`restore --replace` quando a base é o próprio ponto de montagem, ou a segunda troca de nome falha:** a base de antes volta ao lugar, com mensagem que diz o que fazer. (Tarefa 6)
3. **O modelo fica mudo e a pessoa fecha a aba:** o sinal para de ser enviado, sem temporizador sobrando nem erro de escrita. (Tarefa 4)
4. **O volume de cópias enche, ou a base some entre duas cópias:** vai ao log, a métrica para de avançar, as cópias antigas ficam. (Tarefas 6 e 7)
5. **Endereço inventado, com ids aleatórios ou método estranho:** não cria rótulo novo nas métricas. (Tarefa 2)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/{log,request-context}.ts` (novos) | Saída em texto ou JSON; o pedido em curso |
| `apps/gui/server/metrics.ts` (novo) | Contadores, e o modelo medido |
| `apps/gui/server/internal.ts` (novo) | A porta interna |
| `apps/gui/server/ndjson.ts` (novo) | A resposta em linhas, com o sinal |
| `apps/gui/server/backup-schedule.ts` (novo) | Quando copiar |
| `scripts/lib/backup.ts`, `scripts/lib/cli/commands/{backup,restore}.ts` (novos) | Copiar e restaurar |
| `apps/gui/server/{app,config,bases,index,startup}.ts`, `auth/audit.ts`, `plan/routes.ts`, `commands/serve.ts` | Ligação das peças |
| `Dockerfile`, `.dockerignore`, `deploy/image/entrypoint.sh`, `deploy/tests/image.test.mjs`, `scripts/licenses.mjs` (novos) | Imagem |
| `.github/workflows/{ci,tag}.yml` | Testar e distribuir |

---

### Task 1: um lugar só para o que o servidor escreve

**Files:** Create `log.ts`, `request-context.ts`, `log.test.mjs`; Modify todo `console.*` de `apps/gui/server/**/*.ts` e de `commands/serve.ts`, `auth/audit.ts`, `config.ts`, `app.ts`

**Interfaces — Produces:**

```ts
// request-context.ts
export interface RequestContext { id: string; /** Counts an error told to the client. */ onError(code: string): void }
export const requests: AsyncLocalStorage<RequestContext>;
// log.ts
export type LogFormat = 'text' | 'json';
export function setLogFormat(format: LogFormat): void;
export const log: Record<'info' | 'warn' | 'error', (msg: string, fields?: { error?: unknown; [k: string]: unknown }) => void>;
// config.ts
GuiConfig.log?: { format: LogFormat }   // ARCHLENS_LOG_FORMAT wins over the file
```

- [ ] **Step 1: testes** — em `text`, `info` vai para `console.log`, `warn` para `console.warn`, `error` para `console.error`, com o mesmo texto de hoje. Em `json`, tudo sai por `process.stdout`, uma linha por chamada, com `at`, `level`, `msg`; quebra de linha em `msg` ou `stack` não parte a linha; `error` vira `code` e `stack`; dentro de `requests.run({ id: 'abc' }, …)` sai `request: 'abc'`, inclusive depois de um `await`; valor circular não lança. Configuração: `log.format` inválido e variável inválida são `E_GUI_CONFIG`.

```js
test('um erro interno diz o código do pedido, e o log traz o mesmo', async () => {
  const r = await fetch(`${url}/api/bases/a/catalog`); // the registry throws a TypeError
  const id = r.headers.get('x-request-id');
  assert.match(id, /^[0-9a-f]{12}$/);
  assert.equal((await r.json()).error, `erro interno do servidor; informe o código ${id} a quem administra`);
  assert.equal(JSON.parse(out.find(l => l.includes('"error"'))).request, id);
});
```

  Mais: `X-Request-Id` recebido é ignorado; está em toda resposta de `/api` e `/auth`, nunca nos arquivos da tela. Em `json`, cada pedido de `/api` e `/auth` gera uma linha `event: 'request'` com `method`, `route`, `status`, `ms` e `user` (só o `id`) ao terminar, e também quando a pessoa sai no meio; em `text`, nenhuma. Registro: nome com `@` não é escrito, no arquivo e na saída; sem `audit.file`, em `text` a linha é a de hoje e em `json` tem também `level` e `msg`.

  Uma varredura: `grep` por `console.` em `apps/gui/server` (fora de testes) só acha `log.ts` e o erro fatal de `index.ts`.
- [ ] **Step 2:** `node --test server/log.test.mjs server/auth-audit.test.mjs`; Expected: FAIL.
- [ ] **Step 3:** implementar. `route` é `routeName` da tarefa 2; até lá, o texto da expressão.
- [ ] **Step 4:** os mesmos e a suíte do servidor; Expected: PASS. Testes que comparavam "erro interno do servidor" inteiro passam a aceitar o código.
- [ ] **Step 5:** commit `feat(gui): log em JSON e código do pedido no erro interno`.

### Task 2: métricas

**Files:** Create `metrics.ts`, `metrics.test.mjs`; Modify `app.ts`, `apps/gui/package.json` (`prom-client`, versão exata)

**Interfaces:**
- Consumes: `requests`, `BaseStatus`, `Audit`, `Provider`, `Usage`.
- Produces:

```ts
export interface Metrics {
  request(method: string, route: string, status: number, seconds: number): void;
  error(code: string): void;
  write(base: string, result: string): void;
  login(result: string): void;
  llm(provider: string, outcome: string, seconds: number, usage?: Usage): void;
  backup(base: string, at: Date): void;
  text(): Promise<string>;
}
export function createMetrics(o: { version: string; bases: () => BaseStatus[] }): Promise<Metrics>; // imports prom-client here
export function routeName(re: RegExp): string;            // /^\/api\/bases\/([^/]+)\/ask$/ → "/api/bases/:x/ask"
export function measured(provider: Provider, metrics: Metrics): Provider;
export function counted(audit: Audit | undefined, metrics: Metrics): Audit;  // counts before the audit drops what repeats
```

- [ ] **Step 1: testes** — os nomes e rótulos da tabela do spec, exatamente. Histograma com limites 0,05 · 0,1 · 0,25 · 0,5 · 1 · 2,5 · 5 · 10 · 30 · 60 · 120 · 300. Rota desconhecida é `outra`, arquivo da tela é `tela`, `/auth/login` é ele mesmo; método fora de GET, POST e HEAD é `OUTRO`:

```js
test('endereço inventado não cria rótulo', async () => {
  for (let i = 0; i < 50; i++) await fetch(`${url}/api/${i}/x`);
  const routes = new Set([...(await metrics.text()).matchAll(/route="([^"]+)"/g)].map(m => m[1]));
  assert.deepEqual([...routes], ['outra']);
});
```

  Resposta em linhas conta a duração até o fim. Erro com código conta `E_*`; inesperado, `interno`; `HttpError` sem código não conta. Cada chamada ao modelo conta uma vez, com `outcome` `ok` ou o código, e os tokens, também no erro que diz o que gastou. Gravação conta com e sem login. Depois de uma conversa, um login e uma gravação com textos reconhecíveis, nenhum deles nem nome, email ou id da pessoa aparece em `text()`. Dois servidores no mesmo processo não se misturam.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar, com um `Registry` por servidor. `startServer` só cria métricas com `config.internal`; sem ele, `prom-client` nem é carregado (o teste confere num processo novo).
- [ ] **Step 4:** rodar e `npx tsc --noEmit`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): métricas do servidor`.

### Task 3: a porta interna, e o servidor que fica de pé

**Files:** Create `internal.ts`, `internal.test.mjs`; Modify `app.ts`, `config.ts`, `commands/serve.ts`; Test: `tests/cli.test.mjs`

**Interfaces — Produces:**

```ts
// config.ts — GuiConfig.internal?: { port: number; host: string }
//   ARCHLENS_INTERNAL_PORT and ARCHLENS_INTERNAL_HOST win over the file; host defaults to 127.0.0.1
// internal.ts
export interface Internal { port: number; /** The first load ended. */ loaded(): void; /** From here on, /readyz is 503. */ stopping(): void; close(): Promise<void> }
export function startInternal(o: { port: number; host: string; bases: () => BaseStatus[]; metrics: Metrics }): Promise<Internal>;
// app.ts — GuiServer
internal: Internal | null;
/** Not ready from the first moment; the internal port closes last, after `after` too. */
close(after?: Promise<unknown>): Promise<void>;
```

- [ ] **Step 1: testes** — `/healthz` 200 com a base ainda carregando; `/readyz` 503 carregando, 200 com uma de duas aberta, 503 sem nenhuma e depois de `stopping()`; o corpo é `{ ready, bases: [{ id, ok | loading | error }] }`, e `error` só tem o código (`E_STORE_JSON`), nunca o caminho. `/metrics` com o tipo de conteúdo da biblioteca. `Host` qualquer é aceito; outro caminho 404; outro método 405. A porta pública responde 404 a `/healthz`. Porta ocupada: o servidor não sobe, a mensagem diz "porta interna" e a pública é solta. Num encerramento com gravação em curso, `/healthz` ainda responde e `/readyz` dá 503.

  Na CLI: com a porta interna e **só uma base corrompida**, `serve` fica de pé e avisa; consertada a base, `/readyz` vira 200 sem reiniciar; sem a porta interna, encerra como hoje.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. Em `serve.ts`, `srv.close(registry.close())`, e `if (bad && !config.internal) fail(…)`.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): porta interna com saúde, prontidão e métricas`.

### Task 4: respostas longas não parecem mortas

**Files:** Create `ndjson.ts`, `ndjson.test.mjs`; Modify `app.ts` (`ask`, `ServerOptions.keepAliveMs`), `plan/routes.ts` (as três respostas em linhas), `bench/servidor.mjs:106` (pula linha vazia)

**Interfaces — Produces:**

```ts
/** Sends the headers; `write` is silent once the browser left. An empty line goes after `idleMs` without a line. */
export function openLines(res: ServerResponse, idleMs?: number): { write(ev: object): void; end(): void };
```

- [ ] **Step 1: testes** — relógio falso: 15 s parado manda `\n`; escrever recomeça a conta; `end()` e o `close` da resposta param o temporizador (`process.getActiveResourcesInfo()` sem `Timeout` a mais). Com `keepAliveMs: 50` e um modelo de 300 ms, `ask`, a mensagem do planejamento, o `apply` e a reconstrução dos diagramas trazem linha vazia, e as linhas não vazias são as mesmas de antes. Na tela (`api.test.ts`), linha vazia no meio e no começo não gera evento.
- [ ] **Step 2:** rodar; Expected: FAIL nos do servidor; o da tela já passa (o leitor ignora linha vazia).
- [ ] **Step 3:** implementar e trocar os escritores de hoje por ele.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): sinal a cada 15 s nas respostas em linhas`.

### Task 5: base nova num volume vazio

**Files:** Modify `config.ts` (`BaseEntry.create?: 'json' | 'markdown'`), `bases.ts`, `scripts/lib/index.ts` (`initBase`), `tests/core-boundary.test.mjs`; Test: `bases.test.mjs`, `config.test.mjs`

- [ ] **Step 1: testes** — pasta que não existe, e pasta vazia: criada com o conector pedido e o `name` da configuração (sem ele, o `id`), abre, e aplicar um elemento funciona. Pasta com qualquer arquivo: intocada, com o erro de hoje. Pasta sem permissão: a base fica com erro e **as outras abrem**. Base que já existe: nenhum arquivo muda (compara tempos). Sem `create`: como hoje. Outro valor, `gbrain` incluído: `E_GUI_CONFIG`.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar no começo de `createBaseRegistry`, antes da primeira leitura.
- [ ] **Step 4:** rodar e `node --test tests/core-boundary.test.mjs`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): cria a base que falta, quando a configuração pede`.

### Task 6: `backup` e `restore`

**Files:** Create `scripts/lib/backup.ts`, `commands/backup.ts`, `commands/restore.ts`, `tests/backup.test.mjs`; Modify `commands/index.ts`, `help.ts`, `args.ts` (`keep`, `replace`; `replace` em `FLAGS`), `tests/cli-commands.test.mjs`, `docs/cli.md` (`npm run cli-doc`), `scripts/lib/index.ts` (`backupsIn`)

**Interfaces — Produces:**

```ts
export const BACKUP_FILE = 'archlens-backup.json';
export interface BackupInfo { archlens: string; id: string; /** The content version of the base. */ version: string; at: string }
/** <out>/<id>-20270101T120000Z/ with BACKUP_FILE and architecture/. */
export function backupBase(base: string, out: string, o?: { id?: string; keep?: number; now?: () => Date }): Promise<{ path: string; info: BackupInfo; removed: string[] }>;
export function restoreBase(copy: string, dest: string, o?: { replace?: boolean; now?: () => Date }): Promise<{ path: string; version: string; previous: string | null }>;
/** The whole copies in `out`, newest first. */
export function backupsIn(out: string): { path: string; info: BackupInfo }[];
```

Sem `id`: o nome da pasta que contém `architecture/`, ou o da própria pasta. Caractere fora de `[A-Za-z0-9._-]` vira `_` no nome da pasta; quem identifica é `info.id`. Erros: `E_BACKUP_BUSY`, `E_BACKUP_REMOTE` (gbrain), `E_BACKUP_LINK`, `E_BACKUP_INVALID`, `E_RESTORE_NOT_EMPTY`, `E_RESTORE_MOUNT`.

- [ ] **Step 1: testes de copiar** — cópia igual byte a byte, sem temporários e sem `.archlens/`; `info.version` igual à versão da base, nos conectores json e markdown; duas no mesmo segundo ganham nomes diferentes; `out` dentro da base é recusado. Com a base mudando:

```js
test('copiar durante gravações seguidas dá uma cópia que abre e é de uma versão que existiu', async () => {
  const seen = new Set([await versionOf(base)]);
  const writer = applyInALoop(base, { onVersion: v => seen.add(v), until: () => done });
  const { path, info } = await backupBase(base, out);
  done = true; await writer;
  assert.ok(seen.has(info.version));
  assert.equal(await versionOf(join(path, 'architecture')), info.version);
});
```

  Mudança em toda tentativa (gancho de teste): cinco e `E_BACKUP_BUSY`, nada com nome final. Temporário de agora faz esperar; de mais de 60 s não. Processo morto no meio (filho com `SIGKILL`): `backupsIn` não o lista, e a próxima cópia remove a sobra. Disco cheio simulado: erro claro e as antigas ficam. `keep: 2` apaga a mais antiga só depois da nova, só do mesmo `id`, e nunca uma pasta sem `BACKUP_FILE`. Link na base: `E_BACKUP_LINK` com o nome.
- [ ] **Step 2: testes de restaurar** — para pasta que não existe e para vazia; com conteúdo, `E_RESTORE_NOT_EMPTY` e nada muda; com `--replace`, a anterior fica em `<pasta>.antes-<data>` e abre. Cópia adulterada: `E_BACKUP_INVALID`, antes de tocar no destino. Destino que é ponto de montagem (`rename` com `EBUSY` ou `EXDEV`): `E_RESTORE_MOUNT`, dizendo para usar uma subpasta. Falha na segunda troca: a anterior volta. **Com o servidor no ar:** ele passa a mostrar a base restaurada sem reiniciar, e um `apply` preparado antes dela é recusado como base mudada.
- [ ] **Step 3: testes da CLI** — `backup <base> --out D [--id I] [--keep N] [--json]`, `backup --config F --out D [--keep N]` (uma falha não impede as outras, e o código de saída é 1; gbrain é pulado com aviso; funciona sem os segredos do login no ambiente), `restore <cópia> <pasta> [--replace]`; faltou argumento: a linha de uso.
- [ ] **Step 4:** `node --test tests/backup.test.mjs tests/cli-commands.test.mjs`; Expected: FAIL.
- [ ] **Step 5:** implementar. Copia para `<out>/.parcial-<pid>-<aleatório>`, compara a assinatura (caminho, `mtimeNs`, `ctimeNs`, tamanho) de antes e de depois, espera 200 ms × tentativa se mudou, abre a cópia e só então troca o nome. Restaura para `<pasta>.restaurando-<pid>`, confere a versão, troca os nomes e confere de novo. `--config` usa `loadConfig({ file, noAuth: true })`.
- [ ] **Step 6:** rodar, `npm run cli-doc` e `npm run check-docs`; Expected: PASS.
- [ ] **Step 7:** commit `feat(cli): backup e restore de uma base em uso`.

### Task 7: cópia agendada

**Files:** Create `backup-schedule.ts`, `backup-schedule.test.mjs`; Modify `config.ts`, `app.ts`, `startup.ts`

**Interfaces — Produces:**

```ts
// config.ts — GuiConfig.backup?: { dir: string; everyHours: number; keep: number }   // 1 to 168, 1 to 1000; defaults 24 and 14
export function scheduleBackups(o: { bases: () => { id: string; path: string }[]; backup: BackupConfig; ready: Promise<void>;
  copied?: (base: string, at: Date) => void; run?: (args: string[], signal: AbortSignal) => Promise<void> }): { close(): Promise<void> };
```

- [ ] **Step 1: testes** (relógio falso e `run` falso) — sem cópia, a primeira sai logo depois de `ready`; com uma de 1 h atrás e intervalo de 24, espera 23; `copied` é chamado ao subir com a data da última e a cada nova. Bases uma de cada vez. Falha: uma linha de erro com o `id`, nova tentativa em 15 min, sem `copied`, e as outras bases seguem. Base com erro ou gbrain é pulada; gbrain avisa uma vez. `close()` encerra a cópia em curso e espera. `dir` dentro de uma base é `E_GUI_CONFIG`. Um teste com a CLI de verdade: a pasta aparece e a métrica `archlens_backup_last_success_timestamp_seconds` tem a data.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar; `run` chama `process.execPath` com `scripts/archlens.mjs backup … --json`. Uma volta por minuto, com `unref`.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): cópia agendada das bases`.

### Task 8: a imagem

**Files:** Create `Dockerfile`, `.dockerignore`, `deploy/image/entrypoint.sh`, `scripts/licenses.mjs`, `deploy/tests/image.test.mjs`; Modify `plan/routes.ts:103` (`NO_CHROMIUM`), `ci.yml`, `tests/workflows.test.mjs`

- [ ] **Step 1: testes** em `deploy/tests/image.test.mjs`, com `ARCHLENS_IMAGE` (sem ela, pulam), contêiner com `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges` e volumes nomeados:
  1. `id` é 10001; escrever em `/app` falha; não há Chromium, npm de desenvolvimento, `tests/` nem `.git`; `LICENSES.txt` cita `openid-client` e `react`.
  2. Com base criada por `create`: `/readyz` 200 pela interna, a verificação embutida fica `healthy`, uma visão desenha, e editar e aplicar pela API grava.
  3. Toda linha da saída é JSON, e nenhuma tem a chave do modelo nem a da sessão dadas no ambiente.
  4. **`docker stop` durante um `apply`** de 300 elementos: a base do volume abre, com a versão de antes ou a de depois, e o contêiner sai com código 0 antes do prazo.
  5. `backup`, `restore` e `validate` pelo mesmo ponto de entrada.
  6. Só com a base corrompida fica de pé, `unhealthy` não aparece, e volta depois de `docker exec … restore --replace`.
  7. Clone de um servidor git local com certificado de autoridade própria, só com `NODE_EXTRA_CA_CERTS`; e a lista junta tem as autoridades do sistema.
- [ ] **Step 2:** rodar sem imagem pronta; Expected: FAIL. (Aqui o Docker funciona depois de `dockerd &`; pare-o ao terminar.)
- [ ] **Step 3:** implementar. Estágio de construção com `--platform=$BUILDPLATFORM`, `npm --prefix apps/gui ci`, `build` e depois `npm --prefix apps/gui ci --omit=dev`; a raiz não tem dependência de produção. Estágio final: `git`, `openssh-client`, `tini`, `ca-certificates`, `HOME=/tmp`, `ARCHLENS_LOG_FORMAT=json`, `ARCHLENS_INTERNAL_PORT=9464`, `ARCHLENS_INTERNAL_HOST=0.0.0.0`; `/data` e `/backups` do 10001; `ENTRYPOINT ["tini","--","/app/deploy/image/entrypoint.sh"]`, `CMD ["serve","--config","/config/archlens-gui.json","--host","0.0.0.0"]`. A verificação embutida consulta `/healthz`. Rótulos OCI com versão, código-fonte e licença. `NO_CHROMIUM` passa a dizer "sem Chromium no servidor: os diagramas foram salvos sem a conferência visual".
- [ ] **Step 4:** `docker build -t archlens:teste .` e `ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/image.test.mjs`; Expected: PASS. Anotar o tamanho da imagem no PR.
- [ ] **Step 5:** job `imagem` ("Imagem do servidor") no `ci.yml`, em todo PR, com cache de camadas e o log do contêiner na falha; teste em `workflows.test.mjs` de que ele passa `ARCHLENS_IMAGE`, para os testes não se pularem em silêncio.
- [ ] **Step 6:** commit `feat: imagem do servidor, testada no CI`.

### Task 9: a imagem no registro

**Files:** Modify `.github/workflows/tag.yml`, `tests/workflows.test.mjs`, `CONTRIBUTING.md`

- [ ] **Step 1: testes** — o job `tag` diz em `outputs.versao` a versão que lançou, vazia se não lançou; o job `imagem` depende dele, não roda com ela vazia, tem `packages: write` só nele, constrói amd64 e arm64, marca a versão exata e só marca `latest` sem `-`; a marca vem do shell do passo, testada com `runStep` e comandos falsos para `1.0.0` e `1.0.0-alpha.1`.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar, com um início da arm64 por emulação (`/healthz` 200) **antes** de enviar. Repetir só o job que falhou refaz o envio, porque a saída de `tag` fica guardada.
- [ ] **Step 4:** `node --test tests/workflows.test.mjs`; Expected: PASS.
- [ ] **Step 5:** `CONTRIBUTING.md`: na primeira vez, quem administra a organização torna o pacote público no GitHub; é um passo manual, uma vez só. Commit `ci: envia a imagem ao registro no lançamento`.

### Task 10: documentação e conferência final

- [ ] **Step 1:** `docs/GUI.md` (porta interna, log, `create`, cópia), `docs/login.md` (o nome com `@`; a saída em JSON), `docs/modelo-de-ameacas.md` (porta interna, imagem, cópias com o mesmo cuidado que a base), `CHANGELOG.md`, roadmap.
- [ ] **Step 2:** os critérios 2, 3, 6, 8 e 9 do spec, um a um, com o teste que prova cada um. O 4 fica provado no contêiner; em Kubernetes, na entrega 3.
- [ ] **Step 3:** tempo de `archlens --help` e de abrir o `serve` local, antes e depois, três medidas cada; Expected: sem piora além do ruído.
- [ ] **Step 4:** `npm run ci`, `npm run gui:test`, e2e e os testes da imagem; Expected: PASS. Commit `docs: operação do servidor`.
- [ ] **Step 5:** descrição do PR: "archlens-ask: sem impacto"; impacto na GUI: servidor e texto do erro interno.
