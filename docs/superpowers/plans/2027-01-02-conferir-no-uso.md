# Conferir só no uso (P12, entrega 1): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O servidor deixa de conferir as bases por relógio: confere quando alguém usa, solta da memória a base parada e, numa queda, continua mostrando a última leitura.

**Architecture:** O registro de bases (`apps/gui/server/bases.ts`) vira o único ponto de entrada do uso: confere, espera até 1 s e entrega a cópia. A cópia da thread principal passa a ser a leitura inteira, com a documentação, e é ela que semeia o processo da base quando ele abre. Uma falha é classificada uma vez só, entre "sem contato" e "resposta que não serve".

**Tech Stack:** TypeScript rodado pelo Node, `worker_threads`, `node:test`; React e Vitest na tela; Playwright no e2e. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2027-01-02-postgresql-design.md` (seção "Entrega 1")

**O que muda para quem usa:** a tela fica igual enquanto há contato. Sem contato, aparece uma faixa, ver e editar continuam, e Aplicar espera.

## Global Constraints

- Branch a partir de `origin/next`; um PR para a `next`. Nada de PostgreSQL aqui.
- Intervalos: **2 s** (json, markdown, formato antigo) e **30 s** (gbrain). Espera máxima de **1 s** por conferência e releitura. O gbrain não espera.
- Sai da memória após **30 min** sem uso. Sem contato, não sai.
- Nova tentativa após falha: **5 s**, dobrando até **5 min**; volta a 5 s no uso. É o único relógio que resta.
- Não são uso: listar bases, `/healthz`, `/readyz`, `/metrics`, cópia agendada.
- Formatos, skills e `references/` não mudam. A CLI só muda no que `serve` faz ao subir.
- Log e métrica levam só base e código; nunca a mensagem do erro, pessoa ou conteúdo.
- Nenhum teste é apagado para passar. Os que provam o relógio antigo são reescritos para provar o uso (lista na Tarefa 3).
- `App.tsx` ≤ 350 linhas (hoje 344); os outros arquivos de `web/src` ≤ 500.

## Decisões deste plano

1. **O processo da base continua fechando após 10 min parado,** e a base sai da memória aos 30. Reabrir fica barato: ele recebe a cópia em vez de ler a base. Há um caminho só, com ou sem queda.
2. **A documentação passa a sair da cópia,** sem ir ao conector a cada clique. Uma edição feita por fora aparece na 1ª ação após o intervalo, como o resto da base. O trabalho `doc` deixa de existir.
3. **Uma base local é contatada antes de ser percorrida,** por um `stat` assíncrono com prazo de 2 s. Percorrer é síncrono: num volume de rede travado, seguraria o servidor inteiro.
4. **O estado chega à tela num cabeçalho de cada resposta da base** (`x-archlens-stale`, com a hora em ISO). Assim ela descobre a queda no primeiro clique, sem perguntar antes.
5. **Quem escreve a hora é a tela.** O servidor pode estar em outro fuso; ele manda o instante, nunca "14:32" pronto.
6. **Com a base sem contato, gravar confere uma vez antes de recusar,** para não negar por um estado velho.

## Review Focus

1. **O contato cai no meio de um Aplicar:** antes do envio, nada foi gravado e a mensagem diz isso. Se foi o envio que falhou, vale a mensagem de hoje, sem afirmar "sem contato". (Tarefa 4)
2. **O contato volta e outra pessoa mudou a base:** a faixa some, o rascunho fica, e Aplicar mostra o plano novo em vez de gravar por cima. (Tarefas 4 e 7)
3. **A aba ficou aberta e a base saiu da memória:** o próximo clique funciona, com o mesmo rascunho. (Tarefa 5)
4. **O volume foi desmontado e sobrou a pasta vazia:** é resposta que não serve. A base sai do ar; não vira "sem contato" com cópia antiga. (Tarefa 4)
5. **Dez pessoas clicam com a conferência travada:** uma conferência só, no máximo 1 s a mais para cada uma, e as outras bases respondem na hora. (Tarefas 3 e 4)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/store/contact.ts` (novo) | `isUnreachable`, `probeStore` |
| `scripts/lib/store/{gbrain-git,folder}.ts` | Marcam o erro de contato; guardam a causa |
| `apps/gui/server/base-jobs.ts`, `base-host.ts` | A cópia que semeia e que fica; `rest()` |
| `apps/gui/server/freshness.ts` (novo) | Quando conferir, quanto esperar, quando tentar de novo. Sem conhecer base nem disco |
| `apps/gui/server/reach.ts` (novo) | Contato com a pasta e assinatura dos arquivos (sai de `bases.ts`) |
| `apps/gui/server/bases.ts` | Liga os três; estados da base |
| `apps/gui/server/{app,internal,metrics}.ts`, `scripts/lib/cli/commands/serve.ts` | O que cada um diz de uma base sem contato |
| `apps/gui/server/{view-pool,view-worker}.ts`, `plan/opened.ts` | Soltam a base que saiu da memória |
| `apps/gui/web/src/{api,useBases}.ts`, `LostNotice.tsx` (novo), `right/ChangesPanel.tsx`, `draft/{apply,session}.ts` | Faixa, Aplicar e mensagens |
| `apps/gui/e2e/lost.test.mjs` (novo) | A queda, do clique à volta |

