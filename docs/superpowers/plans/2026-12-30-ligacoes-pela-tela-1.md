# Ligações pela tela, entrega 1 (ligar por clique e excluir): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ligar dois elementos escolhendo uma frase ("Checkout usa Pagamentos") e excluir uma ligação pela linha, sem modelo, com tudo no rascunho e desfazível em Mudanças.

**Architecture:** As ligações ficam numa camada própria do rascunho (`links`), aplicada sobre o delta depois de `composeDelta`. O servidor decide frases, tipos, sentidos e recusas. No diagrama entram só três mensagens (`line`, `pick`, `picked`); cartões, faixa e busca são da GUI, dentro do `useEditor` do P15-1.

**Tech Stack:** TypeScript direto no Node ≥ 22.18, React 18, vitest, `node --test`, Playwright já instalado. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-ligacoes-pela-tela-design.md`

**O que muda para quem usa:** "Ligar" no nó, no menu, na árvore e em Detalhes; clicar numa linha abre o cartão da GUI, com "Excluir". Arrastar é a entrega 2.

## Global Constraints

- Linha v1: branch a partir de `origin/next` (com o #110 incorporado); um PR para a `next`.
- Skills, CLI, `references/`, formato da base e do delta não mudam. Do núcleo só se exportam nomes; cada um entra em `tests/core-boundary.test.mjs`.
- `archlens-draft` continua `1.0`; `links` é opcional. Rascunho sem `links` se comporta como hoje, byte a byte no `opsHash`.
- Nenhuma edição chama o modelo. Nada do rascunho vai para log, registro ou telemetria.
- Iframe sem `allow-same-origin`; nada de `on*=` nem recurso externo. Mensagens só com identificadores e números, validadas nos dois lados. O HTML exportado não muda de aparência nem de comportamento. Mudou `scripts/lib/render/client/`: `npm run client`.
- Nenhuma regra de modelagem na tela.
- Sem permissão de planejar, ou sem planejamento, não há "Ligar" nem "Excluir"; a explicação da linha continua.
- `App.tsx` até 350 linhas (está no limite: o que entrar vai para `useEditor` ou um hook novo); os outros de `web/src` até 500.
- Textos em português; comentários em inglês. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e` (este sozinho).

## Decisões deste plano

1. **`access` é um tipo só para a repetição:** quem já lê não ganha uma segunda ligação "grava" pela tela; a recusa diz que mudar é pelo chat.
2. **O que o chat já propunha quando a pessoa excluiu ou ligou** fica na própria entrada (`seen`), não em `kept`, que é por elemento.
3. **Religar o excluído desfaz a exclusão e a ligação volta como estava;** a descrição digitada no cartão não é aplicada, e a tela o diz.
4. **Passo de visão e paralelas:** o id de uma paralela sem id próprio (`#2`, `#3`) muda quando sai uma anterior. Por isso a recusa vale também se o passo cita uma paralela **posterior** à excluída.
5. **Rota a mais, `plan/line`:** a tela só tem ids das relações de uma linha; esta devolve as frases e os dados de cada uma. O impacto vem na mesma resposta, e `plan/unlink-impact` do spec deixa de existir.
6. **No lado gravado do lado a lado e no mapa resumido,** o cartão da linha só explica.

## Review Focus

