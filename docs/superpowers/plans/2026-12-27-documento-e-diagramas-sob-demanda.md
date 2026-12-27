# P21: documento e diagramas sob demanda — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** aplicar passa a gravar só a base; o `ARCHITECTURE.md` e os diagramas salvos saem quando alguém pede, ou a cada gravação nas bases que optarem por isso.

**Architecture:** um módulo novo, `scripts/lib/outputs.ts`, lê a opção `outputs` do `archlens.json` e diz o estado dos arquivos salvos. A CLI, o `check` e o
servidor da GUI perguntam a ele, em vez de cada um decidir. A opção anda com `store` e `layout`, fora do modelo.

**Tech Stack:** o atual (TypeScript rodado pelo Node, `node:test`, React e Vitest na GUI). Nenhuma dependência nova.

**Spec:** [2026-12-27](../specs/2026-12-27-documento-e-diagramas-sob-demanda-design.md)

## Global Constraints

- Linha `next`, um PR. Trabalho na branch `claude/peaceful-brahmagupta-0mrwxf`.
- `outputs` aceita só `"document"` e `"diagrams"`; ausente ou `[]` é o padrão e não mantém nada em dia.
- `outputs` nunca entra em `raw`, em `contentVersion`, no histórico nem no `manifest.md` do gbrain.
- Opção inválida: gravar recusa antes de escrever (`E_STORE_CONFIG`); ler, consultar e abrir funcionam.
- O texto do `ARCHITECTURE.md` não muda (a 0.x o compara byte a byte).
- HTML: nada de script novo, `on*=` ou recurso externo; o embutido da GUI (`embed`) não muda.
- A GUI importa do núcleo só `scripts/lib/index.ts`; nome novo entra também em `tests/core-boundary.test.mjs`.
- Sem `@ts-nocheck`, `@ts-ignore` nem regra de lint rebaixada; nenhum teste pulado. Um teste que afirmava o comportamento antigo muda para o novo ou
  liga a opção; não se apaga.
- Mensagens da GUI sem caminho da máquina.

## Review Focus