Rodar um arquivo de teste do servidor: `cd apps/gui && node --test server/<arquivo>`. Da tela: `npm --prefix apps/gui run test:web -- <arquivo>`.

---

### Task 1: distinguir falta de contato, e perguntar ao remoto sem ler

**Files:** Create `scripts/lib/store/contact.ts`, `tests/store-contact.test.mjs`; Modify `scripts/lib/store/gbrain-git.ts`, `scripts/lib/store/folder.ts`, `scripts/lib/index.ts`, `tests/core-boundary.test.mjs`

**Interfaces — Produces:**

```ts
/** Whether `e` says the store could not be reached, and not that its answer does not serve. Looks at `unreachable`, then at the errno of `e` and of its `cause`s. */
export function isUnreachable(e: unknown): boolean;
export const unreachableError: (message: string, cause?: unknown) => StoreError & { unreachable: true }; // code E_STORE_UNREACHABLE
/** What changes when the remote of the base does, without reading it, off this thread; undefined: this connector only knows by reading. */
export function probeStore(path: string, opts?: { timeoutMs?: number }): Promise<string | undefined>;
```

- Errno de falta de contato: `EIO ESTALE ETIMEDOUT EBUSY ENOTCONN ECONNREFUSED ECONNRESET EHOSTDOWN EHOSTUNREACH ENETDOWN ENETUNREACH ENODEV ENXIO`. `ENOENT`, `ENOTDIR` e `EACCES` não são.
- `probeStore`: para gbrain git, `git ls-remote --heads <remote> refs/heads/<branch>` por `execFile` assíncrono, com o ambiente de `gitEnvFor` e prazo de **15 s**. O valor junta o `store` do manifesto e o commit (`null` sem o ramo), para notar também a troca de ramo. Nos outros conectores, `undefined`.

- [ ] **Step 1: testes que falham**

```js
test('erro de contato e resposta que não serve', () => {
  for (const code of ['EIO', 'ESTALE', 'ETIMEDOUT', 'EHOSTUNREACH']) assert.equal(isUnreachable(Object.assign(new Error('x'), { code })), true, code);
  for (const code of ['ENOENT', 'EACCES', 'E_STORE_JSON']) assert.equal(isUnreachable(Object.assign(new Error('x'), { code })), false, code);
  assert.equal(isUnreachable(storeError('E_STORE_JSON', 'x', { cause: Object.assign(new Error('x'), { code: 'EIO' }) })), true);
});
test('git: remoto fora é falta de contato; clone que não existe, não', async () => {
  // remoto bare, clone e base: como em tests/gbrain-git.test.mjs
  renameSync(remote, `${remote}.fora`);
  await assert.rejects(openStore(resolveBase(dir)).read(), e => isUnreachable(e) && e.code === 'E_STORE_GIT');
  await assert.rejects(probeStore(dir), isUnreachable);
  renameSync(`${remote}.fora`, remote);
  renameSync(clone, `${clone}.fora`);
  await assert.rejects(openStore(resolveBase(dir)).read(), e => !isUnreachable(e));
});
test('probeStore muda com o remoto e com o ramo do manifesto, e não lê a base', async () => {
  const a = await probeStore(dir);
  assert.equal(await probeStore(dir), a);
  await pushSomething();
  const b = await probeStore(dir);
  assert.notEqual(b, a);
  setBranch(dir, 'outra');
  assert.notEqual(await probeStore(dir), b);
  assert.equal(existsSync(join(dir, '.archlens/tip')), false);
  assert.equal(await probeStore(jsonDir), undefined);
});
```

