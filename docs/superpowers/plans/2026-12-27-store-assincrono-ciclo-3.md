# P04, ciclo 3: um worker por base na GUI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** nenhuma leitura, plano ou gravação de uma base segura a GUI: tudo o que toca o conector roda num worker por base, e o servidor responde desde
o primeiro instante.

**Architecture:** cada base ganha um worker que guarda o conector e o retrato atual. A thread que atende manda um trabalho por vez e recebe o resultado,
junto do modelo novo quando a base mudou. O contexto das rotas passa a ter só a descrição do conector. A primeira carga vira um trabalho como os outros,
e quem pede uma base que ainda carrega espera por ela.

**Tech Stack:** o atual. Nenhuma dependência nova.

**Spec:** [2026-12-27](../specs/2026-12-27-store-assincrono-design.md), seção "GUI" e os testes de aceite da GUI. É o último ciclo do P04. Traz também
os quatro pontos menores que ficaram do PR #89 (Tarefa 1).

## Global Constraints

- Linha `next`, um PR, na branch `claude/peaceful-brahmagupta-0mrwxf`.
- **A saída da CLI não muda,** fora o `serve`, que escreve o endereço antes de carregar. Códigos `E_*` não mudam.
- **O layout das páginas não muda.** `stamp` nunca é gravado nem mostrado. A 0.x lê e preserva o que a v1 grava.
- Um trabalho por vez em cada base, na ordem de chegada. Desenhar visões (`view-pool.ts`) e ler o repositório anexado (`plan/repo.ts`) ficam como estão.
- No máximo **8 workers de base abertos** no servidor, e no máximo `availableParallelism() - 1` (mínimo 1) carregando do zero ao mesmo tempo.
- **As rotas não sabem onde um trabalho roda.** Só `base-host.ts` sabe. No P12, um conector de banco poderá ficar na thread que atende, com um pool de
  conexões só, e o cálculo continuar nos workers, sem mexer nas rotas.
- Sem uso por **10 minutos**, o worker fecha. Conferência dos arquivos a cada 5 s e do gbrain git a cada 30 s, como hoje.
- Todo worker que carrega o núcleo usa `execArgv: CORE_WORKER_ARGV`. `apps/gui` importa do núcleo só `scripts/lib/index.ts`; nome novo entra lá e na
  lista de `tests/core-boundary.test.mjs`, e nome sem uso sai das duas.
- Mensagem que chega à tela não mostra caminho da máquina (`hideMachinePaths`, `clientError`).
- Sem `@ts-nocheck`, `@ts-ignore`, `any` sem motivo nem regra de lint rebaixada; nenhum teste pulado ou apagado. Teste que depende da peça que sai
  (`inTurn`, `applyWorker`) é adaptado e continua conferindo o mesmo comportamento.