1. **O arquivo salvo é grande** (o documento chega a 246 MB): descobrir a revisão lê só o começo do arquivo, sem travar o Aplicar. (Tarefa 3)
2. **`ARCHITECTURE.md` alheio ao lado da base:** aplicar funciona, não o cita e não o toca. (Tarefas 3 e 4)
3. **A geração falha depois de gravar:** a mensagem diz que a base foi gravada, e o arquivo antigo aparece como atrasado. (Tarefas 4, 5 e 6)
4. **A pessoa atualiza os arquivos e depois aceita as notas:** o documento volta a ficar para trás e o aviso reaparece; os diagramas, não. (Tarefas 5 e 6)
5. **Conversa antiga guardada no navegador,** de antes desta versão: continua abrindo, sem o botão. (Tarefa 6)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/outputs.ts` (novo) | a opção, a marca de origem e o estado dos arquivos salvos |
| `scripts/lib/store/{folder,markdown,convert}.ts` | preservar a opção |
| `scripts/lib/{render,build,doc}.ts` | origem nos HTML |
| `scripts/lib/apply-flow.ts`, `scripts/cli.ts` | gravar, gerar só o pedido, avisar, `check` |
| `apps/gui/server/plan/{routes,apply-worker}.ts` | passos conforme a opção e a rota de atualizar |
| `apps/gui/web/src/{api.ts,App.tsx}`, `plan/{PlanView,ApplyDialog,PlanChat}.tsx`, `plan/draftStore.ts` | passos, aviso e botão |

---

### Task 1: A opção `outputs`

**Files:** Create `scripts/lib/outputs.ts`, `tests/outputs.test.mjs`, `tests/fixtures/compat-v0/manifest-v1.json` · Modify `scripts/lib/store/folder.ts`,
`scripts/lib/store/markdown.ts`, `scripts/lib/store/convert.ts`, `scripts/compat-v0.mjs` · Test também `tests/gbrain-git.test.mjs`, `tests/gbrain-mcp.test.mjs`

**Interfaces — Produces:**
```ts
export type OutputName = 'document' | 'diagrams';
export const OUTPUT_NAMES: readonly OutputName[];
/** The outputs archlens.json of `dir` keeps up to date, in OUTPUT_NAMES order; [] without the manifest or the option. Throws E_STORE_CONFIG. */
export function readOutputs(dir: string): OutputName[];
```

- [ ] **Step 1: testes que falham** em `tests/outputs.test.mjs`, sobre uma cópia de `examples/loja-online` com `setOutputs(dir, valor)` como auxiliar que
  edita o `archlens.json`:
  - `readOutputs`: sem o campo → `[]`; `[]` → `[]`; `['diagrams','document','document']` → `['document','diagrams']`.
  - `readOutputs` inválido: para `'document'`, `['pdf']`, `[1]`, `{}` e `null`, `assert.throws(…, { code: 'E_STORE_CONFIG' })`, e a mensagem de `['pdf']` cita `pdf`.
  - com `['pdf']`, `openStore(resolveBase(dir)).read()` funciona.
  - "a opção não faz parte do conteúdo": ligar `['document']` mantém `store.version()`, e `store.read().raw.outputs === undefined`. Um plano final feito antes
    de ligar aplica sem `E_STORE_CONFLICT`. Em json e em markdown.
  - "gravar preserva a opção": depois de `store.apply(ops)`, o `archlens.json` tem o mesmo `outputs`. Em json, json com `layout` e markdown.
  - "convert preserva a opção": json → markdown → json.
- [ ] **Step 2: conversão pelo gbrain** (falham): em `tests/gbrain-git.test.mjs` e `tests/gbrain-mcp.test.mjs`, junto dos testes de convert que já existem:
  ida com `outputs: ['document']` → o `archlens.json` local o mantém e o `manifest.md` não contém `outputs`; volta para json e markdown → continua lá. Um
  `outputs` escrito no `manifest.md` (o que a 0.x deixa) não aparece em `read().raw`.
- [ ] **Step 3: rode** `node --test tests/outputs.test.mjs tests/gbrain-git.test.mjs tests/gbrain-mcp.test.mjs`. Expected: FAIL nos casos novos.
- [ ] **Step 4: implemente.** `loadFolder` e `readVaultFiles` tiram `outputs` do topo junto de `store` e `layout` e o levam em `ctx.outputs` (`unknown`, como
  escrito: um valor inválido volta igual). `folderContents` e `vaultFiles` o regravam a partir do contexto. A leitura do gbrain descarta o campo antes de
  montar o contexto. No `convert.ts`, os quatro pontos que reescrevem o `archlens.json` (linhas 84, 167, 236 e 306) copiam `outputs` do arquivo local atual.
- [ ] **Step 5: compatibilidade com a 0.x.** `tests/fixtures/compat-v0/manifest-v1.json` = `{ "outputs": ["document"] }`. Em `checkCompat`, depois do
  `write('v1', …)`, os campos dessa fixture entram no `archlens.json` da base. Em `tests/compat-v0.test.mjs`, confirme que `snapshot` da base inclui
  `archlens.json.outputs`, para a perda ser apontada.
- [ ] **Step 6: rode** os testes do Step 3, `tests/compat-v0.test.mjs`, `tests/store*.test.mjs`, `tests/markdown-store.test.mjs` e
  `node scripts/compat-v0.mjs --v0 <checkout da develop-v2>`. Expected: PASS e `✓ a 0.x lê e preserva a base gravada pela v1`.
- [ ] **Step 7: commit** `feat(base): opção outputs no archlens.json, preservada por todos os conectores`

### Task 2: Origem nos HTML

**Files:** Modify `scripts/lib/outputs.ts`, `scripts/lib/doc.ts`, `scripts/lib/render.ts`, `scripts/lib/build.ts` · Test `tests/outputs.test.mjs`,
`tests/render.test.mjs`, `tests/render-csp.test.mjs`

**Interfaces — Produces:**
```ts
// doc.ts: the numbers of the document's header, also used by generateDoc (its text does not change)
export function revisionOf(raw: RawModel): { revision: number; updated?: string };
// outputs.ts
/** Hash of what a diagram page depends on: model, views, history and node docs; not the notes. */
export function pageVersion(base: { raw: RawModel; docs?: Docs }): string;
// render.ts: new option of renderHtml, ignored with embed or preview
source?: { revision: number; updated?: string; version: string };
```

- [ ] **Step 1: testes que falham.**
  - `pageVersion`: muda com elemento, visão, rodada do histórico e documentação de nó; não muda com nota nem com a ordem dos elementos; `docs` ausente e
    `docs: {}` dão o mesmo valor.
  - `renderHtml` com `source: { revision: 12, updated: '2026-12-27', version: 'sha256:abc' }`: o cabeçalho contém `revisão 12 · 2026-12-27`, e a página,
    `<meta name="archlens-source" content="revision=12 version=sha256:abc">` logo depois do `<meta charset>`. Sem `updated`: `revisão 0`, sem data. Com
    `embed: true` ou com `preview`: nenhum dos dois.
  - `renderViews` da loja-online sem prévia leva a origem da base; com prévia, não.
  - `render-csp.test.mjs`: a página com origem abre sem violação de CSP.
- [ ] **Step 2: rode** os três arquivos. Expected: FAIL nos casos novos.
- [ ] **Step 3: implemente.** `renderViews` monta `source` com `revisionOf(raw)` e `pageVersion({ raw, docs })` quando não há prévia. `pageVersion` usa
  `contentVersion({ raw, notes: {} })` mais `canonicalJson(docs ?? {})`. Os valores passam por `esc`.
- [ ] **Step 4: rode** `node --test tests/outputs.test.mjs tests/render.test.mjs tests/render-csp.test.mjs tests/doc.test.mjs tests/examples.test.mjs`.
  Expected: PASS, sem mudança no `ARCHITECTURE.md` dos exemplos.
- [ ] **Step 5: commit** `feat(html): páginas salvas mostram a revisão e a data da base`

### Task 3: Estado dos arquivos salvos e `check`

**Files:** Modify `scripts/lib/outputs.ts`, `scripts/lib/build.ts` (exporta `diagramsPath`), `scripts/cli.ts` (`check`) · Test `tests/outputs.test.mjs`, `tests/cli.test.mjs`

**Interfaces — Consumes:** `readOutputs`, `pageVersion`. **Produces:**
```ts
// build.ts: <base>/diagrams/architecture.html, where buildDiagrams writes by default
export function diagramsPath(locator: Locator): string;
// outputs.ts
/** A saved file: `revision` null when it does not say (a page made before this version). */
export interface SavedFile { output: OutputName; path: string; revision: number | null }
/** The saved files that exist, in OUTPUT_NAMES order. A document this base does not own is left out. */
export function savedFiles(store: Pick<Connector, 'locator'>): SavedFile[];
export interface OutputState extends Omit<SavedFile, 'revision'> { revision: number | null; kept: boolean; missing: boolean; current: boolean }
/** Each output kept or existing, compared with the base: the document by its text, the diagrams by their mark. */
export function outputStates(store: Connector, base: Snapshot): OutputState[];
```

- [ ] **Step 1: testes que falham.**
  - `savedFiles`: sem arquivos → `[]`; com os dois → documento com a revisão do cabeçalho e diagrama com a da `<meta>`; HTML sem marca → `revision: null`;
    `ARCHITECTURE.md` sem `source:` → fora da lista. Um documento com 50 MB acrescentados ao fim volta com a revisão certa, e o teste confere que só o começo
    foi lido (passe a leitura do começo por uma função `head(path, bytes = 65536)` exportada e afirme o tamanho devolvido).
  - CLI `check`, uma linha por célula da tabela do spec:

| `outputs` | Arquivo | Código | Saída |
|---|---|---|---|
| ausente | sem documento | 0 | `✓` |
| ausente | documento diferente | 0 | `aviso`, com `archlens doc` |
| ausente | HTML com marca antiga | 0 | `aviso`, com `archlens build` |
| `["document"]` | falta ou difere | 1 | `✗` |
| `["diagrams"]` | falta, sem marca ou marca antiga | 1 | `✗`, com `archlens build` |
| os dois | em dia | 0 | `✓` |
| `["pdf"]` | qualquer | 1 | `ERRO`, com `pdf` |

  - `check` numa base markdown com `["diagrams"]`: editar o texto de um nó direto na página falha; editar uma nota não falha.
  - `check --json`: mantém `ok`, `errors` e `stale`; `behind` traz `{ output, path, revision, kept, missing }` de cada estado não `current`.
- [ ] **Step 2: rode** `node --test tests/outputs.test.mjs tests/cli.test.mjs`. Expected: FAIL nos casos novos.
- [ ] **Step 3: implemente.** A comparação do documento ignora CRLF, como hoje. `check` chama `outputStates` só se o modelo não tem erros. O teste antigo que exige
  falha sem documento passa a ligar `["document"]`.
- [ ] **Step 4: rode de novo.** Expected: PASS.
- [ ] **Step 5: commit** `feat(check): confere só os arquivos que a base mantém e avisa dos outros`

### Task 4: Aplicar, notas e convert na CLI

**Files:** Modify `scripts/lib/apply-flow.ts`, `scripts/cli.ts`, `scripts/lib/index.ts` · Test `tests/apply-flow.test.mjs`, `tests/cli.test.mjs`,
`tests/gbrain-mcp.test.mjs`, `tests/core-boundary.test.mjs`

**Interfaces — Consumes:** `readOutputs`, `savedFiles`, `outputStates`. **Produces:**
```ts
export type Documented = { entry: null; … } | {
  entry: RawChangelogEntry; preserved: string[]; commit?: string;
  outputs: OutputName[];          // what the base keeps, read before the write
  doc: string | null;             // null: not kept, or failed (docError)
  docError?: unknown };
