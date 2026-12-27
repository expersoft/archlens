# P04, ciclo 1: contrato assíncrono — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o contrato v3 do store, assíncrono, em todos os conectores, no núcleo, na CLI e na GUI, sem mudar o que a pessoa vê.

**Architecture:** primeiro o que não exige `await`: funções puras sobre um retrato lido e o retrato com versão e selo. Depois, numa tarefa só, os
métodos de E/S passam a devolver promise, com o lint acusando toda promise esquecida. Por fim, o teste de contrato roda também contra um conector em
memória com latência, e o guia sai dele.

**Tech Stack:** o atual (TypeScript rodado pelo Node, `node:test`, Biome 2.6.7, React e Vitest na GUI). Nenhuma dependência nova.

**Spec:** [2026-12-27](../specs/2026-12-27-store-assincrono-design.md), ciclo 1. Os ciclos 2 (sem releituras) e 3 (worker por base) têm plano próprio.

## Global Constraints

- Linha `next`, um PR, na branch `claude/peaceful-brahmagupta-0mrwxf`, depois do forward-merge do #86.
- **A saída da CLI não muda:** textos, ordem e códigos de saída. Códigos e mensagens `E_*` não mudam.
- `version` continua sendo `contentVersion`, com o mesmo valor de hoje. `stamp` nunca é gravado nem aparece em saída.
- **Um erro sempre rejeita a promise;** nenhum método de E/S lança de forma síncrona. Implemente-os com `async`.
- **Conector de arquivo e de git: nenhum `await` dentro de um método.** Hoje cada leitura ou gravação é indivisível dentro do processo; assim continua.
- `describe`, `objectVersions`, `assertWrite`, `create` e tudo em `remote` são síncronos.
- A GUI importa do núcleo só `scripts/lib/index.ts`; nome que entra ou sai muda também em `tests/core-boundary.test.mjs`.
- Sem `@ts-nocheck`, `@ts-ignore`, `any` sem motivo nem regra de lint rebaixada; nenhum teste pulado ou apagado. Um teste que usa o contrato antigo muda
  só na forma de chamar; as asserções ficam.
- Fora deste ciclo: tirar a leitura prévia de `api.apply`, cache de páginas, gravar só as páginas tocadas, worker por base, carga em segundo plano.

## Review Focus

1. **`await` esquecido numa recusa:** `assertWritable` sem `await` deixaria gravar numa base antiga em `.md`, sem erro. (Tarefa 3: lint e teste)
2. **Base antiga quebrada à mão** (`elements` como objeto, num `.json` ou `.md` solto; o conector json já a recusa): `validate` a lê sem calcular a
   versão; passar a calculá-la em toda leitura não pode trocar a resposta por um `TypeError` a mais. (Tarefa 2)