1. **A base muda com o rascunho aberto e as paralelas trocam de posição:** exclui a certa ou nenhuma. (Tarefa 3)
2. **Clicar em "Excluir" depois de outra aba mudar o rascunho:** a seleção mostrada já não vale; pede para conferir de novo. (Tarefa 9)
3. **Modo de ligar aberto e o chat começa, a base muda, a origem é excluída ou a visão falha:** o modo espera ou encerra com motivo, sem travar os cliques do diagrama. (Tarefa 8)
4. **Dois cliques rápidos em "Ligar" ou Enter segurado:** uma ligação só, sem erro de "já existe". (Tarefa 7)
5. **Nomes longos ou iguais na busca e no cartão:** os homônimos se distinguem pelo tipo e lugar; o cartão não estoura. (Tarefas 7 e 8)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/plan/phrases.ts` (novo) | Frases por par, tipos aceitos, explicação |
| `apps/gui/server/plan/links.ts` (novo) | A camada: forma, validação, reencontro, composição, conflitos |
| `apps/gui/server/plan/link-edits.ts` (novo) | `link`, `unlink`, `undo-link`, respostas de conflito |
| `server/plan/{draft,reach,change,create,jobs,routes,preview,agent,after,tools,opened}.ts` | Levar a camada |
| `scripts/lib/render/messages.ts`, `client/{bridge,zoom,box,trace}.ts`, `client/pick.ts` (novo) | Mensagens e modo de escolha |
| `web/src/edit/LinkCard.tsx`, `LinkStrip.tsx`, `LineCard.tsx`, `useLinking.ts`, `useLine.ts` (novos) | Cartões, faixa e estados |
| `web/src/edit/{NodeBar,useEditor,useTreeEdit,place}.ts(x)`, `ArchTree.tsx`, `Details.tsx`, `center/{Compare,useBridge}` | Entradas |
| `web/src/plan/{DeltaPanel,ScreenConflictDialog}.tsx` | Desfazer e conflitos |

Rodar: servidor, `node --test server/<arquivo>.test.mjs` em `apps/gui`; tela, `npx vitest run <arquivo>` em `apps/gui`; cliente, `node --test tests/client-*.test.mjs` na raiz.

---

### Task 1: as frases

**Files:**
- Create: `apps/gui/server/plan/phrases.ts`; Test: `apps/gui/server/phrases.test.mjs`
- Modify: `scripts/lib/index.ts` (exportar `checkRelationship`, `RELATIONSHIP_TYPES`, `canonicalRelationship`), `tests/core-boundary.test.mjs`

**Interfaces — Produces:**

```ts
export type AccessType = 'read' | 'write' | 'readwrite';
/** `from`/`to`: as it will be written, which may be the other way round. */
export interface LinkChoice { type: RelationshipType; accessType?: AccessType; from: string; to: string; phrase: string; sentence: string; impact: string; rare?: true }
export interface LinkEnd { id: string; name: string; type: ElementType }
export const PHRASES_MAX = 5;
export function phrasesFor(from: LinkEnd, to: LinkEnd): LinkChoice[];   // clean ones, in order; the first is the default
export function allChoices(from: LinkEnd, to: LinkEnd): LinkChoice[];   // every accepted type, both ways; access once per accessType
```

- [ ] **Step 1: testes**
  - `todo par de tipos`: para cada par de `ELEMENT_TYPES` sem `grouping`, `phrasesFor` devolve de 1 a 5; cada uma dá `null` em `checkRelationship(type, tipo de from, tipo de to)`; nenhuma repetida; `allChoices` não traz nada com `level: 'error'`, e `rare` está exatamente nas com `warning`.
  - `usa não se inverte`: `phrasesFor(checkout, pagamentos)[0]` (dois `application-component`) é `{ phrase: 'usa', type: 'serving', from: 'pagamentos', to: 'checkout' }`, com `sentence` igual à de `explainEdge` e `impact` `'Se Pagamentos falhar, há impacto em Checkout.'`.
  - `a tabela do spec`: uma asserção por linha, com a lista de `phrase` na ordem: componente→data-object `['lê','grava','lê e grava']` (`read`, `write`, `readwrite`); data-object→componente `['é lido por','é gravado por']`; data-object→data-object `['realiza','faz parte de','tem relação com']`; node→componente `['hospeda','é usado por']`; componente→node `['roda em','usa']`; componente→application-function `['executa','usa','é usado por']`; o inverso `['é executado por','usa','é usado por']`; componente→business-process `['é usado por','realiza','envia dados para']`; componente→goal `['atende a','influencia']`; goal→componente `['é atendido por','influencia']`; componente→componente `['usa','é usado por','envia dados para','dispara']`; resource→product `['tem relação com']`.
  - `sentido de cada frase`: "usa", "roda em", "é atendido por" e "é executado por" dão `supportDirection` com o **destino** apoiando a origem; "é usado por", "hospeda", "executa" e "atende a", o contrário.
- [ ] **Step 2:** rodar; Expected: FAIL, módulo inexistente.
- [ ] **Step 3:** implementar. A tabela é uma lista `{ when(from, to), phrases }` por `aspect` e `layer`; vale a primeira que serve, na ordem do spec, com motivação e dado antes das de camada. `sentence` e `impact` saem de `explainEdge`.
- [ ] **Step 4:** rodar os dois testes; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): frases para ligar dois elementos`.