export function applyAndDocument(store, plan, { onStep }?): Documented;   // same name; the "doc" step only when kept
export function writeNotes(store, notes): { doc: string | null; docError?: unknown };
export function refreshDocument(store: Connector): string;                // today's documentStored, exported
/** The saved files a write left behind: those that exist minus `fresh`; `by: 'notes'` never lists the diagrams. */
export function behindAfter(store: Pick<Connector, 'locator'>, fresh: OutputName[], by?: 'base' | 'notes'): SavedFile[];
```
A fronteira ganha, por nome: `readOutputs`, `savedFiles`, `behindAfter`, `refreshDocument` e os tipos `OutputName` e `SavedFile`.

- [ ] **Step 1: testes que falham em `apply-flow`.**
  - sem a opção: `doc === null`, sem `docError`, `outputs` vazio, `ARCHITECTURE.md` com os mesmos bytes, passos só `write`.
  - com `['document']`: o de hoje. Os testes atuais que esperam o documento passam a ligar a opção.
  - documento alheio: sem a opção, aplica e não o toca; com `['document']`, `E_STORE_DOC_FOREIGN` com a base intocada.
  - `['pdf']`: `E_STORE_CONFIG` com a base intocada (`snapshot` igual); plano sem mudanças não recusa.
  - `behindAfter`: os que existem menos os gerados; `by: 'notes'` só o documento.
  - `writeNotes` sem a opção não escreve o documento; com a opção e falha ao gerar, devolve `docError` com a nota gravada.
- [ ] **Step 2: testes que falham na CLI** (`apply`, `merge --apply` e `apply --receipts` no modo MCP):
  - sem a opção: nada fora de `architecture/` muda e `diagrams/` fica igual; a saída traz
    ```
      ficaram para trás: ARCHITECTURE.md (revisão 1), architecture/diagrams/architecture.html (revisão desconhecida)
      para atualizar: archlens build architecture
    ```
    Só o documento atrasado → `archlens doc architecture`. Sem arquivos salvos → nenhuma das duas linhas. O commit sugerido cita só `architecture`.
  - `["document","diagrams"]`: os dois iguais, byte a byte, aos de `archlens build` na mesma base; sem Chromium (`PLAYWRIGHT_BROWSERS_PATH` vazio), código 0
    com o aviso de checagem pulada.
  - diagramas com alerta de legibilidade: código 0.
  - falha ao gerar (`diagrams` é um arquivo, não uma pasta): código 1, `a base foi gravada` e `archlens build architecture` na mensagem, e a rodada no histórico.
  - `store convert` json → markdown sem a opção: o documento não muda.
- [ ] **Step 3: rode** os quatro arquivos. Expected: FAIL nos casos novos.
- [ ] **Step 4: implemente.** `assertDocOwned` antes de gravar só com `"document"`. `afterApply` vira `async` e imprime nesta ordem: base gravada, textos
  preservados, documento, diagramas (por `buildDiagrams` e a tabela de `deliver`), atrasados, commit. No MCP, a opção é validada antes de cada pedido de
  gravação. No `store convert`, o que está atrasado sai de `outputStates`, porque converter pode não mudar o que o arquivo mostra. `doc`, `build` e
  `migrate` não mudam.
- [ ] **Step 5: rode** `npm test` e `npm run typecheck`. Expected: PASS. A suíte do servidor da GUI pode falhar aqui nos casos que esperam o documento; a
  Tarefa 5 a fecha.
- [ ] **Step 6: commit** `feat(apply): grava só a base; documento e diagramas conforme a opção`

### Task 5: Servidor da GUI

**Files:** Modify `apps/gui/server/plan/routes.ts`, `apps/gui/server/plan/apply-worker.ts`, `apps/gui/server/app.ts` · Test `apps/gui/server/plan-apply.test.mjs`

**Interfaces — Consumes:** as da Tarefa 4. **Produces (JSON para o navegador):**
```ts
interface Behind { output: 'document' | 'diagrams'; name: string; revision: number | null }  // name: relative to the folder that holds the base
// POST /plan/apply: { entry, doc: string | { error } | null, build: Rebuilt | null, behind: Behind[], preserved, notesDraftNeeded, commit? }
// POST /plan/notes: { doc: string | { error } | null, behind: Behind[] }
// POST /plan/outputs, body {}: NDJSON with step (doc, views), check, then { type: 'result', doc, build, behind } or { type: 'error', error, code? }
// ApplyJob: { path: string; plan?: Plan }   without plan: only refreshDocument
```

- [ ] **Step 1: testes que falham.** `lojaCopy()` ganha `{ outputs }`.
  - stream sem a opção: `['check done', 'write start', 'write done', 'result']`; `doc` e `build` nulos; `behind` com `ARCHITECTURE.md` e
    `architecture/diagrams/architecture.html`; os dois arquivos intocados.
  - stream com os dois: a sequência de hoje e `behind: []`. Só `["diagrams"]`: sem os passos `doc`.
  - o mesmo sem `stream`.
  - aplicar funciona com `withoutChromium` e sem a opção. `GET /api/info` não traz mais `plan.build`.
  - `["pdf"]`: 409 `E_STORE_CONFIG`, base intocada, mensagem `a opção "outputs" do archlens.json desta base é inválida; corrija-a antes de gravar`.
  - notas sem a opção: `{ doc: null, behind: [documento] }`; com `["document"]`: `{ doc: 'ARCHITECTURE.md', behind: [] }`.
  - `/plan/outputs`: atualiza só os que existem (sem o documento, ele não é criado), termina com `behind: []`, não muda `store.version()`; sem arquivos salvos,
    `result` com `doc` e `build` nulos.
  - `/plan/outputs` com `diagrams/architecture.html` que não pode ser escrito: `build.error` sem caminho, `behind` com os diagramas; com documento que falha,
    `doc.error`, e os diagramas ainda são tentados.
  - `/plan/outputs`: base MCP → 409 `E_GUI_PLAN_MCP`; sem o modo de planejar → 404; dois pedidos juntos rodam um depois do outro (`registry.inTurn`) e
    terminam bem; campos no corpo são ignorados.
  - o servidor responde a `/catalog` enquanto o documento é gerado (o teste "a gravação roda fora da thread principal" é o modelo).
- [ ] **Step 2: rode** `npm --prefix apps/gui run test:server`. Expected: FAIL nos casos novos.
- [ ] **Step 3: implemente.** A opção é lida e validada no mesmo turno do plano, antes de abrir o fluxo. `rebuild` só roda com `"diagrams"`. `behind` sai de
  `behindAfter` com o que de fato foi gerado: uma geração que falhou deixa o arquivo na lista. A rota nova entra na mesma tabela das outras, logo herda as
  proteções delas; o que atualizar vem de `savedFiles`, nunca do corpo. `E_STORE_CONFIG` entra em `REFUSALS`. Remova `canBuild` de `app.ts`.
- [ ] **Step 4: rode de novo,** com `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: commit** `feat(gui): aplicar segue a opção da base; rota para atualizar os arquivos salvos`