- [ ] **Step 2:** `node --test tests/store-contact.test.mjs` — Expected: FAIL, `contact.ts` não existe.
- [ ] **Step 3: implementar.** Em `gbrain-git.ts`, só o erro `unreachable(...)` de `firstTip` e `fetchTip` ganha `unreachable: true`. O do `push` fica como está: não se sabe se chegou. Em `folder.ts`, `readJson` passa `cause` quando quem falhou foi a leitura, sem mudar a mensagem.
- [ ] **Step 4:** exportar os três em `scripts/lib/index.ts` e na lista de `tests/core-boundary.test.mjs`. Ela também recusa nome que a GUI não usa: acrescente cada um na tarefa que passa a usá-lo (`isUnreachable` na 2; os outros na 3).
- [ ] **Step 5:** `node --test tests/store*.test.mjs tests/gbrain-git.test.mjs tests/core-boundary.test.mjs && npm run typecheck` — Expected: PASS.
- [ ] **Step 6:** Commit: `feat(store): falta de contato distinta de resposta que não serve`

---

### Task 2: a cópia inteira, que fica e que semeia o processo da base

**Files:** Modify `apps/gui/server/base-jobs.ts`, `base-host.ts`, `bases.ts`, `test-worker.ts`, `test-control.ts`, `scripts/lib/index.ts`, `tests/core-boundary.test.mjs`; Test `base-host.test.mjs`, `bases.test.mjs`

**Interfaces:**
- Consumes: `isUnreachable`.
- Produces:

```ts
// base-jobs.ts
export interface StoreView { /* as today, and */ versioning: Versioning }
/** The base as last read, whole: what the thread that answers keeps, and what a worker that opens starts from. */
export interface BaseCopy { store: StoreView; settings?: string; snapshot: StoredSnapshot | null }
export type BaseUpdate = (BaseCopy & { error?: undefined }) | { store?: StoreView; error: PlainError };
export interface PlainError { /* as today, and */ unreachable?: true }
export interface WorkerData { id: string; path: string; copy?: BaseCopy }   // `known` goes away
// base-host.ts: BaseHostOptions.copy(): BaseCopy | undefined, in place of `known`
// bases.ts: BaseContext.readDoc answers from the copy; the job `doc` goes away
// test-control.ts: Orders.errno?: string — the code of the error of `failIn` (EACCES by default)
```

- [ ] **Step 1: testes que falham**

```js
// base-host.test.mjs (registro de bases com TEST_WORKER, como os vizinhos)
test('um worker aberto de novo parte da cópia: calcula sem ler a base', async t => {
  // lê a base, encerra o worker por idleMs: 30, zera a contagem
  await host.run('docs', null);
  assert.deepEqual(calls(top), []);
});
test('sem contato, o worker guarda o que leu; com resposta que não serve, recomeça', async t => {
  control(top, { failIn: 'readIfChanged', errno: 'EIO' });
  await assert.rejects(host.run('refresh', null));
  assert.equal(updates.at(-1).error.unreachable, true);
  assert.deepEqual(Object.keys(await host.run('docs', null)), ['vendas']);
  control(top, { failIn: 'readIfChanged', errno: 'EACCES' });
  await assert.rejects(host.run('refresh', null));
  control(top, {});
  await host.run('docs', null);
  assert.equal(calls(top).at(-1), 'read');
});
test('o plano feito por um worker semeado é o mesmo de um que leu a base', async t => {
  // em json e em markdown: mesma edição, antes e depois de o worker ser semeado
  assert.equal(seeded.opsHash, read.opsHash);
  assert.deepEqual(seeded.draft.plan.objects, read.draft.plan.objects); // as versões que Aplicar confere
});
// bases.test.mjs
test('a documentação sai da cópia, sem ir ao conector', async () => {
  const ctx = await reg.context('b');
  const before = calls(top).length;
  assert.match(await ctx.readDoc('vendas'), /texto/);
  assert.equal(calls(top).length, before);
});
```