### Task 2: a camada no rascunho

**Files:**
- Create: `apps/gui/server/plan/links.ts`; Test: `apps/gui/server/links.test.mjs`
- Modify: `draft.ts` (`FIELDS`, `Draft`, `checkDraft`), `jobs.ts` (`PreviewDraft`, `draftBytes` já conta), `opened.ts`, `after.ts`, `agent.ts` (`hasChanges`), `tools.ts:182`, `web/src/plan/draftStore.ts:123`, `web/src/draft/session.ts:65`

**Interfaces — Produces:**

```ts
export interface NewLink { from: string; to: string; type: RelationshipType; accessType?: AccessType; description?: string; technology?: string; /** What the chat proposed for the same one, already answered. */ seen?: string[] }
export interface CutLink { /** In the base; without it, only the chat proposed it. */ id?: string; from: string; to: string; type: RelationshipType; description?: string; technology?: string; seen?: string[] }
export interface Links { add: NewLink[]; remove: CutLink[] }
export const NO_LINKS: Links;
export const LINKS_MAX = 2000;
export const linkKey = (l: { from: string; type: string; to: string }) => string;       // JSON of the three
export function checkLinks(v: unknown): Links;                                          // absent → NO_LINKS; throws E_GUI_DRAFT
/** The screen or the chat proposes something. */
export function isTouched(draft: Pick<Draft, 'delta' | 'edits' | 'links'>): boolean;    // in draft.ts
```

- [ ] **Step 1: testes** — `checkLinks` recusa, cada um com `code: 'E_GUI_DRAFT'`: não objeto, campo desconhecido em `links` e em cada entrada, tipo fora de `RELATIONSHIP_TYPES`, `accessType` fora de `access`, ponta vazia, chave repetida em `add`, texto que não é texto, `seen` que não é lista de textos, mais de `LINKS_MAX`. `rascunho sem links abre igual`: `draft-compat.test.mjs` continua verde e o `opsHash` dos rascunhos de `tests/fixtures/drafts-v0.json` não muda. `só com ligação há o que planejar`: rascunho com `delta: null`, `edits: {}` e uma ligação dá `isTouched === true`, e `checkDraft` aceita um `plan` com ele.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar, trocando cada `delta || Object.keys(edits).length` do servidor por `isTouched`. Na tela, a mesma conta em `draftStore.ts` e `links` na lista de `session.ts` (senão a visão não se refaz).
- [ ] **Step 4:** rodar `links`, `draft`, `draft-compat`, `plan-opened`, `plan-after` e, na tela, `draftStore` e `session`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): ligações da tela no rascunho`.

### Task 3: composição, reencontro e respostas

**Files:** Modify `links.ts`, `draft.ts` (`replanDraft`), `reach.ts`; Test: `links.test.mjs`, `draft.test.mjs`

**Interfaces — Produces:**

```ts
/** What a relationship of the chat reads as, by the ids of the scene; null when its type is unknown. */
export function chatLink(scene: Scene, r: DeltaRelationship): { from: string; to: string; type: RelationshipType; accessType?: AccessType } | null;
export interface LinksReached {
  /** Into the delta. */ add: NewLink[]; /** Ids of the base to remove. */ cut: string[];
  /** Relationships of the chat left out, by position. */ drop: ReadonlySet<number>;
  /** What is left of the layer: the cuts of what the base no longer has go. */ links: Links;
  conflicts: ScreenConflict[];
}
export function reachLinks(links: Links, delta: Delta | null, reached: Reached, views: ViewSpec[]): LinksReached;
export function composeLinks(delta: Delta | null, l: LinksReached): Delta | null;   // nothing to do: `delta` itself
```

Regras que o código não mostra:
- **Reencontro de um corte com `id`:** (1) a do mesmo id, tipo e pontas, se também tem a mesma descrição e tecnologia; (2) senão, a única com pontas, tipo, descrição e tecnologia iguais que outro corte não tomou; (3) senão, a do mesmo tipo e pontas, se for a única; (4) senão, sai da camada.
- **Suspensas:** ligação com ponta em `composition.removed`, `skip` ou `strip` fica na camada e fora do delta; corte com ponta em `removed` também, sem op.
- **Chat:** uma relação do chat com a chave de uma `add` sai do delta (entra a da tela, com o que o chat disse e a tela não). Uma com a chave de um corte sem `id`, e a descrição igual, sai. Op `remove` do chat para o mesmo id sai, porque a da tela a substitui.
- **Resposta:** ops de `cut` recebem `yes` como as de `roots` (`given` em `replanDraft` e `screenAnswers`), pelo alvo e nunca pela chave.
- `composeLinks` roda depois de `composeDelta`; `EMPTY_DELTA` vale também quando só há ligações.

- [ ] **Step 1: testes** (cada um planeja com `replanDraft` sobre uma base mínima e confere `plan.items` e `opsHash`):
  - `ligação nova é gravada com a fonte da tela`: item `new`, e o apply grava `{ from:'pagamentos', to:'checkout', type:'serving', sources:[{ kind:'prompt', ref:'gui' }] }`.
  - `excluir não deixa pergunta`: plano final; e uma segunda exclusão, do chat, continua com `resolution: null`.
  - `paralelas`: base com duas `a serving b` sem id (descrições "x" e "y"); corte da segunda; a base troca a ordem; o plano remove a de descrição "y". Com a "y" já apagada por outra pessoa, o corte some e nada é removido. Com a "y" renomeada para "z", idem.
  - `uma só, com a descrição mudada na base`: o corte continua valendo.
  - `ponta excluída`: a ligação sai do delta e volta ao desfazer a exclusão; corte + exclusão da ponta dá uma op `remove` só, sem `E_UNKNOWN_REF`.
  - `chat e tela iguais`: o chat escreve `{ from:'checkout', to:'pagamentos', type:'uses' }`; a tela liga `serving` pagamentos→checkout: uma relação.
  - `só exclusão, sem delta do chat`: há plano.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `links`, `draft`, `edits`, `plan-apply`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): ligações e exclusões entram no plano`.