### Task 6: Tela do Aplicar

**Files:** Modify `apps/gui/web/src/api.ts`, `App.tsx`, `plan/PlanView.tsx`, `plan/ApplyDialog.tsx`, `plan/PlanChat.tsx`, `plan/draftStore.ts` · Test
`plan/ApplyDialog.test.tsx`, `plan/PlanChat.test.tsx`, `plan/draftStore.test.ts`, `apps/gui/e2e/plan.test.mjs`

**Interfaces — Consumes:** o JSON da Tarefa 5. **Produces:**
```ts
// api.ts
export const planRefresh = (base: string, onEvent: (e: RefreshEvent) => void, signal: AbortSignal) => …;   // POST plan/outputs
// draftStore.ts, ChatMsg
behind?: Behind[];   // the message offers "Atualizar arquivos salvos"; dropped once they are up to date
// ApplyDialogProps
title?: string; behind?: Behind[]; onRefresh?: () => void;
// PlanChatProps
onRefresh?: (msg: ChatMsg) => void;
```

- [ ] **Step 1: testes que falham** (Vitest).
  - a lista começa com conferir e gravar; `doc` e `views` entram quando o evento `start` deles chega.
  - no fim com `behind`: `Ficaram para trás: ARCHITECTURE.md (revisão 11), architecture/diagrams/architecture.html (revisão desconhecida)` e os botões
    **Atualizar arquivos salvos** e **Fechar**. Sem `behind`: só **Fechar**.
  - **Atualizar**: título `Atualizando os arquivos salvos`, passos com `k de n`, relatório de legibilidade no fim, botão some. Falha: `A base continua
    gravada`, e o botão volta.
  - **Fechar** depois de atualizar ainda pede as notas ao chat, uma vez; atualizar pelo botão da conversa e fechar não pede.
  - a conversa: `Plano aplicado: base gravada.`, a linha dos atrasados e o botão; ele fica desligado durante uma rodada e some quando os arquivos ficam em dia.
  - notas aceitas com `behind`: `Notas gravadas.` mais o aviso e o botão; com o documento gerado, a frase de hoje.
  - **Aplicar** habilitado sem Chromium (o teste de `canBuild={false}` vira este).
  - `draftStore`: conversa salva sem `behind` abre; com `behind` malformado, abre sem o botão.