- [ ] **Step 2:** `node --test server/base-host.test.mjs server/bases.test.mjs` — Expected: FAIL nos quatro novos.
- [ ] **Step 3: implementar.** `serveBase` começa com `settings`, `snapshot` e `store` da cópia, sem abrir o conector: o que o plano pede dele (`StoreInfo`) sai de `copy.store`. As versões seguem o `versioning` do conector: `objectVersionsOf` para `object` (markdown, gbrain git), `baseVersions` para `base` (json), que passa a ser exportada do núcleo. `connect()` só descarta o que tem se o `store` do manifesto for outro. Num erro de contato, `readBase` mantém tudo e manda só o erro. `plainError` preenche `unreachable` por `isUnreachable`, ainda no worker, porque a causa não atravessa a thread. No host, um worker semeado já nasce `loaded` e não ocupa vaga de carga.
- [ ] **Step 4:** o teste "ler a documentação não espera a carga de outra base" passa a provar a mesma coisa pela cópia. Os que usam `known` passam a usar `copy`.
- [ ] **Step 5:** `node --test server/*.test.mjs` e `npm run typecheck` — Expected: PASS.
- [ ] **Step 6:** Commit: `feat(gui): a cópia da base traz a documentação e semeia o worker`

---

### Task 3: conferir no uso, sem relógio

**Files:** Create `apps/gui/server/freshness.ts`, `freshness.test.mjs`, `reach.ts`; Modify `bases.ts` e os testes que passam `pollMs`/`remotePollMs`

**Interfaces — Produces:**

```ts
// reach.ts
/** Rejects with unreachableError when the folder does not answer in `timeoutMs`, or answers with an errno of contact. A stat still pending is waited for, never asked again. */
export function createReach(timeoutMs?: number): (path: string) => Promise<void>; // 2000
export function signatureOf(path: string): Promise<string | null>; // moved from bases.ts as it is
// freshness.ts — one per base
export interface FreshnessOptions { check(): Promise<void>; intervalMs(): number; waits(): boolean; failing(): boolean; waitMs: number; retryMs: number; retryMaxMs: number }
export interface Freshness {
  /** Somebody uses the base: checks if it is time to, and waits for it up to `waitMs`; `whole`: until it ends. Never rejects. */
  use(opts?: { whole?: boolean }): Promise<void>;
  /** Checks now, sharing the one under way; resolves when it ends. */
  check(): Promise<void>;
  close(): void;
}
export function createFreshness(o: FreshnessOptions): Freshness;
// bases.ts
export interface RegistryOptions { checkMs?: number; remoteCheckMs?: number; waitMs?: number; retryMs?: number; retryMaxMs?: number; idleMs?: number; worker?: URL; slots?: WorkerSlots; reach?: (path: string) => Promise<void> }
// defaults: 2000, 30000, 1000, 5000, 300000
```

`check()` da base: gbrain git, `probeStore`; MCP, vai direto ao `refresh`; os outros, `reach` e `signatureOf`. Só um valor diferente do último leva ao `refresh`, na fila. `context()`, `run()` e `write()` chamam `use()`; `list()`, `get()` e o novo `storeOf(id): StoreView | undefined` (para `planOf` em `app.ts`), não.

- [ ] **Step 1: testes de `freshness.ts` que falham** (relógio falso: `t.mock.timers` com `Date` e `setTimeout`)

```js
test('confere na 1ª vez, não confere dentro do intervalo, e volta a conferir depois dele');      // 1, 1, 2 chamadas de check
test('dez usos juntos dividem uma conferência');                                                  // 1 chamada
test('conferência travada: o uso segue em 1 s, e o seguinte não começa outra');                   // resolve em 1000 ms; 1 chamada
test('sem espera (gbrain), o uso responde na hora e a conferência segue');                        // resolve antes do check
test('whole espera até o fim');
test('com falha, tenta em 5, 10, 20 s… até 300 s, e o uso volta a 5; sem falha, não há relógio'); // instantes das chamadas
test('close: nada mais é conferido');
```

- [ ] **Step 2: testes do registro que falham** (`bases.test.mjs`)

```js
test('sem uso, nada é lido nem percorrido', async () => {
  const reg = registryOf(dir, { checkMs: 20, retryMs: 20 });
  await reg.ready;
  const seen = await watching(dir, () => new Promise(ok => setTimeout(ok, 300)));
  assert.deepEqual(seen, { reads: 0, mainReads: [] });
});
test('mudança feita por fora aparece na 1ª ação depois do intervalo', async () => {
  edit(join(dir, SALES), 'Vendas', 'Compra');
  assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Compra'); // checkMs: 0
});
test('releitura que passa da espera: responde com a cópia e termina em segundo plano');  // delayMs: 1500 em readIfChanged, waitMs: 100: 'Vendas' em menos de 1 s; depois 'Compra'
test('conferir não espera a gravação em curso; só a releitura entra na fila');
test('gbrain git: sem commit novo, a base não é lida; com um, a 2ª ação mostra');          // remoteCheckMs: 0, contagem de `read`
test('uma base com a pasta travada não segura outra', async () => {                        // Review Focus 5
  const reg = createBaseRegistry(two, { waitMs: 200, checkMs: 0, reach: p => (p === dir ? new Promise(() => {}) : Promise.resolve()) });
  // dez context('b') em menos de 400 ms; context('outra') em menos de 200 ms
});
```