### Task 4: ligar, excluir e desfazer

**Files:**
- Create: `apps/gui/server/plan/link-edits.ts`; Test: `apps/gui/server/link-edits.test.mjs`
- Modify: `change.ts` (`changeDraft`, `moved`, `uncreate`, `isCited`, `isWayOut`), `create.ts` (`knownOf`), `jobs.ts` (`edit`, `impact`), `routes.ts` (`WITHOUT_ID`)

**Interfaces — Produces:**

```ts
/** A relationship as the screen shows it. `id`: the one of the base, when it is there. */
export interface LinkRef { id?: string; from: string; to: string; type: RelationshipType; description?: string; technology?: string }
// op 'link':      { from, to, type, accessType?, description?, technology? }
// op 'unlink':    { rels: LinkRef[] }          1 to 100, all or none
// op 'undo-link': { rel: LinkRef }             an addition or a cut of the screen; isWayOut
export function linkEdit(draft: Draft, edit: ScreenEdit, model: Model, views: ViewSpec[]): Changed;
/** Who cites it as a step, itself or a later parallel without an id of its own; null: nobody. */
export function citing(model: Model, views: ViewSpec[], id: string): { key: string; title: string } | null;
```

`Changed` ganha `restored?: true`. Mensagens fixas das recusas, todas `E_GUI_DRAFT`:

| Caso | Texto |
|---|---|
| Origem igual ao destino | `um elemento não se liga a ele mesmo` |
| Unidade | `uma unidade não recebe ligações: ligue quem está nela` |
| Repetida | `essa ligação já existe: <frase de explainEdge>` |
| `access` com outro acesso | `essa ligação já existe: <frase>. Para mudar o acesso, peça na Conversa` |
| Tipo recusado | a `hint` de `checkRelationship` |
| Relação que mudou desde o cartão | `essa ligação mudou desde que você abriu o cartão: confira de novo` |
| Citada como passo | `a visão "<título>" usa essa ligação como passo; mude a visão pela Conversa antes de excluir` |
| Ponta em exclusão | a de `assertEditable`, já existente |