- [ ] **Step 2: rode** `npm --prefix apps/gui run test:web`. Expected: FAIL nos casos novos.
- [ ] **Step 3: implemente.** Um só estado de `ApplyRun` serve às duas operações, com `kind: 'apply' | 'refresh'`; ao atualizar depois de aplicar, o resultado do
  apply é mantido, e só `doc`, `build` e `behind` mudam. Remova `canBuild` e `NO_CHROMIUM` do front. O texto "Relatório de qualidade" só aparece quando houve `build`.
- [ ] **Step 4: e2e** em `e2e/plan.test.mjs`, depois do passo 5: a base do teste não tem a opção, então o aviso aparece e os arquivos seguem iguais; o catálogo e o
  diagrama já mostram `Sistema Novo Zeta`; **Atualizar arquivos salvos** deixa os dois com a revisão nova, e o aviso some.
- [ ] **Step 5: rode** `npm run gui:test`, `npm --prefix apps/gui run typecheck` e `npm --prefix apps/gui run test:e2e -- --trace off`. Expected: PASS. O e2e
  "foco visível" (smoke 12) falha só no contêiner de desenvolvimento e passa no CI; registre se ocorrer.
- [ ] **Step 6: olhe** a janela no fim do Aplicar e a mensagem na conversa por captura de tela, nos temas claro e escuro.
- [ ] **Step 7: commit** `feat(gui): aviso de arquivos atrasados e botão para atualizá-los`