3. **Um pedido chega à GUI antes de a base carregar,** agora que a carga é assíncrona: espera, não responde "base com erro". (Tarefa 3)
4. **Texto editado no Obsidian, sem mudar o modelo:** `version` fica igual e `stamp` muda. (Tarefa 2)
5. **Falha de leitura na conferência periódica da GUI:** vira o erro da base, não uma rejeição sem tratamento que derruba o servidor. (Tarefa 3)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/api.ts` | formas puras (`planOn`, `finalizeOn`, `previewOn`, `showOn`, `queryOn`) e as que leem do conector |
| `scripts/lib/store/snapshot.ts` (novo) | `StoredSnapshot`, `storedSnapshot`, `changedSince`, `readSubgraph` |
| `scripts/lib/store/contract.ts` | contrato v3, `checkConnector`, `fileConnector` |
| `scripts/lib/store/{legacy,gbrain-git,gbrain-mcp,convert,index}.ts` | contrato v3, `openStore(locator, context?)` |
| `scripts/lib/{apply-flow,build}.ts`, `scripts/cli.ts` | `await`; documentação recebida de quem já leu |
| `apps/gui/server/**` | formas puras, `registry.ready`, workers |
| `tests/memory-connector.mjs` (novo) | conector em memória, com latência; substitui `memStore` |
| `tests/contract-suite.mjs` (novo) | o teste de contrato como função, para rodar contra qualquer conector |
| `docs/escrever-um-conector.md` (novo) | o guia |

---

### Task 1: Funções puras sobre um retrato

**Files:** Modify `scripts/lib/api.ts`, `scripts/lib/build.ts`, `scripts/lib/index.ts`, `scripts/cli.ts`, `apps/gui/server/{bases,app}.ts`,
`apps/gui/server/ask/tools.ts`, `apps/gui/server/plan/{draft,tools,preview,routes}.ts`, `tests/core-boundary.test.mjs` · Test: `tests/api.test.mjs`,
`apps/gui/server/draft.test.mjs`

**Interfaces — Produces** (`scripts/lib/api.ts`, tudo síncrono e sem E/S):

```ts
/** O que se sabe de um conector sem lê-lo. */
export type StoreInfo = Pick<OpenedStore, 'locator' | 'supportsDocs' | 'objectVersions'>;
export function planOn(info: StoreInfo, base: Snapshot | null, delta: Delta, opts?: { answers?; today? }): { plan: Plan };
export function finalizeOn(info: StoreInfo, base: Snapshot | null, plan: Plan, opts?: { today? }): { plan: FinalPlan };
export function previewOn(info: StoreInfo, base: Snapshot | null, input?: { delta?; plan? }): { raw; preview; warning? };
export function showOn(info: StoreInfo, base: Snapshot | null, plan: Plan, opts?: { format? }): string | PlanReport;
export function queryOn(base: { raw: RawModel; docs?: Docs }, opts?: QueryOptions & { supportsDocs?: boolean }): /* o retorno de query */;
```

`buildDiagrams(store: Pick<Connector, 'locator'>, { raw, docs }: Pick<Snapshot, 'raw' | 'docs'>, opts)`: não lê mais a base. `plan`, `finalize`, `preview`,
`show` e `query` mantêm a assinatura, leem uma vez e chamam a pura. `BaseContext.snapshot` deixa de existir: quem o usava chama
`queryOn({ raw: ctx.raw, docs }, …)`.

- [ ] **Step 1: teste que falha** em `tests/api.test.mjs`, com o `memStore` de hoje, que registra as chamadas em `calls`:

```js
test('as formas puras dão o mesmo que as que leem, sem tocar no conector', () => {
  const s = memStore(shop());
  const base = s.read(), d = newContainerDelta(); // um elemento novo, sem perguntas
  assert.deepEqual(planOn(s, base, d, TODAY), plan(s, d, TODAY));
  const final = planOn(s, base, d, TODAY).plan;
  assert.deepEqual(previewOn(s, base, { plan: final }).raw, preview(s, { plan: final }).raw);
  assert.equal(showOn(s, base, final), show(s, final));
  assert.equal(queryOn(base, { element: 'pagamentos' }), query(s, { element: 'pagamentos' }));
  s.calls.length = 0;
  planOn(s, base, d, TODAY); previewOn(s, base, { plan: final }); showOn(s, base, final); queryOn(base, { element: 'pagamentos' });
  assert.deepEqual(s.calls, []);
});
test('cada operação lê a base uma vez', () => {
  const final = plan(memStore(shop()), newContainerDelta(), TODAY).plan;
  for (const run of [s => plan(s, newContainerDelta(), TODAY), s => query(s, { element: 'pagamentos' }), s => show(s, final)]) {
    const s = memStore(shop());
    run(s);
    assert.deepEqual(s.calls, ['read']);
  }
});
```

- [ ] **Step 2:** `node --test tests/api.test.mjs`. Expected: FAIL (`planOn` não é exportado).
- [ ] **Step 3: implemente.** `showOn` chama `previewOn` com o mesmo retrato. `queryOn` de elemento recorta com `subgraphOf`; o histórico é `raw.changelog`; o
  erro `E_UNKNOWN_REF` com sugestões não muda. `query` sem base continua dando `E_STORE_NOT_FOUND` com o texto de hoje.
- [ ] **Step 4: GUI.** `draftFrom` lê a base uma vez e passa o retrato: `checkDraft(raw, ctx, base)`, `replanDraft(ctx, draft, base)`,
  `previewElement(ctx, draft, id, base)`, `buildPreview(ctx, draft, specs, base, opts)`. As ferramentas do agente leem uma vez por chamada. Teste em
  `draft.test.mjs`: abrir um rascunho com edição de tela que responde a uma pergunta planeja duas vezes e chama `store.read` **uma**.
- [ ] **Step 5:** `rebuild` e a CLI leem a base e passam `{ raw, docs }` a `buildDiagrams`.
- [ ] **Step 6: fronteira:** entram `planOn`, `previewOn`, `showOn` e `queryOn`; saem os nomes que a GUI deixou de usar (o teste diz quais).
- [ ] **Step 7:** `npm run typecheck && npm test` e `npm run gui:test`. Expected: PASS.
- [ ] **Step 8: commit** `refactor(core): planejar, prever, mostrar e consultar sobre um retrato já lido`

### Task 2: Retrato com versão e selo

**Files:** Create `scripts/lib/store/snapshot.ts` · Modify `scripts/lib/store/{contract,legacy,gbrain-git,gbrain-mcp,index,config}.ts`, `scripts/lib/api.ts`,
`tests/helpers.mjs` · Test: `tests/store-contract.test.mjs`, `tests/gbrain-mcp.test.mjs`, `tests/gbrain-git.test.mjs`

**Interfaces — Consumes:** `StoreInfo` (Tarefa 1). **Produces** (ainda síncrono; a Tarefa 3 só troca o retorno):

```ts
// store/snapshot.ts
export type StoredSnapshot = Snapshot & { version: string | null; stamp: string; revisions?: Record<string, string> };
export function storedSnapshot(parts: Snapshot & { revisions?: Record<string, string> }): StoredSnapshot;
export type Changed = { changed: false } | { changed: true; snapshot: StoredSnapshot | null };
export function changedSince(stamp: string | null, snapshot: StoredSnapshot | null): Changed;   // null: a base não existe
export function readSubgraph(store: Pick<Connector, 'read' | 'describe' | 'partial'>, query?: SubgraphQuery): { raw: RawModel };
// store/contract.ts
interface Connector { /* … */ kind: ConnectorKind | (string & {}); read(opts?): StoredSnapshot | null; readIfChanged(stamp: string | null): Changed;
  objectVersions(refs: Iterable<string>, snapshot: MaybeEmpty | null): Map<string, string | null>;
  partial?: { readSubgraph(query: SubgraphQuery): { raw: RawModel } } }                          // readSubgraph sai do contrato