- [ ] **Step 1: testes** — cada linha da tabela; e: `repetida` vale contra a base, o chat e a tela, e a relação existente sai idêntica (descrição, tecnologia, fontes); `ligação contrária do mesmo tipo é aceita`; `religar o excluído` tira o corte e devolve `restored: true`; `excluir a que a tela criou` só tira de `add`; `excluir a que só o chat propôs` cria corte sem `id`; `unlink de duas com uma inválida` não muda nada; `desfazer um corte` reabre a pergunta do chat sobre a mesma relação (`reopen(plan, id, ['remove'])`); `desfazer a criação de um elemento` leva suas ligações, e o `impact` dele já as conta; `renomear um criado que troca de id` leva a ligação junto; `citing` com passo no `#2` e corte da primeira paralela recusa; passo por `from`/`to` não recusa.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. As visões são as da base mais as do delta do chat.
- [ ] **Step 4:** rodar `link-edits`, `plan-change`, `create`, `plan-jobs`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): ligar, excluir e desfazer no rascunho`.

### Task 5: conflitos com o chat

**Files:** Modify `edits.ts` (tipo `ScreenConflict`), `links.ts`, `reach.ts`, `change.ts` (`resolve`), `agent.ts` (`screenEdits`); Test: `links.test.mjs`, `plan-agent.test.mjs`

**Interfaces — Produces:** em `ScreenConflict`, com `id` = origem e `field` = `link:<linkKey>` (único por ligação):

```ts
| { kind: 'link-removed'; id: string; field: string; name: string }                                   // the screen removed it, the chat proposes it
| { kind: 'link-differs'; id: string; field: string; name: string; part: 'description' | 'technology' | 'accessType'; mine: string | null; theirs: string }
| { kind: 'link-refused'; id: string; field: string; name: string; why: string }                      // only `theirs`: undo it
```

`name` é "Checkout → Pagamentos". Em `link-differs`, `field` termina em `:<part>`.

- [ ] **Step 1: testes**
  - Excluir uma relação que o chat já propunha: sem conflito. O chat a propõe **depois**, ou com outra descrição: `link-removed`. `mine` guarda a impressão em `seen` e não volta para a mesma proposta; `theirs` desfaz o corte.
  - Ligação dos dois com descrição diferente: `link-differs`; `theirs` adota o valor do chat; ligar por cima do que o chat já dizia não abre conflito. Só o chat com descrição: entra a dele, sem conflito.
  - O chat exclui uma ponta de uma ligação da tela, sem outra edição nela: `removed-there` com `touches: [{ what: 'link', … }]`; `mine` segura a exclusão do chat; `theirs` tira a ligação.
  - Tipo da ponta mudou na base e `checkRelationship` passa a recusar, ponta sumiu da base, ou uma visão nova cita o corte como passo: `link-refused`; `draftOpsHash` é `null` até resolver; o resto do plano não acusa erro por causa dela.
  - O texto para o chat traz `ligado na tela: Pagamentos serving Checkout` e `ligação excluída na tela: …`, dentro do bloco externo, como as outras edições.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `links`, `reach`, `plan-change`, `plan-agent`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): conflitos de ligação entre a tela e a conversa`.

### Task 6: as rotas e a lista de mudanças

**Files:** Modify `jobs.ts`, `routes.ts`, `preview.ts` (`deltaList`); Test: `plan-jobs.test.mjs`, `plan-routes.test.mjs`, `plan-screen.test.mjs`

**Interfaces — Produces:**

```ts
// POST …/plan/link { draft, from, to } → LinkOptions
export interface LinkOptions {
  from: Other; to: Other; phrases: LinkChoice[]; more: LinkChoice[];
  /** Sentences of what already links the two, either way, with the draft. */ now: { sentence: string; type: string; from: string; to: string }[];
  inside: 'from' | 'to' | null; refused?: string;
}
// POST …/plan/line { draft, rels: string[], path?: string[] } → LineRels        rels ≤ 200, path ≤ 20
export interface LineRel { ref: LinkRef; sentence: string; origin: 'base' | ChangeOrigin; /** It is on its way out already. */ leaving?: true; locked?: string }
export interface LineRels { rels: LineRel[]; /** For each, who would be left with no link if only it went. */ alone: Record<number, string[]> }
```

`rels` e `path` são da visão com o rascunho: os ids se resolvem no modelo da prévia (`opened.preview()`), e `ref.id` só vai quando a relação está na base, com o id de lá. `path` são os elementos da linha derivada, das pontas inclusive: vale a relação entre cada par seguido. `locked` é a mensagem de `citing`. `PreviewChange` de relação ganha `link?: LinkRef` quando a tela pode desfazer.