### Task 7: Textos, skills e exemplos

**Files:** Modify `skills/archlens-apply/SKILL.md`, `skills/archlens-plan/SKILL.md`, `references/{base,knowledge-doc,merge}.md`, `docs/{GUIA,GUI}.md`, `README.md`,
ajuda em `scripts/cli.ts`, `CHANGELOG.md`, `examples/*` · Test `tests/examples.test.mjs`, `tests/skills.test.mjs`

- [ ] **Step 1: teste que falha:** em `tests/examples.test.mjs`, cada exemplo tem `readOutputs(dir)` igual a `['document']`, e a marca do HTML salvo é igual a
  `pageVersion(store.read())`.
- [ ] **Step 2: exemplos.** Ligue `"outputs": ["document"]` nos quatro e rode `archlens build` em cada um. No diff dos HTML só pode mudar a origem (cabeçalho e
  `<meta>`); os `ARCHITECTURE.md` não mudam. Descarte prévias e screenshots que aparecerem. Rode o teste. Expected: PASS.
- [ ] **Step 3: archlens-apply.** Fluxo: Confira, Aplique, Atualize ou gere (**pergunte**, citando o que a CLI diz que ficou para trás), Leia o relatório quando
  gerar diagramas, Escreva a interpretação, Entregue. Tabela "Outras tarefas": linha para manter em dia, com o `outputs` e a edição do `archlens.json`. Ajuste
  a `description`, a linha do `check` e a da edição direta no markdown.