- [ ] **Step 3:** `node --test server/freshness.test.mjs server/bases.test.mjs` — Expected: FAIL nos novos.
- [ ] **Step 4: implementar,** com a primeira carga igual à de hoje (todas ao subir). `reload` e `refresh` continuam conferindo na hora.
- [ ] **Step 5: trocar as opções nos testes.** `pollMs: N` → `checkMs: N` e `remotePollMs: N` → `remoteCheckMs: N`, também em `apps/gui/eval/`, `tests/backup.test.mjs` e `tests/entry.test.mjs`. Reescrever os que provavam o relógio:

| Teste | Passa a provar |
|---|---|
| `bases.test.mjs` "o ciclo periódico recarrega…" | vira "mudança feita por fora aparece na 1ª ação depois do intervalo" |
| `bases.test.mjs` "arquivo que se quebra entre duas conferências" | o uso tira a base do ar; consertado o arquivo, ela volta pela nova tentativa, sem uso |
| `bases-down.test.mjs`, `internal.test.mjs` "consertada fica pronta sem ninguém a pedir" | o mesmo de hoje, com `retryMs: 50` |
| `tests/backup.test.mjs` "com o servidor no ar" | a base restaurada aparece no próximo `context` |

- [ ] **Step 6:** `node --test server/*.test.mjs`, `node --test tests/backup.test.mjs tests/entry.test.mjs`, `grep -rn "pollMs" apps/gui/server apps/gui/eval tests` — Expected: PASS; o `grep`, nada.
- [ ] **Step 7:** Commit: `feat(gui): a base é conferida no uso, e não por relógio`

---

### Task 4: sem contato, a última leitura continua

**Files:** Modify `bases.ts`, `plan/routes.ts`; Test `bases-down.test.mjs`, `plan-apply.test.mjs`

**Interfaces — Produces:**

```ts
export type BaseStatus = { id: string; name: string } & (
  | { ok: true; lost?: string; loading?: undefined; error?: undefined }   // `lost`: since when (ISO); answering from the copy
  | { ok: false; loading: true; lost?: undefined; error?: undefined }
  | { ok: false; lost?: string; loading?: undefined; error?: string });   // with `lost`: no contact and no copy
/** 503 E_GUI_UNREACHABLE, `extra: { since }`. */
export const LOST = 'Sem contato com a base; ela abre sozinha quando o contato voltar';
export const LOST_WRITE = 'Sem contato com a base; nada foi gravado';
```

- [ ] **Step 1: testes que falham**

```js
test('sem contato, a base continua com a última leitura; a hora é a da primeira falha', async t => {
  // gbrain git (o ajudante dos testes de git do arquivo bases.test.mjs), remoteCheckMs: 0
  renameSync(remote, `${remote}.fora`);
  await reg.refresh();
  const [b] = reg.list();
  assert.equal(b.ok, true);
  assert.match(b.lost, /^\d{4}-\d\d-\d\dT/);
  await reg.refresh();
  assert.equal(reg.list()[0].lost, b.lost);
  const ctx = await reg.context('g');
  assert.ok(await ctx.readDoc('vendas'));
  assert.ok((await reg.run('g', 'open', {})).out.draft);
});
test('o worker fechou durante a queda: ver, documentação e rascunho continuam');            // idleMs: 30, espera o worker sair, repete as três
test('gravar sem contato é recusado, e volta a gravar sem reiniciar', async () => {
  await assert.rejects(reg.write('g', 'writeNotes', { notes: { notes: 'x' } }), e => e.code === 'E_GUI_UNREACHABLE' && e.status === 503 && !!e.extra.since);
  renameSync(`${remote}.fora`, remote);
  await reg.write('g', 'writeNotes', { notes: { notes: 'x' } });
  assert.equal(reg.list()[0].lost, undefined);
});
test('o contato cai no meio de aplicar: nada foi gravado, e o erro diz isso');               // errno: 'EIO' em failIn: 'read'; 503 E_GUI_UNREACHABLE, model.json igual
test('o envio que falha mantém a mensagem de hoje, sem dizer "sem contato"');                // hook pre-receive do remoto que recusa: E_STORE_GIT, `lost` ausente
test('volta com a base mudada por outra pessoa: aplicar mostra o plano novo (409)');         // Review Focus 2
test('pasta vazia no lugar da base: sai do ar com o erro, mesmo tendo cópia');               // Review Focus 4: ok false, lost ausente
test('sem contato desde a subida: sem cópia, a mensagem é LOST, e ela abre sozinha');        // retryMs: 50
test('o log diz uma vez que perdeu e uma que voltou, com a base e o código, sem a mensagem');
```