- [ ] **Step 1: testes** — as duas rotas pedem `planejar` (403 sem) e recusam corpo inválido com 400; `plan/link` não muda o rascunho nem o consumo; `now` traz a contrária; `inside` para container e seu sistema; `refused` para unidade. `plan/line`: linha C4 com três relações dá três; derivada com `path` de três elementos dá as duas do meio; relação criada na tela dá `origin: 'tela'` e sem `ref.id`; paralelas dão `ref.id` da base mesmo com a prévia numerada de outro jeito; `alone` traz o elemento cuja única relação é aquela. `deltaList`: ligação da tela `+`, origem `tela`, `link`; exclusão `−`, origem `tela`, `link`; a que só o chat propôs e a tela excluiu aparece como `−`; a do chat continua `chat` sem `link`; a levada pela exclusão de um elemento continua com `with` e sem `link`.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar; os dois trabalhos em `planJobs` (`link`, `line`), rodando no worker como `impact`.
- [ ] **Step 4:** rodar os três e `plan-browse`; Expected: PASS. Medir `plan/link` na base média: até 300 ms.
- [ ] **Step 5:** commit `feat(gui): opções de ligação e relações de uma linha`.

### Task 7: o cartão de ligar

**Files:**
- Modify: `web/src/api.ts` (tipos e `planLink`, `planLine`, ops de `ScreenEdit`)
- Create: `web/src/edit/LinkCard.tsx`; Test: `web/src/edit/LinkCard.test.tsx`

**Interfaces — Produces:**

```ts
export interface LinkCardProps {
  options: LinkOptions | null;          // null: on its way
  busy: boolean; wait?: string; error: string | null;
  onLink(op: { from: string; to: string; type: string; accessType?: AccessType; description?: string; technology?: string }): void;
  onCancel(): void; onDirty(d: boolean): void;
}
```

- [ ] **Step 1: testes** — a primeira frase marcada, com o foco nela; setas trocam (grupo de rádio nativo) e Enter envia `from`/`to` da escolha, não os do título; "Vai gravar" muda com a escolha e traz `sentence` e `impact`; "Mais tipos" troca a lista, "Inverter" troca as pontas e some quando só um sentido vale; `rare` mostra "pouco comum aqui"; "Detalhes" fechado, e o texto digitado marca `onDirty(true)` e vai aparado (vazio não vai); `inside` e a ligação contrária mostram o aviso; escolha cuja chave está em `now` desliga "Ligar" e diz que já existe; `refused` só mostra o motivo e "Cancelar"; **duplo clique e Enter segurado chamam `onLink` uma vez**; nome de 200 letras quebra linha sem alargar (classe com `overflow-wrap`); `wait` desliga e diz por quê.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar com os estilos dos cartões atuais, seguindo o protótipo A.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): cartão de ligar`.

### Task 8: o modo de ligar

**Files:**
- Modify: `scripts/lib/render/messages.ts`, `client/{bridge,zoom,box,keys}.ts`, estilos em `EMBED_CSS`; Create: `client/pick.ts`; `npm run client`
- Create: `web/src/edit/useLinking.ts`, `web/src/edit/LinkStrip.tsx`
- Modify: `web/src/bridge.ts`, `center/useBridge.ts`, `edit/{NodeBar,useEditor,useTreeEdit,place}`, `ArchTree.tsx`, `ContextMenu` (itens), `right/DetailsPane.tsx`, `icons.tsx` (`LinkIcon`), aviso do elemento criado em `App.tsx`/`Center.tsx`
- Test: `tests/client-page.test.mjs`, `web/src/edit/useLinking.test.tsx`, `NodeBar.test.tsx`, `App.link.test.tsx` (novo)

**Interfaces — Produces:**

```ts
// HostMessage
| { type: 'pick'; from: string | null; not: string[] }      // null: leaves the mode
// DiagramEvent
| { type: 'picked'; id: string }