interface ApplyOptions { expect?; baseVersion?; plan?; readCheck?;
  check?: (base: Snapshot | null, next: AppliedOps) => (ObjectConflict | DuplicateConflict)[] }   // no lugar de recheck
// store/index.ts
export interface StoreContext { env?: NodeJS.ProcessEnv }
export function openStore(locator: Locator, context?: StoreContext): OpenedStore;
```

**Decisões:**

- `stamp` = `sha256:` de `JSON.stringify([raw, notes, docs ?? null, revisions ?? null])`. Não ordena chaves: só compara leituras do mesmo conector.
- `version` = `contentVersion`. Se ele lançar (modelo fora de forma), `version` é o hash do JSON de `raw`. `contentVersion` em si não muda.
- `revisions` só existe no gbrain MCP; o `objectVersions` dele as lê do retrato, não mais do arquivo. Sem `revisions`, responde `null` para todos.
- **`check` é chamada uma vez por tentativa,** depois de `applyOps`. Antes dela, conflitos de `expect` já recusam sozinhos, porque `next` pode nem existir. Antes
  da troca ficam a conferência de versões, a da documentação e a do recomeço (`BaseMoved`), que refaz tudo, inclusive `check`.
- Em `api.apply`, `check` devolve as possíveis duplicatas; sem nenhuma, valida `next.raw` e lança `E_MERGE_INVALID`. A leitura prévia fica até o ciclo 2, então a
  mensagem com conflitos e duplicatas juntos também.
- `context.env` chega ao git dos dois conectores que o usam (padrão `process.env`), inclusive em `gitEnvFor(repo, env)`.
- `checkConnector` aceita qualquer `kind` em texto não vazio e exige `readIfChanged`. O `archlens.json` continua com a lista fechada.

- [ ] **Step 1: testes que falham.** Em `store-contract.test.mjs`, para cada tipo de `KINDS`:

```js
test(`[${kind}] o retrato traz a versão e o selo da mesma leitura`, () => {
  const c = create(fresh(prepare));
  const s = c.read();
  assert.equal(s.version, contentVersion(s));
  assert.equal(c.read().stamp, s.stamp, 'reler sem mudança dá o mesmo selo');
  assert.deepEqual(c.readIfChanged(s.stamp), { changed: false });
  assert.equal(c.readIfChanged(null).snapshot.version, s.version);
});
test(`[${kind}] alterar um retrato não afeta a leitura seguinte`, () => {
  const c = create(fresh(prepare));
  const { version } = c.read();
  c.read().raw.model.elements.length = 0;
  assert.equal(c.read().version, version);
});
```

  Só markdown: editar à mão o texto de um nó mantém `version`, muda `stamp`, e `readIfChanged` devolve `changed: true` com o texto novo. Base
  antiga: um `.json` solto com `"elements": {}` é lido sem lançar, e `archlens validate` nele imprime o mesmo que antes (guarde a saída atual antes de
  implementar). Base
  inexistente: `read()` é `null`, `readIfChanged(null)` é `{ changed: false }`, `readIfChanged('sha256:x')` é `{ changed: true, snapshot: null }`.
  `checkConnector` aceita `kind: 'postgres'`. Em `gbrain-mcp.test.mjs`: `objectVersions(refs, snap)` segue o retrato mesmo depois de um pull que muda a
  revisão, e o selo muda com a revisão. Em `gbrain-git.test.mjs`: `openStore(locator, { env })` com `GIT_SSH_COMMAND` próprio o usa e não altera `process.env`.
- [ ] **Step 2:** rode os três arquivos. Expected: FAIL nos testes novos.
- [ ] **Step 3: implemente** e troque os chamadores: `loaded.version` no lugar de `contentVersion(loaded)` onde `loaded` veio do conector; `readSubgraph` só
  existe como função. Os testes de `recheck` passam a usar `check`.
- [ ] **Step 4:** `npm run typecheck && npm test` e `npm run gui:test`. Expected: PASS, com os 4 testes da gravação simultânea.
- [ ] **Step 5: commit** `feat(store): retrato com versão e selo, readIfChanged e check no lugar de recheck`

### Task 3: Os métodos de E/S devolvem promise

Uma tarefa só: o contrato muda para todos ao mesmo tempo, e nada compila no meio do caminho.

**Files:** Modify `biome.json`, `scripts/lib/store/*.ts`, `scripts/lib/{api,apply-flow,build}.ts`, `scripts/cli.ts`, `apps/gui/server/**/*.ts`, `bench/base.mjs`,
`apps/gui/web/src/App.tsx:313`, e os testes que chamam o conector · Test: `tests/store-contract.test.mjs`, `tests/apply-flow.test.mjs`,
`apps/gui/server/bases.test.mjs`

**Interfaces — Produces:**

- `Connector`: `read`, `readIfChanged`, `readDoc`, `version`, `history`, `apply` e `partial.readSubgraph` devolvem `Promise` do tipo da Tarefa 2. `vault()` também.
- Passam a ser assíncronas: `plan`, `finalize`, `preview`, `show`, `query`, `apply`, `readSubgraph`, `applyAndDocument`, `refreshDocument`, `writeNotes`,
  `assertWritable`, `convertFolder`, `convertToGbrain`, `convertFromGbrain`, `finishConvertToMcp`. **As formas puras da Tarefa 1 continuam síncronas.**
- Continuam síncronas: `openStore`, `resolveBase`, `initBase`, `writeDocument`, `assertDocOwned`, `pendingConvertToMcp`, `savedFiles`, `outputStates`.
- `createBaseRegistry(config, opts)` continua síncrona e ganha `ready: Promise<void>`, que resolve quando todas as bases tentaram carregar e nunca rejeita. `createApp`
  e `archlens serve` esperam `ready` antes de abrir a porta: o comportamento de hoje. (O ciclo 3 muda isso.)

- [ ] **Step 1: ligue a trava.** Em `biome.json`, `"nursery": { "noFloatingPromises": "error", "noMisusedPromises": "error" }`. Hoje ela acusa 4 lugares
  (`bases.ts:210` e `:211`, `plan/repo.ts:204`, `App.tsx:313`): em cada um, trate a rejeição ou marque com `void` se já não pode rejeitar. `npm run lint`.
  Expected: PASS. Commit `chore(lint): acusa promise esquecida`.
- [ ] **Step 2: guarde a saída da CLI de antes.** Um script no scratchpad roda, nesta árvore e depois na nova, a mesma lista de comandos sobre cópias dos
  exemplos, e guarda stdout, stderr e código de saída: `validate`, `check`, `views`, `resolve`, `query` (elemento, visão, `--format json`, id errado), `plan`,
  `show`, `apply` (final, aberto, de versão antiga), `merge`, `doc`, `extract`, `migrate`, `store convert` (json ↔ markdown, com texto de pessoas), `init` sobre base
  existente, `apply` numa base antiga em `.md`, e tudo de novo com `"outputs": ["document"]`.
- [ ] **Step 3: testes que falham:**

```js
for (const [kind, prepare] of KINDS) test(`[${kind}] todo método de E/S devolve promise, inclusive ao falhar`, async () => {
  const dir = fresh(prepare);
  const c = await create(dir);
  for (const p of [c.read(), c.readIfChanged(null), c.readDoc('pagamentos'), c.version(), c.history()]) { assert.ok(p instanceof Promise); await p; }
  const refused = c.apply([{ op: 'nada' }], { baseVersion: await c.version() }); // não lança aqui
  assert.ok(refused instanceof Promise);
  await assert.rejects(refused, { code: 'E_STORE_OP' });
  writeFileSync(join(dir, 'archlens.json'), '{');
  const broken = c.read(); // o conector foi aberto antes de estragar o arquivo
  assert.ok(broken instanceof Promise);
  await assert.rejects(broken, { code: 'E_STORE_JSON' });
});
```

  A base antiga em `.md` e o gbrain MCP antes do pull rejeitam (`E_STORE_LEGACY` ao gravar, `E_REMOTE_STALE` ao ler). Em `apply-flow.test.mjs`:
  `writeNotes` e `applyAndDocument` numa base antiga rejeitam com `E_STORE_LEGACY` e o arquivo fica idêntico. Em `bases.test.mjs`: `list()` depois de
  `await registry.ready`; uma base que falha não impede as outras nem faz `ready` rejeitar; um arquivo que se quebra entre duas conferências vira `ok: false`,
  sem `unhandledRejection`, e volta quando consertado; uma conferência durante a primeira carga espera por ela em vez de ler outra vez.
- [ ] **Step 4:** rode-os. Expected: FAIL (`read()` não é promise).
- [ ] **Step 5: conectores e núcleo.** Tipos primeiro, depois `npm run typecheck` guia o resto. Os métodos viram `async` sem `await` dentro; um método que hoje
  chama outro (`c.read()`) passa a chamar a função interna síncrona, para seguir indivisível. No `catch` de `api.apply`, `return await` onde o erro é tratado.
- [ ] **Step 6: CLI.** `loadBase`, `requireRaw`, `planCommand`, `loadPreview`, `assertWritable` e quem os chama. Dentro de `try`, sempre `await`: um `return` da
  promise escaparia do `catch` que imprime a mensagem.
- [ ] **Step 7: GUI e bench.** `readStore` deixa de recusar conector assíncrono. Nos dois workers, `await` dentro do `try`, para o erro seguir virando `{ error }`.
  `readDocInTurn` continua sem esperar a fila. `load` ocupa `slot.busy` durante a primeira carga.
- [ ] **Step 8: testes.** `await` nas chamadas, `assert.rejects` no lugar de `assert.throws`, callbacks `async`. Confira que todo `assert.rejects` tem `await` (a trava
  do Step 1 vale para `.mjs`) e que o número de testes não caiu.
- [ ] **Step 9:** `npm run ci`, `npm run gui:test`, o e2e e a comparação do Step 2. Expected: tudo verde e **nenhuma diferença** na CLI, fora datas, ids de rodada e
  caminhos temporários.
- [ ] **Step 10: commit** `feat(store)!: o contrato do store é assíncrono`

### Task 4: Teste de contrato com um conector que espera

**Files:** Create `tests/memory-connector.mjs`, `tests/contract-suite.mjs` · Modify `tests/store-contract.test.mjs`, `tests/gbrain-git.test.mjs`,
`tests/helpers.mjs` e os 5 arquivos que usam `memStore` (`preview`, `query-md`, `plan-report`, `read-set`, `api`)

**Interfaces — Produces:**

```js
/** Um conector em memória. `latency` em ms por método de E/S; `during()` corre entre a conferência e a gravação de um apply. Guarda `calls`. */
export function memoryConnector(base, { latency = 0, versioning = 'object', supportsDocs = true, during } = {});
/** Registra os testes do contrato. `open(base, { during })` → { store, reopen(), files?() }, sobre uma base nova com esse conteúdo. */
export function contractSuite(name, open);
```

- `memoryConnector` confere, espera, chama `during`, confere de novo **no mesmo passo síncrono em que grava** e recomeça até 3 vezes. É o modelo do guia.
- A suíte roda para json, json dividido, markdown, gbrain git e memória (`latency: 5`). O gbrain MCP e a base antiga rodam só a parte de leitura (`readSuite`).

- [ ] **Step 1: escreva a suíte** com os testes de hoje mais estes:

```js
test(`[${name}] dois planos que se cruzam ao mesmo tempo: um grava, o outro é recusado`, async () => {
  const { store, reopen } = await open(sample());
  const [a, b] = [await renamePlan(store, 'pagamentos', 'A'), await renamePlan(store, 'pagamentos', 'B')];
  const done = await Promise.allSettled([apply(store, a), apply(reopen(), b)]);
  assert.deepEqual(done.map(d => d.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(done.find(d => d.status === 'rejected').reason.code, 'E_STORE_CONFLICT');
  const { raw } = await reopen().read();
  assert.equal(nameOf(raw, 'pagamentos'), done[0].status === 'fulfilled' ? 'A' : 'B');
  assert.equal(raw.changelog.length, 2, 'a rodada inicial e a de quem gravou');
});
test(`[${name}] planos que não se cruzam, o segundo gravado no meio do primeiro`, async () => { /* via during */
  // versioning "object": os dois nomes e as duas rodadas ficam; "base": o primeiro rejeita com E_STORE_CONFLICT e o segundo fica
});
test(`[${name}] aplicar não muda objeto não citado`, async () => {
  // para cada op de OPS_SAMPLE (renomear, mudar pai, trocar tipo, remover, criar relação, visão, nota): objectVersionsOf de todos os refs
  // fora de writeSetOf(ops) é igual antes e depois; ao remover um elemento, os refs da cascata que o plano cita ficam de fora
});
test(`[${name}] falha ao preparar não deixa arquivo alterado nem temporário`, async () => { /* só com files() */ });
```

- [ ] **Step 2: prove que a suíte acusa um conector ruim.** Um teste roda os casos acima contra `memoryConnector` com a segunda conferência desligada
  (`{ careless: true }`) e espera que o caso "não se cruzam" perca uma edição. Expected: a suíte falharia nele.
- [ ] **Step 3: implemente** o conector e troque `memStore` por ele (`versioning: 'base'` onde o teste dependia disso). Rode os arquivos tocados. Expected: PASS.
- [ ] **Step 4: uma operação longa não trava as outras:** com `latency: 200`, `plan` em um conector e `query` em outro, iniciados juntos, terminam em menos de 350 ms.
- [ ] **Step 5:** `npm test`. Expected: PASS. **Commit** `test(store): o contrato roda contra qualquer conector, inclusive um que espera`

### Task 5: Guia, referências e fechamento

**Files:** Create `docs/escrever-um-conector.md` · Modify `references/knowledge-doc.md` (seção Conectores), `CHANGELOG.md`, `docs/superpowers/roadmap.md`,
`docs/superpowers/roadmap-produto/P04-store-assincrono.md`, `CONTRIBUTING.md` se citar o contrato

- [ ] **Step 1: o guia,** para quem vai escrever o conector de um banco: o contrato v3 (cada método, o que devolve, o que nunca faz), as garantias (tudo ou nada,
  versão por objeto, erro sempre rejeita), quando o recomeço é preciso, `partial`, `StoreContext`, o que fica para P12, P16 e P17, e como chamar
  `contractSuite`. Os trechos de código são de `memory-connector.mjs`, e um teste confere que ainda estão lá.
- [ ] **Step 2: `knowledge-doc.md`:** a lista de métodos passa a ser a v3; `readSubgraph` é função do núcleo; os métodos de E/S são assíncronos. A regra de tocar só o
  citado entra no ciclo 2, quando valer.
- [ ] **Step 3: `CHANGELOG`,** em "Mudado", para quem importa o núcleo: o contrato é assíncrono, `readSubgraph` saiu dos conectores e `recheck` virou `check`.
- [ ] **Step 4: gerados:** `npm run ask`, `npm --prefix apps/gui run prompt`, `npm run cli-doc`. O PR diz "archlens-ask: sem impacto" se só o gabarito for regravado
  igual.
- [ ] **Step 5: sem regressão:** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run build`, `npm --prefix apps/gui run test:e2e -- --trace off`, a suíte da raiz
  sem Chromium e `node scripts/compat-v0.mjs --v0 <checkout da develop-v2>`. Expected: verde, com a ressalva do smoke 12 no contêiner.
- [ ] **Step 6: meça** ler, planejar e aplicar na base grande, em json e markdown, antes e depois. Não é aceite; mais de 10% pior em algum pede explicação antes do PR
  (suspeito provável: calcular o selo em toda leitura).
- [ ] **Step 7: roadmap e brief:** P04 com o ciclo 1 implementado. **Commit** `docs(store): guia para escrever um conector`

## Onde cada ponto do spec é coberto

| Spec, ciclo 1 | Tarefa | | Spec, ciclo 1 | Tarefa |
|---|---|---|---|---|
| Contrato v3, `stamp`, `readIfChanged`, `partial` | 2, 3 | | Teste de contrato com conector em memória | 4 |
| `objectVersions` sobre o retrato; revisões do MCP | 2 | | Dois planos ao mesmo tempo; objeto não citado | 4 |
| `check(base, next)`; recomeço (veio da 0.x, #86) | 2 | | Guia e `knowledge-doc.md` | 5 |
| `openStore(locator, { env })` | 2 | | Saída da CLI idêntica | 3 |
| Funções puras; `buildDiagrams` sem reler | 1 | | Compatível com a 0.x | 5 |

**Fica para os ciclos 2 e 3,** como no spec: contagem de páginas interpretadas, gravar só o que foi tocado, byte a byte nas páginas formatadas à mão, worker por
base, carga em segundo plano e medição 5.