- [ ] **Step 2:** `node --test server/bases-down.test.mjs server/plan-apply.test.mjs` — Expected: FAIL nos novos.
- [ ] **Step 3: implementar.** Um só ponto recebe toda falha (a da conferência, a de `BaseUpdate.error` e a de um trabalho) e decide: `unreachable` marca `lost` e mantém `ctx`; o resto tira do ar, como hoje. Uma leitura ou conferência boa limpa `lost`. `write()` numa base `lost` espera uma conferência até o fim e só então recusa. `run('refresh')`, que as rotas usam para comparar arquivos, é recusado do mesmo jeito. Com `lost`, `use()` não espera.
- [ ] **Step 4:** `node --test server/*.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): sem contato com a base, a última leitura continua no ar`

---

### Task 5: sair da memória depois de 30 minutos

**Files:** Modify `bases.ts`, `base-host.ts`, `view-pool.ts`, `view-worker.ts`, `plan/opened.ts`, `app.ts`; Test `bases.test.mjs`, `base-host.test.mjs`, `view-pool.test.mjs`, `plan-opened.test.mjs`

**Interfaces — Produces:**

```ts
// base-host.ts: BaseHost.rest(): boolean — ends the worker if nothing is queued or under way; false: it is busy. The next run opens another.
// bases.ts: RegistryOptions.parkMs?: number (1_800_000); Registry.onPark(fn: (id: string) => void): void
// view-pool.ts: ViewPool.forget(baseId: string): void      plan/opened.ts: OpenedDrafts.forget(base: string): void
```

- [ ] **Step 1: testes que falham**

```js
test('sem uso, a base sai da memória e o worker fecha; continua na lista, com o nome, e volta inteira', async () => {
  const reg = registryOf(dir, { parkMs: 60 });
  await reg.ready;
  const [before] = reg.list();
  await until(() => parked.length === 1);            // onPark
  assert.throws(() => reg.get('b'));
  assert.deepEqual(reg.list(), [before]);
  const all = await Promise.all([reg.context('b'), reg.context('b')]);
  assert.equal(all[0], all[1]);                      // uma leitura só, esperada até o fim
});
test('pedido, gravação ou `building` em curso a mantém');                    // delayMs maior que parkMs
test('sem contato, não sai; quando o contato volta, sai');
test('saiu e o contato caiu: a mensagem é LOST, `ok` é false, e ela abre sozinha');
test('um rascunho feito antes de ela sair continua valendo depois');         // Review Focus 3: open, parar, edit com o mesmo rascunho
test('a base que saiu é esquecida nos desenhos e nos rascunhos calculados'); // forget: o próximo desenho recebe `raw` de novo
```

- [ ] **Step 2:** `node --test server/bases.test.mjs server/base-host.test.mjs server/view-pool.test.mjs server/plan-opened.test.mjs` — Expected: FAIL nos novos.
- [ ] **Step 3: implementar.** O prazo recomeça a cada uso e quando um trabalho termina; vencido com algo em curso, recomeça. Ao sair: `rest()`, `ctx`, a cópia e a assinatura somem; ficam nome, `store` e o estado "aberta". O próximo uso lê com `whole`. Em `app.ts`, `onPark` chama os dois `forget`.
- [ ] **Step 4:** `node --test server/*.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): base sem uso há 30 minutos sai da memória`

---

### Task 6: o que o servidor diz de uma base sem contato

**Files:** Modify `app.ts`, `internal.ts`, `metrics.ts`, `scripts/lib/cli/commands/serve.ts`; Test `app.test.mjs`, `internal.test.mjs`, `metrics.test.mjs`, `tests/cli.test.mjs`