export interface Linking {
  /** Null: not linking. `to` null: choosing. */ at: { from: string; to: string | null } | null;
  options: LinkOptions | null; busy: boolean; error: string | null;
  begin(from: string, search?: boolean): void;      // toDraft() first; refuses as `open` of useEditor does
  pick(id: string): void;                           // the source, a unit or what leaves: says why and stays
  link(op: Parameters<LinkCardProps['onLink']>[0]): Promise<void>;
  end(): void;
}
```

Comportamento que o código não mostra:
- No diagrama, em modo de escolha, clicar num nó ou no título de uma moldura manda `picked` e não seleciona nem rastreia; Enter e espaço num nó focado também; linhas não respondem; mover e zoom seguem. Quem está em `not` fica apagado; os demais ganham contorno. A cada `ready` a GUI repete `pick`.
- `C` só com um nó selecionado e sem Ctrl, Meta, Alt: vai pela mensagem `key`, como F2. Vale também na barra e em Detalhes; nunca com o foco num campo ou menu.
- A seleção da origem fica como estava até ligar. Trocar de visão mantém o modo, mas a barra e o cartão de outra edição fecham.
- Na faixa, a busca usa a mesma rota da busca de hoje (`source.find`), traz tipo e lugar de cada um, marca "fora desta visão", e exclui origem, unidades e `−`. Setas e Enter escolhem.
- A barra passa a cinco botões: `BAR = { w: 186, h: 42 }`. Ordem: Editar, Ciclo de vida, Novo, Ligar, Excluir.
- "Ligar" não aparece em unidades, em nada que sai, no mapa resumido, na matriz nem na apresentação. No mapa, em modo de ligar, o clique abre a unidade.
- O cartão fica junto do destino se a visão o desenha, senão da origem, senão no meio do palco.
- Depois de ligar: fecha; seleção volta à origem; se a visão não desenha a linha (nenhum `stands[].rels` nem `edges[].id` com ela), o aviso do P15-1 com o texto `A ligação foi criada, mas não aparece nesta visão` e "Ver em O que muda". `restored`: `A ligação que você tinha excluído voltou como estava`.
- O aviso do elemento sem ligação oferece "Ligar", que chama `begin(id)`, também sem chat configurado.

- [ ] **Step 1: testes do cliente** — no Chromium: `pick` → clicar num nó dá `picked` e não dá `select`; clicar num de `not` não dá nada; `pick null` volta ao normal; `from` que não é texto ou `not` com não textos são ignorados; o HTML fora da GUI não muda (snapshot).
- [ ] **Step 2: testes da tela** — entrar por cada caminho (barra, `C`, menu de contexto, "Ligar a…" na linha da árvore com foco na busca, Detalhes, aviso) e por cada um chegar ao cartão; escolher na árvore e na busca; origem e unidade dizem por que não; Esc e "Cancelar" saem e devolvem o foco; trocar de visão mantém e reenvia `pick`; trocar de base, perder a origem no catálogo ou `lock` do chat: encerra (os dois primeiros) ou espera com o motivo (o último), e o `pick null` é mandado; texto em "Detalhes" pergunta antes de sair (`leave`); homônimos na busca mostram tipo e lugar.
- [ ] **Step 3:** rodar; Expected: FAIL.
- [ ] **Step 4:** implementar; `npm run client`.
- [ ] **Step 5:** rodar os de cima, `App.*`, `npm run check-client`, lint; Expected: PASS, `App.tsx` ≤ 350.
- [ ] **Step 6:** commit `feat(gui): ligar clicando na origem e no destino`.

### Task 9: o cartão da linha

**Files:**
- Modify: `messages.ts` (`line`), `client/zoom.ts:116`, `client/bridge.ts`; `npm run client`; `web/src/bridge.ts`, `center/{useBridge,Compare,Center}`, `Details.tsx`, `edit/useEditor.tsx`
- Create: `web/src/edit/LineCard.tsx`, `web/src/edit/useLine.ts`; Test: `LineCard.test.tsx`, `useLine.test.tsx`, `tests/client-page.test.mjs`, `Details.test.tsx`

**Interfaces — Produces:**

```ts
// DiagramEvent
| { type: 'line'; id: string | null; x: number; y: number }        // null: clicked elsewhere
export interface LineCardProps {
  help: ViewEdge['help']; kind: 'one' | 'many' | 'derived' | 'drawn';   // drawn: nothing written behind it
  rels: LineRel[] | null;                                               // null: on its way; undefined: only explains
  alone(chosen: number[]): string[]; busy: boolean; wait?: string; error: string | null;
  onRemove(rels: LinkRef[]): void; onUndo(rel: LinkRef): void; onGlossary(): void; onClose(): void;
}
```

- [ ] **Step 1: testes** — cliente: dentro da GUI o clique na linha manda `line` e não abre o cartão fixado; fora dela (HTML exportado) tudo como hoje. `LineCard`: os quatro casos da tabela do spec; caixas desmarcadas e "Excluir" apagado até marcar; `locked` mostra a mensagem e não se marca; `leaving` oferece desfazer; quem fica sem ligação aparece antes de confirmar; paralelas se distinguem por descrição e tecnologia; "Como ler este tipo de relação?" manda `glossary` com o tipo. `useLine`: sem permissão ou sem sessão não chama o servidor e só explica; sem rascunho, passa por `toDraft()` só ao excluir; se `rev` mudou desde a leitura, não exclui e diz `STALE`; outra visão, outro clique ou Esc fecham. `Details`: cada item de "Relações na visão" e "Relações" tem um botão que abre o cartão, alcançável por Tab, sem quebrar o clique que segue a relação. `Compare`: linha do lado gravado abre o cartão só com a explicação.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. A mensagem `glossary` ganha `kind?: string` (só tipos conhecidos). O alvo do cartão é o ponto clicado, com `placeCard` de uma caixa vazia.
- [ ] **Step 4:** rodar e `npm run check-client`; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): cartão da linha, com as relações e excluir`.