**Antes deste ciclo (feito):** a GUI recusava planos de elementos diferentes confirmados sobre a mesma base. Corrigido na 0.x (#90) e trazido para a `next`
(#91): a confirmação (`opsHashOf`) compara as operações, o conteúdo do que o plano lê ou grava (`seen`, posto por `replanDraft`) e as possíveis duplicatas. A
Tarefa 5 confere que o worker mantém isso.

**Mudanças de comportamento, aprovadas no spec ou consequência dele:**

- O plano usa o modelo que está na tela. Uma mudança feita por fora aparece nele quando a GUI a percebe (5 s; gbrain git, 30 s). Aplicar sempre relê
  antes e recusa se o plano mudou.
- `archlens serve` com base que não abre escreve o endereço e só depois sai, com o mesmo erro e o código 1.
- Abrir a documentação de um nó durante uma gravação espera a gravação acabar. Hoje isso só acontece no gbrain git.
- Ctrl+C durante uma gravação espera ela terminar; um segundo Ctrl+C sai na hora.

## Review Focus

1. **Worker que cai parado,** sem trabalho em curso (memória, por exemplo): o pedido seguinte funciona, sem erro na tela. (Tarefa 2)
2. **Edição só na documentação ou nas notas,** que pode não mudar o que o modelo mostra: o documento, os diagramas e a leitura das notas usam o texto novo.
   (Tarefa 3)
3. **Base que mudou enquanto o worker estava fechado por falta de uso:** o primeiro plano sai sobre o conteúdo novo, e a tela passa a usar o mesmo modelo.
   (Tarefa 4)
4. **Gravação que nunca termina** (rede do gbrain) quando a pessoa fecha o servidor: o segundo Ctrl+C sai. (Tarefa 6)
5. **Servidor fechado durante a primeira carga,** com pedidos à espera: os pedidos terminam e o processo sai. (Tarefa 6)

## Arquivos

| Arquivo (em `apps/gui/server/`) | Papel |
|---|---|
| `base-jobs.ts` (novo) | o lado do worker: conector, retrato e a tabela de trabalhos; tipos das mensagens |
| `base-worker.ts` (novo) | a entrada do worker: chama `serveBase` com o `openStore` do núcleo |
| `base-host.ts` (novo) | o lado da thread que atende: fila, abrir, queda, falta de uso, fechar |
| `plan/jobs.ts` (novo) | os trabalhos de planejar e gravar, funções sobre o retrato, testáveis sem worker |
| `bases.ts` | registro: usa um `base-host` por base; contexto sem conector |
| `plan/{routes,tools,agent,draft,preview}.ts`, `app.ts` | pedem trabalhos em vez de ler o conector |
| `test-worker.mjs`, `test-control.mjs` (novos) | worker de teste com conector lento, contado ou que cai |
| `bases-worker.ts`, `plan/apply-worker.ts` | **saem** |

Fora daí: `scripts/cli.ts` (`serve`), `apps/gui/web/src/{api.ts,App.tsx,Shell.tsx}`, `bench/servidor.mjs` e, na Tarefa 1, `scripts/lib/store/`.

---

### Task 1: Os quatro pontos menores do PR #89

**Files:** Modify `scripts/lib/store/{contract,markdown,gbrain-layout}.ts`, `scripts/lib/api.ts`, `docs/escrever-um-conector.md` · Test:
`tests/touched.test.mjs` e os testes de markdown e gbrain que já existem

- [ ] **Step 1: teste, ordem das visões no gbrain.** Base com as visões `a`, `b`, `c`; tire a linha `position` da página de `b` e leia: a ordem é `a, c, b`.
  Aplique um plano que cria a visão `d` e leia de novo: `['a', 'c', 'b', 'd']`. Variante: `position: 9` escrita à mão em `a` e remoção de `c` mantém a
  ordem lida antes. Terceiro caso: um plano que só edita um elemento não põe página de visão nenhuma na gravação.
- [ ] **Step 2: teste, `gbrain-pack.yaml` estragado.** Em markdown e em gbrain git: troque o conteúdo do arquivo por `estragado` e aplique um plano que
  edita um elemento. O arquivo volta a ter o conteúdo de `gbrainPack`. Com o arquivo certo, a gravação não o inclui (no gbrain, ele não entra no commit).
  Um `archlens.json` formatado à mão continua como está.
- [ ] **Step 3: rode os dois** (`node --test tests/touched.test.mjs`). Expected: FAIL na ordem (`d` antes de `b`) e no arquivo, que fica `estragado`.
- [ ] **Step 4: ordem.** Em `gbrainChanges`, quando as chaves das visões de antes e de depois diferem, inclua também toda página de visão cuja `position`
  guardada em `cur.files` é diferente do índice dela em `next`.
- [ ] **Step 5: arquivo gerado.** `PACK_FILE` é sempre comparado com o que está no disco, em `fileConnector` (opção `generated?: string[]`, que o conector
  markdown preenche com `[PACK_FILE]`) e em `gbrainChanges`. Só ele: os demais seguem a regra do ciclo 2.
- [ ] **Step 6: textos.** `docs/escrever-um-conector.md`, garantia 3, e o comentário de `ApplyOptions.check`: `check` só lê a `base` que recebe; ela é a
  guardada pelo conector, e alterá-la estraga a gravação e a leitura seguinte. O mesmo vale para a `base` do erro de conflito. Em `scripts/lib/api.ts`,
  apague o primeiro dos dois comentários de `type Conflict`.
- [ ] **Step 7: verifique.** Os testes acima e `node --test tests/store-contract.test.mjs`. Expected: PASS. Commit
  `fix(store): ordem das visões e gbrain-pack.yaml refeitos quando estão errados na base`.

### Task 2: O worker de uma base

**Files:** Create `base-jobs.ts`, `base-worker.ts`, `base-host.ts`, `test-worker.mjs`, `test-control.mjs` · Test: `base-host.test.mjs`

**Interfaces — Produces:**

```ts
// base-jobs.ts
/** O que a thread que atende sabe do conector: dados, sem método nenhum. */
export interface StoreView { kind: string; locator: Locator; supportsDocs: boolean; remote: boolean }
export interface PlainError { message: string; code?: string; status?: number; extra?: object }
/** A base como o worker a tem, mandada quando difere da que a thread já recebeu. `settings`: o "store" do manifesto. */
export type BaseUpdate =
  | { store: StoreView; settings?: string; version: string | null; raw: RawModel | null; error?: undefined }
  | { store?: StoreView; error: PlainError };
/** Cada trabalho: o que entra e o que sai. As Tarefas 4 e 5 acrescentam os seus. */
export interface Jobs {
  refresh: { input: null; output: null };
  doc: { input: { id: string }; output: string | null };
  docs: { input: null; output: Docs };
}
export interface WorkerData { id: string; path: string; known?: { version: string | null; settings?: string } }
export type HostMessage = { job: keyof Jobs; input: unknown };
export type WorkerMessage = { step: ApplyStep } | { base?: BaseUpdate; result: unknown } | { base?: BaseUpdate; error: PlainError };
/** O que um trabalho que só calcula recebe: o retrato e a descrição do conector. O tipo não deixa fazer E/S. */
export interface BaseView { id: string; version: string | null; model: Model; snapshot: StoredSnapshot; store: StoreInfo }
export type SnapshotJob<J extends keyof Jobs> = (base: BaseView, input: Jobs[J]['input']) => Jobs[J]['output'];
/** O que usa o conector: só estes dependem de onde ele mora. */
export type ConnectorJob<J extends keyof Jobs> = (base: BaseView, store: OpenedStore, input: Jobs[J]['input'], onStep: (step: ApplyStep) => void) => Promise<Jobs[J]['output']>;
export function serveBase(port: MessagePort, data: WorkerData, deps?: { open?: typeof openStore }): void;

// base-host.ts
export interface BaseHost {
  run<J extends keyof Jobs>(job: J, input: Jobs[J]['input'], opts?: { onStep?: (step: ApplyStep) => void }): Promise<Jobs[J]['output']>;
  /** Espera a gravação em curso; recusa o que está na fila. */
  close(): Promise<void>;
}
export function createBaseHost(entry: { id: string; path: string }, opts: {
  onBase(update: BaseUpdate): void; known(): WorkerData['known']; worker?: URL; idleMs?: number; slots?: WorkerSlots;
}): BaseHost;
/** As vagas de worker, divididas por todas as bases do servidor. */
export type WorkerSlots = ReturnType<typeof createWorkerSlots>;
export function createWorkerSlots(limits?: { open?: number; loading?: number });   // 8 e availableParallelism() - 1
```

Regras que as assinaturas não dizem:

- **A fila fica na thread que atende.** Ela manda um trabalho e só manda o próximo depois da resposta; por isso uma queda perde só o que estava em curso.
- **`refresh`:** sem conector aberto, ou com o `store` do manifesto diferente do anterior, abre outro (`resolveBase` na primeira vez) e lê tudo; senão,
  `readIfChanged` com o selo do retrato. Todo trabalho que precisa do retrato faz esse `refresh` antes se ainda não há retrato.
- **`base` acompanha a resposta** quando `version` ou `settings` diferem do que a thread já tem (`known`, ao abrir). `onBase` roda antes de a promise do
  trabalho se resolver. O retrato do worker troca sempre que o selo muda, mesmo com a mesma `version`.
- **Vagas:** sem vaga livre, fecha o worker sem trabalho há mais tempo; se todos trabalham, o pedido espera a primeira vaga, na ordem de chegada. Um worker
  com trabalho em curso nunca é fechado. Reabrir não muda o que a pessoa vê: o modelo da tela fica na thread que atende.
- `refresh`, `doc`, `apply`, `writeNotes` e `document` são `ConnectorJob`; os demais, `SnapshotJob`.
- `doc` usa `readDoc` do conector, o texto atual; `docs` usa o retrato.
- O worker segura o processo só enquanto há trabalho em curso (`ref`/`unref`), para um script que não chama `close` terminar.

O worker de teste recebe ordens por um arquivo, porque a função não atravessa threads:

```js
// test-control.mjs — `top` é a pasta que contém a base; o arquivo fica fora da base para não mudar a assinatura dela
export const control = (top, orders) => writeFileSync(join(top, 'controle.json'), JSON.stringify(orders)); // { delayMs?, only?: ['read'|'readIfChanged'|'readDoc'|'apply'], dieIn?: mesmo tipo }
export const calls = top => string[];       // os métodos de E/S chamados, na ordem, de `chamadas.log`
export const TEST_WORKER = new URL('./test-worker.mjs', import.meta.url);
```

`test-worker.mjs` chama `serveBase` com um `open` que embrulha o `openStore`: registra cada chamada, espera `delayMs` com `Atomics.wait` (como o git
síncrono faz) e, em `dieIn`, grava de verdade se for `apply` e então `process.exit(3)`.

- [ ] **Step 1: testes de `base-host.test.mjs`,** cada um com uma cópia do exemplo loja-online:
  - `refresh` manda a base na primeira vez; o segundo, sem mudança, não chama `onBase`; com `model.json` editado, chama com a versão nova;
  - dois trabalhos pedidos juntos chegam ao conector na ordem do pedido, o segundo só depois da resposta do primeiro;
  - `dieIn: 'readDoc'`: o trabalho em curso é recusado com `E_GUI_BASE` e `a leitura da base parou (código 3)`; o que estava na fila responde;
  - worker encerrado sem trabalho em curso (`idleMs: 50` e, em outro teste, `process.exit` por um temporizador no worker de teste): o `run` seguinte
    responde (Review Focus 1);
  - com `idleMs: 50`, o worker sai depois do último trabalho, e não sai durante um trabalho de 200 ms;
  - com `open: 1` e duas bases: o trabalho da segunda fecha o worker parado da primeira e responde; se a primeira está no meio de um trabalho de 300 ms,
    a segunda espera e responde depois; um trabalho novo na primeira reabre o worker;
  - com `loading: 1` e três bases, `chamadas.log` das três mostra uma primeira leitura de cada vez;
  - `close()` com `refresh` em curso termina logo; `run` depois de `close` é recusado com `status: 503`, código `E_GUI_CLOSED` e `o servidor foi encerrado`;
  - erro do conector chega com a mesma mensagem e o mesmo `code`.
- [ ] **Step 2: rode** `node --test apps/gui/server/base-host.test.mjs`. Expected: FAIL, módulo inexistente.
- [ ] **Step 3: implemente** os três arquivos e o par de teste. `idleMs` padrão: `600_000`.
- [ ] **Step 4: rode de novo** e `npm run typecheck && npm run lint`. Expected: PASS. Commit `feat(gui): worker por base, com fila, queda e fechamento`.

### Task 3: O registro lê pelo worker

**Files:** Modify `bases.ts`, `app.ts`; Delete `bases-worker.ts` · Test: `bases.test.mjs`, `sync.test.mjs`, `context.test.mjs`

**Interfaces — Consumes:** `createBaseHost`, `BaseUpdate`, `StoreView`. **Produces:**

```ts
createBaseRegistry(config, { pollMs = 5000, remotePollMs = 30000, idleMs, worker, slots }?: { …; idleMs?: number; worker?: URL; slots?: WorkerSlots })
registry.run<J extends keyof Jobs>(id: string, job: J, input: Jobs[J]['input'], opts?): Promise<{ ctx: BaseContext; out: Jobs[J]['output'] }>
registry.building<T>(id: string, fn: () => Promise<T>): Promise<T>   // um de cada vez por base: quem regrava diagramas
registry.close(): Promise<void>
```

- `run` devolve o contexto sobre o qual o trabalho rodou: o par é montado no tratador da mensagem, não depois do `await`, porque outro `refresh` pode
  chegar no meio.
- `refresh`, `reload`, `ready`, `list` e `get` continuam, agora sobre `run('refresh')`. `signatureOf` fica nesta thread, colhida antes de pedir o
  trabalho, e só pede quando algo mudou. Uma base sem contexto (com erro) é tentada a cada ciclo, como hoje.
- `BaseContext.readDoc(id)` passa a ser `run('doc')`.
- **Provisório até a Tarefa 5:** `ctx.store` continua sendo um conector aberto nesta thread, e `inTurn(id, fn)` e `readDocInTurn` continuam, como um
  trabalho local na mesma fila (`BaseHost.exclusive(fn)`, que não abre worker). É o que mantém as rotas de hoje funcionando entre as tarefas.

- [ ] **Step 1: testes novos** em `bases.test.mjs`:
  - depois de `ready`, `calls(top)` tem uma leitura; três `refresh()` sem mudança não acrescentam nenhuma;
  - editar só a documentação de um nó em markdown: depois do `refresh`, `readDoc` e `run('docs')` trazem o texto novo (Review Focus 2);
  - com `delayMs: 2000` em `readIfChanged` de uma base, `run('doc')` de outra base responde em menos de 200 ms.
- [ ] **Step 2: rode.** Expected: FAIL (`run` não existe).
- [ ] **Step 3: implemente** e apague `bases-worker.ts`. Os testes atuais de `bases.test.mjs` (troca de conector, branch, base que some e volta, edição
  durante a leitura, primeira carga) passam sem mudar o que conferem.
- [ ] **Step 4: verifique.** `npm run gui:test`. Expected: PASS. Commit `refactor(gui): o registro lê as bases pelo worker de cada uma`.

### Task 4: Planejar no worker

**Files:** Create `plan/jobs.ts` · Modify `base-jobs.ts`, `plan/{routes,tools,agent,draft,preview}.ts` · Test: `plan-jobs.test.mjs` (novo),
`draft.test.mjs`, `plan-tools.test.mjs`, `plan-agent.test.mjs`, `plan-routes.test.mjs`

**Interfaces — Produces** (em `Jobs`):

```ts
export interface Replanned { draft: Draft; warning?: string }
open:    { input: { draft: unknown }; output: Replanned };                 // checkDraft + replanDraft; draft ausente: um novo
replan:  { input: { draft: Draft }; output: Replanned };                   // um rascunho que o servidor já conferiu
edit:    { input: { draft: unknown; edit: Edit }; output: Replanned };     // o miolo da rota de edição
check:   { input: { delta: Delta }; output: null };                        // planOn, só pela recusa
report:  { input: { plan: Plan }; output: string };                        // showOn
preview: { input: { draft: PreviewDraft }; output: { preview: PlanPreview; warning?: string; report: string | null } }; // previewOn e o relatório
notes:   { input: null; output: Notes };
```

- `draft.ts`: `DraftContext` vira `{ id: string; version: string | null; model: Model; store: StoreInfo }`, que o worker monta; as assinaturas de
  `checkDraft` e `replanDraft` ficam. `StoreInfo` entra na entrada pública do núcleo.
- `preview.ts`: `buildPreview`, `previewActions`, `previewFlip` e `previewElement` recebem o resultado de `preview` no lugar de `base`. Resolver a visão
  continua aqui e desenhar, no `view-pool`: o worker da base não fica preso a um desenho.
- `BaseContext` ganha `run(job, input): Promise<output>`, para as ferramentas do chat, que só têm o contexto.
- Erros com `status` e `extra` atravessam a mensagem inteiros (`PlainError`).

- [ ] **Step 1: testes de `plan-jobs.test.mjs`,** sem worker, sobre um retrato lido com `openStore`: `open` com delta válido devolve plano final;
  com rascunho de outra base, `E_GUI_DRAFT`; `edit` com `op: 'doc'` em base json, `status: 400` e o código de hoje; `check` com delta inválido, a mesma
  mensagem de `planOn`.
- [ ] **Step 2: testes de rota** em `plan-routes.test.mjs`, com `TEST_WORKER`:
  - "refazer o plano não chama o conector": depois de `ready`, `plan/open`, `plan/edit`, `plan/preview`, `plan/element` (base json, que não guarda documentação) e uma rodada
    de `plan` com `set_delta` e `plan_draft` deixam `calls(top)` igual;
  - `idleMs: 50`: abra a base, espere o worker sair, edite `model.json` por fora e peça `plan/open` antes da conferência periódica: o plano sai sobre o
    conteúdo novo, com o aviso `a base mudou desde este rascunho…`, e `catalog` já mostra o elemento novo (Review Focus 3).
- [ ] **Step 3: rode os dois.** Expected: FAIL (trabalhos inexistentes; `calls` com leituras a mais).
- [ ] **Step 4: implemente** e troque cada `ctx.store.read()` e cada `planOn/previewOn/showOn(ctx.store, …)` de `routes`, `tools`, `agent` e `preview`
  pelo trabalho correspondente. `needsBase` sai: abrir um rascunho vazio não lê nada. O teste "a base só é lida quando o rascunho tem algo a planejar"
  passa a contar com `calls(top)`.
- [ ] **Step 5: verifique.** `grep -n "store.read\|planOn\|previewOn\|showOn" apps/gui/server/plan/{routes,tools,agent,preview}.ts` só acha o que a Tarefa 5
  leva (apply, notas, `rebuild`). `npm run gui:test`: PASS. Commit `feat(gui): o plano é feito no worker, sobre o modelo em memória`.

### Task 5: Gravar no worker, e o contexto sem conector

**Files:** Modify `plan/jobs.ts`, `base-jobs.ts`, `base-host.ts`, `bases.ts`, `plan/routes.ts`, `app.ts`; Delete `plan/apply-worker.ts` · Test:
`plan-apply.test.mjs`, `base-host.test.mjs`

**Interfaces — Produces** (em `Jobs`):

```ts
/** O plano que não é mais o confirmado: vira o 409 `E_GUI_PLAN_CHANGED` de hoje, com o mesmo corpo. */
export interface Unconfirmed { draft: Draft; opsHash: string | null; questions: { key: string; class: string; question: string }[]; screenConflicts: ScreenConflict[]; warning?: string }
apply:      { input: { draft: unknown; confirm: string }; output: { refused: Unconfirmed; round?: undefined } | { round: WrittenRound; refused?: undefined } };
writeNotes: { input: { notes: Partial<Notes> }; output: { doc: string | null; docError?: { code?: string; message: string } } };
document:   { input: null; output: { doc: string } };
```

`WrittenRound` muda de `apply-worker.ts` para `plan/jobs.ts`; `ScreenConflict` é o tipo que `screenConflicts` já devolve.

- **`apply`, num trabalho só:** `refresh` → `open` → compara `draftOpsHash` com `confirm` → confere `outputs` → passo `{ step: 'check', state: 'done' }`
  → `applyAndDocument` com `onStep` → `refresh`. A rota abre o stream no passo `check`; recusa antes dele é erro HTTP, como hoje. Sem `stream`, a mesma
  chamada, sem escutar os passos. Se a releitura do fim falhar, a rodada volta gravada e a base aparece com o erro.
- **`rebuild(store: Pick<StoreView, 'locator'>, snapshot: { raw: RawModel; docs?: Docs }, build?, opts?)`** deixa de ler. Quem chama usa `registry.building`
  e, dentro dele, `run('docs')`, cujo `ctx` traz o `raw` do mesmo momento.
- **Queda gravando** (trabalhos `apply`, `writeNotes`, `document`), código `E_GUI_APPLY_WORKER`. Antes do passo `write`/`start`: `a gravação parou antes do
  fim (código N)`. Depois dele: `a gravação parou antes do fim (código N) e pode ter sido concluída; a base foi relida, confira antes de aplicar de novo`.
  Nos dois casos `base-host` põe um `refresh` na frente da fila.
- **`close()`** espera o trabalho em curso quando ele grava, inclusive o documento, e encerra o worker nos outros casos.
- **`BaseContext.store: StoreView`.** Saem `inTurn`, `readDocInTurn`, `exclusive`, a opção `applyWorker` (entra `baseWorker?: URL` em `startServer`) e todo
  conector desta thread.

- [ ] **Step 1: testes** em `plan-apply.test.mjs`, com `TEST_WORKER`:
  - "outra base responde durante carga, plano e gravação": duas bases, `delayMs: 2000` na primeira em todos os métodos; durante cada um dos três,
    `/api/bases` e `catalog` da segunda respondem em menos de 200 ms;
  - base editada por fora entre `plan/open` e `plan/apply`, sem conferência periódica: 409 `E_GUI_PLAN_CHANGED` com o rascunho novo, e nada gravado;
  - dois rascunhos feitos sobre a mesma versão e aplicados juntos, em json e em markdown: em elementos diferentes, os dois gravam e o histórico tem as duas
    rodadas; no mesmo elemento, o segundo recebe 409 `E_GUI_PLAN_CHANGED`;
  - `dieIn: 'apply'`: o stream termina em `error` com a segunda mensagem acima; `catalog` mostra o elemento gravado; um novo apply funciona;
  - `srv.close()` com `delayMs: 1000` em `apply`: quando a promise se resolve, `model.json` tem a mudança e não há temporário na pasta;
  - duas gravações seguidas com `outputs: ['diagrams']`: a página final é a da segunda rodada.
- [ ] **Step 2: rode.** Expected: FAIL (o worker de teste não é usado para gravar).
- [ ] **Step 3: implemente** e converta os testes que usavam `applyWorker`, `holdTurn` e `Object.create(ctx.store)` para `test-control.mjs`.
- [ ] **Step 4: a garantia do tipo.** Em `bases.ts`, uma verificação que não compila se a descrição ganhar um método:
  `type NoMethods<T> = { [K in keyof T]: T[K] extends (...args: never[]) => unknown ? never : T[K] }` com `StoreView` satisfazendo `NoMethods<StoreView>`.
  Confirme que `openStore` não aparece mais em `apps/gui/server` fora de `base-jobs.ts` e dos testes.
- [ ] **Step 5: verifique.** `npm run typecheck`, `npm run lint`, `npm run gui:test`, `node --test tests/core-boundary.test.mjs`. Expected: PASS. Commit
  `feat(gui): aplicar, notas e documento no worker da base; a thread que atende não tem conector`.

### Task 6: Primeira carga em segundo plano

**Files:** Modify `bases.ts`, `app.ts`, `scripts/cli.ts`, `apps/gui/web/src/{api.ts,App.tsx,Shell.tsx}`, `bench/servidor.mjs` · Test: `app.test.mjs`,
`App.test.tsx`, o teste do `serve` na raiz, `apps/gui/e2e/loading.test.mjs` (novo)

**Interfaces — Produces:**

- `BaseStatus` e `BaseInfo` (web): `{ id, name, ok: false, loading: true }` enquanto a primeira carga não termina, sem `error`.
- `registry.context(id): Promise<BaseContext>`: espera a primeira carga daquela base; depois dela, o mesmo que `get`. Toda rota de `app.ts` e
  `plan/routes.ts` usa `context`; `run` também espera.
- `GuiServer.ready: Promise<void>`: todas as bases carregadas ou com erro. `startServer` não a espera.

- [ ] **Step 1: testes do servidor,** com `delayMs: 1000` em `read` da base `lenta` e outra normal:
  - `startServer` se resolve e `/api/bases` responde em menos de 200 ms, com `loading: true` na lenta;
  - `catalog` da normal responde em menos de 200 ms; `catalog` da lenta, pedido junto, responde 200 depois da carga;
  - base que não abre: `catalog` pedido durante a carga recebe o erro da base, o mesmo de hoje;
  - `close()` durante a carga, com um pedido à espera: as duas promises terminam em menos de 1 s (Review Focus 5).
- [ ] **Step 2: testes do `serve`:** base inexistente → o endereço no stdout, o erro de hoje no stderr e código 1; `--config` com uma boa e uma ruim →
  continua no ar; `--config` só com ruins → código 1; SIGINT com gravação presa → o processo espera, e o segundo SIGINT sai com código 130 (Review Focus 4).
- [ ] **Step 3: testes da tela** em `App.test.tsx`: com `loading: true`, a tela mostra `Carregando a base…` e pergunta de novo a cada 1 s; quando a base
  fica pronta, abre sozinha, sem outra ação; se a primeira falha, abre a próxima que não falhou; se todas falham, `Nenhuma base disponível`; se a pessoa
  escolhe outra base já pronta enquanto espera, fica nela. No seletor, a base que carrega aparece desabilitada, com o título `Carregando…`.
- [ ] **Step 4: rode os três.** Expected: FAIL (`startServer` espera a carga).
- [ ] **Step 5: implemente.** A tela abre a primeira base da lista que não está com erro: se ela carrega, espera por ela em vez de pular para outra, para a
  mesma base abrir sempre. A pergunta periódica para quando nenhuma base está carregando. `serve` escreve o endereço e os avisos, abre o navegador com
  `--open` e então espera `srv.ready` para decidir se sai. `bench/servidor.mjs`: `await srv.ready` depois de subir (numa raiz antiga é `undefined`).
- [ ] **Step 6: e2e** `loading.test.mjs`: servidor com a base lenta (`delayMs: 1500`), a mensagem aparece e a página inicial abre sozinha. Rode com
  `--trace off`.
- [ ] **Step 7: verifique.** `npm run gui:test`, a suíte da raiz e o e2e inteiro. Expected: PASS. Commit
  `feat(gui): o servidor responde logo e as bases carregam em segundo plano`.

### Task 7: Medição 5, documentação e verificação

- [ ] **Step 1: medir.** `node bench/run.mjs --faixa grande --nivel 1 --repeticoes 3`, com `--excluir` em todos os gestos menos `editar-aplicar`, em json e
  markdown; o "antes" é `e505ed8` (`--raiz`). Registre tempo por etapa e pico de memória do servidor em `docs/desempenho/medicao-5.md`, no formato da
  medição 4 (json 3,48 s e 557 MB; markdown 22,1 s e 952 MB), com os dados em `medicao-5-antes.json` e `medicao-5.json`, e link no roadmap. Sem meta de tempo. O retrato passa a existir em duas threads:
  se a memória subir mais de 30%, diga o porquê no texto e no PR. Meça também a
  espera do último de dez planos simultâneos na mesma base e a memória com 20 bases pequenas; são a referência para decidir, depois, se vale ter mais de um
  worker de cálculo por base ou baratear o planejamento.
- [ ] **Step 2: textos.** `docs/GUI.md`: carga em segundo plano, quando uma mudança feita por fora aparece no plano, fechar durante uma gravação.
  `docs/modelo-de-ameacas.md` só se citar os workers que saíram. `CHANGELOG.md`, `[Não lançado]`: "Mudado" (a GUI não trava lendo, planejando ou gravando;
  abre a porta logo; saída do `serve`) e "Corrigido" (ordem das visões no gbrain; `gbrain-pack.yaml` refeito).
- [ ] **Step 3: verificação completa.** `npm run ci`, `npm run gui:test`, build e e2e da GUI, `node scripts/compat-v0.mjs --v0 <0.x>` e a saída da CLI nos
  245 comandos comparada com a de `e505ed8`. Expected: tudo verde e saída idêntica, fora bases com a `position` ou o `gbrain-pack.yaml` errados.
- [ ] **Step 4: roadmap.** `docs/superpowers/roadmap.md` e `P04-store-assincrono.md`: ciclo 3 implementado, P04 completo; próximo, P03. No PR:
  "archlens-ask: sem impacto". Commit `docs: medição 5 e carga em segundo plano`.

## Onde cada ponto do spec é coberto

| Spec | Tarefa |
|---|---|
| Um worker por base; um trabalho por vez, na ordem | 2 e 3 |
| Atualizar e documentação | 2 e 3 |
| Planejar sobre o retrato, sem reler | 4 |
| Aplicar num trabalho só; notas e documento | 5 |
| `store` só com a descrição, garantido pelo tipo | 5 |
| Queda, fechar durante a gravação, 10 minutos sem uso | 2 e 5 |
| Conferência dos arquivos na thread que atende | 3 |
| Primeira carga, `/api/bases`, tela, `serve` | 6 |
| Aceite: 200 ms com conector de 2 s | 5 (carga, plano, gravação) e 6 (primeira carga) |
| Aceite: refazer o plano não chama o conector; 409 com o plano novo | 4 e 5 |
| Medição 5, `docs/GUI.md` | 7 |
| Fora do spec, pedido em 2026-12-27: limite de workers; trabalhos separados entre conector e cálculo | 2 |
| Quatro pontos do PR #89 | 1 |