**Interfaces — Produces:** cabeçalho `x-archlens-stale: <ISO>` em toda resposta de `/api/bases/:id/…` enquanto ela sai da cópia, inclusive nas de fluxo e nas de erro; `GET /api/bases` com `lost`; corpo de `E_GUI_UNREACHABLE` com `since`.

- [ ] **Step 1: testes que falham**

```js
test('a resposta diz que sai da cópia; sem queda, não há cabeçalho');       // catalog, view com mode force (fluxo) e um 400
test('quem não pode ver a base não recebe o cabeçalho');                     // com login: 404 como sempre, sem ele
test('listar as bases não é uso');                                           // 5 GET /api/bases: nenhuma conferência
test('/readyz: sem contato conta como pronta, com ou sem cópia; só respostas que não servem dão 503', async () => {
  bases = [{ id: 'a', name: 'A', ok: true, lost: T }, { id: 'b', name: 'B', ok: false, lost: T, error: LOST }];
  assert.deepEqual(await ready(i), [200, { ready: true, bases: [{ id: 'a', ok: true, lost: true }, { id: 'b', lost: true }] }]);
});
test('archlens_base_stale e archlens_base_up', async () => {                 // com cópia: 1 e 1; sem cópia: 0 e 0; sem queda: 0 e 1
});
test('serve não encerra ao subir com a base sem contato, e avisa; com a pasta errada, encerra como hoje');
test('a cópia agendada pula a base sem contato e inclui a que saiu da memória');
```