- [ ] **Step 4: demais textos.** Em todo lugar que diz que aplicar regenera o documento ou os diagramas (`grep -rn "regener\|archlens build\|archlens check"
  README.md docs/*.md references skills`), diga o comportamento novo. Em `knowledge-doc.md`, uma seção curta sobre `outputs`. No guia, "Manter o ARCHITECTURE.md
  em dia" começa pela opção e diz que o `check` do CI só falha com ela.
- [ ] **Step 5: `CHANGELOG`,** em "Mudado", com a linha para quem usa `check` no CI: `"outputs": ["document"]`.
- [ ] **Step 6: gerados:** `npm run cli-doc`, `npm run ask`, `npm --prefix apps/gui run prompt`. Se o archlens-ask não mudar além do gabarito, o PR diz
  "archlens-ask: sem impacto".
- [ ] **Step 7: rode** `npm run check-docs`, `npm run check-ask`, `npm run check-cli-doc`, `npm --prefix apps/gui run prompt:check` e `node --test
  tests/examples.test.mjs tests/skills.test.mjs`. Expected: PASS.
- [ ] **Step 8: commit** `docs: documento e diagramas sob demanda nas skills, guias e exemplos`

### Task 8: Medição e fechamento

**Files:** Create `docs/desempenho/medicao-4.md` · Modify `docs/superpowers/roadmap.md`, `docs/superpowers/roadmap-produto/P21-documento-e-diagramas-sob-demanda.md`

- [ ] **Step 1: meça** aplicar pela GUI na base grande sintética, em json e markdown, antes (`origin/next`) e depois, na mesma máquina, pelos passos do stream.
  Registre os dois números de cada passo e a máquina. Alvo do spec: perto de só conferir e gravar (28 s em markdown, 3,4 s em json na medição 2). Se não
  chegar, registre o que sobrou; não ajuste o alvo.
- [ ] **Step 2: rode** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run build`, `npm --prefix apps/gui run test:e2e -- --trace off` e
  `node scripts/compat-v0.mjs --v0 <checkout da develop-v2>`. Expected: tudo verde, com a ressalva do smoke 12 no contêiner.
- [ ] **Step 3: roadmap:** P21 como implementado, com links do spec, deste plano e da medição.
- [ ] **Step 4: commit** `docs(desempenho): aplicar sem documento nem diagramas`

## Onde cada teste de aceite do spec é provado

| Aceite | Tarefa | | Aceite | Tarefa |
|---|---|---|---|---|
| 1. sem a opção, nada fora da base | 4, 5 | | 6. `check` | 3 |
| 2. cada valor da opção | 4, 5 | | 7. convert e versão | 1 |
| 3. aviso | 3, 4 | | 8. 0.x preserva | 1 |
| 4. falha depois de gravar | 4, 5, 6 | | 9. e2e da GUI | 5, 6 |
| 5. opção inválida | 1, 4, 5 | | 10. CSP e e2e do diagrama | 2, 6 |