### Task 10: Mudanças e conflitos na tela

**Files:** Modify `plan/DeltaPanel.tsx`, `plan/ScreenConflictDialog.tsx`, `right/ChangesPanel.tsx`, `edit/RemoveCard.tsx`; Test: os `.test.tsx` deles

- [ ] **Step 1: testes** — `+` e `−` da tela com "Desfazer ligação" e "Desfazer exclusão", que mandam `undo-link` com o `link` recebido; as do chat sem botão; ligação levada por um elemento sem botão próprio. Diálogo: `link-removed` ("Você excluiu a ligação Checkout → Pagamentos; o chat quer mantê-la"), `link-differs` com os dois valores, `link-refused` só com "Desfazer"; `removed-there` com só ligações diz "e você criou 1 relação nele". Sem opção padrão perdida: "Manter o meu" vem marcado nos dois primeiros.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): ligações em Mudanças`.

### Task 11: ponta a ponta e documentação

**Files:** Create `apps/gui/e2e/link.test.mjs`; Modify `docs/GUI.md`, guia, `docs/modelo-de-ameacas.md`, `P15-edicao-grafica-do-modelo.md`, `docs/superpowers/roadmap.md`

- [ ] **Step 1: e2e, sem modelo configurado**
  - `C4 com o mouse`: cria sistema e dois containers, liga por Ligar + clique, vê a linha, aplica; `archlens check` sai 0 e a base tem a relação no sentido certo; a consulta de impacto traz o outro.
  - `ArchiMate só pelo teclado`: `C`, busca, frase, Enter; abre a relação por Detalhes, exclui, desfaz em Mudanças.
  - `elemento fora da visão`: a busca o encontra; o aviso leva a O que muda.
  - `linha com várias relações`: exclui uma só, a certa.
  - `passo de visão dinâmica`: a exclusão é recusada, com o título da visão.
  - `quem só consulta`: clica na linha, lê, sem Ligar nem Excluir.
  - Em todos: sem `securitypolicyviolation` nem erro no console; contraste nos dois temas.
  - `tempo`: ligar aparece em Mudanças em até 1 s e no diagrama em até 2 s, na base pequena e na média.
- [ ] **Step 2:** documentação, com as três mensagens no modelo de ameaças (o que uma página maliciosa faria com `line` e `picked`: abrir um cartão; nada é gravado sem confirmação na GUI).
- [ ] **Step 3:** `npm run ci`; `npm run gui:test`; depois, sozinho, `npm --prefix apps/gui run test:e2e`. Expected: tudo verde. `git checkout --` no HTML de `examples/` se a suíte o regravou.
- [ ] **Step 4:** commit `test(gui): ligações de ponta a ponta`. Descrição do PR: "archlens-ask: sem impacto".

## Cobertura do spec

| Seção | Tarefa |
|---|---|
| Cartão e frases | 1, 6, 7 |
| Clicar em dois, busca, árvore, elemento sem ligação | 8 |
| Excluir uma ligação | 4, 6, 9 |
| Depois de cada mudança | 8, 10 |
| Camada, composição, respostas | 2, 3 |
| Conflitos e recusas | 4, 5, 10 |
| Ponte | 8, 9 |
| Como saber que deu certo | 1, 3, 4, 11 |
| Arrastar | entrega 2 |