- [ ] **Step 2:** rodar os quatro arquivos — Expected: FAIL nos novos.
- [ ] **Step 3: implementar.** Em `answer()`, depois de `authorize`, toda rota com base faz o uso uma vez e põe o cabeçalho; as rotas seguem chamando `context()`, que já encontra a base conferida. Aviso do `serve`: `aviso: sem contato com a base "<id>"; o servidor continua tentando`. Métrica: `archlens_base_stale`, ajuda `1 enquanto a base responde pela última leitura, sem contato`.
- [ ] **Step 4:** `node --test server/*.test.mjs`, `node --test tests/cli.test.mjs`, `npm run typecheck` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): cabeçalho, /readyz e métrica de base sem contato`

---

### Task 7: a faixa, o Aplicar e a volta

**Files:** Create `apps/gui/web/src/LostNotice.tsx`, `LostNotice.test.tsx`, `apps/gui/web/src/lost.ts`; Modify `api.ts`, `useBases.ts`, `App.tsx`, `center/Center.tsx`, `right/ChangesPanel.tsx`, `draft/apply.ts`, `draft/session.ts`, `styles.css`; Test os `.test` vizinhos, `App.test.tsx`

**Interfaces — Produces:**

```ts
// api.ts
export interface BaseInfo { /* as today, and */ lost?: string }
/** Told at each answer about a base: since when it comes from the copy, or null. */
export function onStale(fn: (base: string, since: string | null) => void): () => void;
export const isUnreachable = (e: unknown): boolean;                          // code E_GUI_UNREACHABLE
// lost.ts
export const clock = (iso: string): string;                                  // "14:32", or "02/01 14:32" when it is not of today; time of the browser
export const lostText = (since: string, draft: boolean): string;
export const lostWrite = (since: string, draft: boolean): string;
// useBases(): { …, lost: string | null }      // of the base on screen, only while it has a copy
```

Textos exatos:

- Faixa: `Sem contato com a base desde 14:32. Você vê a última leitura; aplicar volta quando o contato voltar.` e, só com rascunho, ` Seu rascunho está guardado.`
- Erro ao aplicar: `Sem contato com a base desde 14:32; nada foi gravado. Seu rascunho está guardado.`
- Motivo do Aplicar desligado: `Sem contato com a base desde 14:32; aplicar volta quando o contato voltar`
- Rascunho que não abriu: `Sem contato com a base; seu rascunho está guardado e abre quando o contato voltar`

- [ ] **Step 1: testes que falham**

```tsx
it('mostra a faixa no primeiro clique depois da queda, e a tira sozinha quando o contato volta');  // cabeçalho numa resposta; timers falsos: pergunta a cada 10 s; some sem clique
it('sem faixa, a tela não pergunta nada');                                                         // 60 s sem getBases
it('só fala do rascunho quando há um');
it('Aplicar desligado, com o motivo; volta com o contato');
it('o erro ao aplicar traz a hora, e o rascunho fica');                                            // { code: 'E_GUI_UNREACHABLE', since }
it('outra base aberta não mostra a faixa da primeira');
it('a base sem contato e sem cópia: a mensagem no centro, sem faixa, e ela abre quando volta');
it('o rascunho que não abriu por falta de contato abre quando volta');
```

- [ ] **Step 2:** rodar os arquivos — Expected: FAIL nos novos.
- [ ] **Step 3: implementar.** `call` e `stream` avisam `onStale` por um ponto só, com a base tirada do endereço; um erro com `since` avisa também. `useBases` pergunta a cada **10 s** enquanto a base da tela está sem contato, com ou sem cópia, e na volta chama os mesmos ouvintes de `onSessionBack`, que já refazem catálogo, mudanças e rascunho. `session.ts` trata falta de contato como trata a sessão vencida. A faixa é o primeiro filho do centro, no fluxo da página, `role="status"`, com as cores de aviso que já existem; não cobre o diagrama e some em apresentação.
- [ ] **Step 4:** `npm run gui:test`; `wc -l apps/gui/web/src/App.tsx` — Expected: PASS; até 350.
- [ ] **Step 5:** Commit: `feat(gui): faixa de base sem contato, e Aplicar que espera`

---

### Task 8: a queda inteira, as medidas e os guias

**Files:** Create `apps/gui/e2e/lost.test.mjs`, `docs/desempenho/medicao-6.md`; Modify `docs/{GUI,servidor}.md`, `CHANGELOG.md`, `docs/superpowers/roadmap-produto/{README,P12-conectores-remotos}.md`

- [ ] **Step 1: e2e** (servidor de verdade, base em gbrain git com remoto local, `remoteCheckMs`/`retryMs` curtos)

```js
test('o remoto cai e volta: faixa, rascunho, recusa e volta sozinha', async () => {
  // abre a base, edita um nome, tira o remoto do lugar, clica num elemento (duas vezes: a 1ª dispara a conferência)
  // a faixa aparece acima do diagrama e não o cobre (caixas sem interseção), em 1280 e em 390 px, sem rolagem lateral
  // Detalhes, aba Documentação e uma edição nova funcionam; Aplicar está desligado e o título diz a hora
  // devolve o remoto: a faixa some sem clique; Aplicar grava, e o remoto tem o commit
});
```

- [ ] **Step 2:** `npm --prefix apps/gui run test:e2e` — Expected: PASS, inclusive os que já existiam.
- [ ] **Step 3: medir,** na base de 14 mil elementos do `bench`, antes (`origin/next`) e depois, três rodadas de cada: memória do servidor com a base aberta e depois de ela sair; 1ª ação após o intervalo, sem mudança; reabrir o worker; abrir uma base que saiu da memória. E o `bench` de gestos que `medicao-5.md` descreve. Critério: nenhum gesto pior fora da variação entre rodadas. Se a memória subir mais de 30%, registrar o número no PR em destaque.
- [ ] **Step 4: guias.** `GUI.md`: "Mudanças feitas por fora" e "O plano sai da base que está na tela" com 2 s e 30 s no uso, saída da memória e a faixa. `servidor.md`: `/readyz`, alerta `archlens_base_stale == 1` por 15 min, e a linha de diagnóstico "a tela diz sem contato". Roadmap: P12 entrega 1 concluída.
- [ ] **Step 5:** `npm run ci`, `npm run gui:test`, `npm run check-docs` — Expected: PASS. `git checkout -- examples` se a suíte os tiver regravado.
- [ ] **Step 6:** Commit: `docs: conferência no uso, base sem contato e medição`

## Critérios do spec e onde são provados

| Critério | Prova |
|---|---|
| 10 min sem uso, nenhuma leitura, git ou consulta | Tarefa 3, "sem uso, nada é lido" |
| Mudança externa na 1ª ação após 2 s | Tarefa 3, "mudança feita por fora" |
| Conferência travada: até 1 s a mais | Tarefa 3, `freshness` e "pasta travada" |
| Queda com o worker fechado: ver, documentação, rascunho | Tarefa 4, "o worker fechou durante a queda" |
| gbrain fora: faixa, recusa, volta sozinha | Tarefas 7 e 8 |
| Desempenho sem piora | Tarefa 8, Step 3 |

**No PR:** "archlens-ask: sem impacto" (nada do que ele copia muda). Impacto na GUI: servidor, faixa e Aplicar; o iframe, `viewData` e o cliente do diagrama não mudam.
