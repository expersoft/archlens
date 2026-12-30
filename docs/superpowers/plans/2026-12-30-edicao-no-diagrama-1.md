# Edição no diagrama, entrega 1 (o servidor): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O servidor aceita criar, renomear, descrever, mudar o ciclo de vida e excluir elementos como edições da tela, diz o impacto antes, responde perguntas do plano e faz tudo isso sem modelo de linguagem.

**Architecture:** A camada `edits` do rascunho ganha campos por elemento. Um módulo novo olha o rascunho junto da base (o que sai com uma exclusão, conflitos, nomes) e outro confere a criação; `composeDelta` continua o único lugar que junta tela e chat. Os conflitos passam a ser calculados no replanejamento e viajam no plano, porque dependem da base. O núcleo não muda.

**Tech Stack:** Node ≥ 22.18, TypeScript direto, `node:test`. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-edicao-no-diagrama-design.md` (seções "Nomes repetidos", "Excluir ou aposentar", "Sem modelo de linguagem" e "No servidor")

**O que muda para quem usa:** nada na tela, com uma exceção: um servidor com `plan` e sem modelo passa a mostrar Mudanças e o Editar de propriedades e documentação.

## Global Constraints

- Linha v1: branch a partir de `origin/next`; um PR para a `next`.
- `scripts/`, skills, `references/`, formato da base e do delta não mudam. Única exceção: exportar por nome em `scripts/lib/index.ts`, com o nome em `tests/core-boundary.test.mjs`.
- Nenhuma regra de modelagem copiada: tipos, papel C4, nomes parecidos e impacto vêm do núcleo.
- Nenhuma destas rotas chama o modelo nem passa pelo medidor de tokens.
- `archlens-draft` continua `1.0`. Um rascunho salvo antes abre, replaneja e aplica com o mesmo resultado.
- Edição que falha deixa o rascunho como estava.
- Nada do rascunho vai para log, registro (`audit`) ou telemetria.
- `edits.ts` continua sem importar tipos do núcleo nem módulos do Node (um teste da tela o importa).
- Mensagens em português; comentários em inglês. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`.

## Decisões deste plano

1. **O papel no C4 não é guardado na edição.** O núcleo já o deduz do tipo e do pai (`application-component` num sistema vira container; num container, componente; sem pai, sistema). Banco de dados é a etiqueta `database`.
2. **Identificador igual não recusa a criação.** O servidor gera um livre. Recusar pelo identificador impediria criar o processo "Cliente" onde há o ator `cliente`. Só o nome antigo (apelido) recusa.
3. **Os conflitos viajam no plano** (`plan.conflicts`), refeitos a cada replanejamento; o que o navegador mandar nesse campo é ignorado.
4. **Respostas das operações são levadas por elemento e operação,** nunca pela chave `op:<n>`.
5. **O que sai com uma exclusão deixa o delta antes de o núcleo ver.** Só quando uma visão proposta pelo chat cita um elemento novo que sai é que ele fica e a operação `remove` o leva, para o núcleo cuidar da visão.
6. **Recusar uma edição só por erro novo:** só quando o plano fica bloqueado depois dela é que se replaneja o de antes para comparar.
7. **Uma lista colada é um pedido.** O que não pode ser criado volta em `held`; o resto entra.

## Review Focus

1. **O chat acrescenta ou perde operações entre uma exclusão da tela e outra:** nenhum "sim" muda de dono. (Tarefa 3)
2. **Elemento criado na tela que o chat citou (relação, filho, visão) e depois desfeito:** o plano não fica preso com referência solta. (Tarefas 3 e 5)
3. **Nome que vira identificador vazio, reservado ou repetido** ("!!!", "日本", "Constructor", dois "Redis"): cria com identificador válido e único. (Tarefa 4)
4. **Base que mudou depois da criação** e passou a ter o nome antigo ou o identificador: nada é gravado no elemento alheio. (Tarefa 4)
5. **Excluir uma unidade criada no rascunho com elementos já postos nela:** ficam, sem unidade. (Tarefas 3 e 5)

## Arquivos

| Arquivo | Papel |
|---|---|
| `server/plan/edits.ts` | Formato, validação e operações da camada; composição |
| `server/plan/reach.ts` (novo) | O rascunho sobre a base: o que sai com uma exclusão, conflitos |
| `server/plan/create.ts` (novo) | Conferir nome e lugar, gerar identificador, criar |
| `server/plan/palette.ts` (novo) | Tipos por camada e o que cabe dentro |
| `server/plan/draft.ts` | Replanejar: respostas, conflitos, hash |
| `server/plan/jobs.ts` | Trabalhos `edit` e `impact` |
| `server/plan/preview.ts`, `agent.ts` | Origem das mudanças; o que o chat enxerga |
| `server/plan/routes.ts`, `server/app.ts`, `server/config.ts` | Rotas; plano sem modelo |

Os caminhos são de `apps/gui/`. Rodar: `node --test server/<arquivo>.test.mjs` em `apps/gui`.

---

### Task 1: o formato da camada

**Files:**
- Modify: `server/plan/edits.ts`, `server/plan/draft.ts` (só `isField`, se usado lá)
- Test: `server/edits.test.mjs`, `server/draft.test.mjs`

**Interfaces:**
- Produces:

```ts
export type EditStatus = 'draft' | 'planned' | 'active' | 'deprecated' | 'retired';
export interface NewElement { type: string; tags?: string[]; parent?: string; group?: string }
export interface NodeEdits {
  properties?: Record<string, EditValue>; doc?: string;
  name?: string; description?: string; status?: EditStatus; remove?: true;
  create?: NewElement;
  /** Ids of same-named or alike elements the person said are others. */
  distinct?: string[];
}
export const NAME_MAX = 200;
/** What the screen may set one by one: `name`, `description`, `status`, `remove`, `create`, `doc`, `properties.<k>`. */
export function fieldsOf(entry: NodeEdits | undefined): string[]
```

`Kept.field` aceita também `name`, `description`, `status`, `remove` e `remove-chat`.

- [ ] **Step 1: testes que falham:**

```js
test('checkEdits aceita os campos novos', () => {
  const edits = { a: { name: 'A', description: '', status: 'retired', distinct: ['b'] }, n: { name: 'N', create: { type: 'business-process', group: 'u' } }, x: { remove: true } };
  assert.deepEqual(checkEdits(edits, []).edits, edits);
});
test('checkEdits recusa valores inválidos dos campos novos', () => {
  rejects(() => checkEdits({ a: { name: '  ' } }, []), /nome/);
  rejects(() => checkEdits({ a: { name: 'x'.repeat(201) } }, []), /200/);
  rejects(() => checkEdits({ a: { status: 'morto' } }, []), /ciclo de vida/);
  rejects(() => checkEdits({ a: { remove: false } }, []), /exclus/);
  rejects(() => checkEdits({ a: { create: { type: 'business-process' } } }, []), /nome/); // created without a name
  rejects(() => checkEdits({ a: { name: 'A', create: { type: 'business-process', kind: 'x' } } }, []), /desconhecidos/);
  rejects(() => checkEdits({ constructor: { name: 'A', create: { type: 'business-process' } } }, []), /reservad/);
});
```

  E `fieldsOf` na ordem `create, name, description, status, remove, properties.<k>, doc`, sem `distinct`; um rascunho com `{ properties, doc }` só, de antes, passa sem mudança.

- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `Rascunho: campos para criar, renomear, ciclo de vida e excluir`.

### Task 2: o que o rascunho alcança na base

**Files:**
- Create: `server/plan/reach.ts`
- Test: `server/reach.test.mjs`

**Interfaces:**
- Consumes: `NodeEdits`, `Kept`, `findDeltaElement`.
- Produces:

```ts
export interface BaseShape { has(id: string): boolean; parent(id: string): string | undefined; type(id: string): string | undefined; name(id: string): string | undefined }
export const shapeOf: (model: Model) => BaseShape;
/** `root` and all inside it, over the base, the chat's delta and the screen's new elements. A grouping takes only itself. */
export function subtree(root: string, base: BaseShape, delta: Delta | null, edits: Edits): Set<string>
export interface Touch { id: string; name: string; what: 'create' | 'change' | 'link' }
export type ScreenConflict =
  | { kind?: undefined; id: string; field: string; mine: EditValue; theirs: unknown }
  /** The person removed it; the chat proposes something in it. */
  | { kind: 'removed-here'; id: string; field: 'remove'; touches: Touch[] }
  /** The chat removes it; the person changed something in it. */
  | { kind: 'removed-there'; id: string; field: 'remove-chat'; touches: Touch[] }
  /** The name, or the id, now belongs to an element of the base. */
  | { kind: 'taken'; id: string; field: 'create'; name: string; by: { id: string; name: string }; sameId: boolean };
/** What the chat proposes in `ids`, and the sha1 that tells this proposal from another. */
export function proposed(delta: Delta | null, ids: Set<string>, base: BaseShape): { touches: Touch[]; digest: string }
export function conflictsOver(base: BaseShape, delta: Delta | null, edits: Edits, kept: Kept[], refused: Set<string>): ScreenConflict[]
```

`refused`: alvos de exclusões do chat respondidas com `no`. `conflictsOver` chama o `screenConflicts` de hoje para os campos, que passa a comparar também `name`, `description` e `status` (o chat os propõe pelo elemento ou pelas operações `rename` e `status`).

- [ ] **Step 1: testes que falham:**
  - `subtree: sistema leva containers e componentes, os que o chat propõe e os criados na tela`; `unidade leva só ela`; `ciclo de pais não trava`.
  - `conflito de nome: o chat por rename e pelo campo do elemento`; `mesmo valor não é conflito`; `mantido não volta; outra proposta volta`.
  - `removed-here: chat cria dentro, muda e liga → touches com create, change e link`; `o que já estava em kept com o mesmo digest não aparece`; `outra proposta muda o digest e volta`.
  - `removed-there: o chat exclui o sistema e a tela editou um componente dele → conflito no sistema, touches com o componente`; `respondida com no: nenhum conflito`; `os dois excluem o mesmo: nenhum conflito`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `Rascunho: conflitos de nome, ciclo de vida e exclusão`.

### Task 3: compor e replanejar

**Files:**
- Modify: `server/plan/edits.ts` (`composeDelta`, `screenAnswers`), `server/plan/draft.ts` (`replanDraft`, `draftOpsHash`), `server/plan/jobs.ts` (`conflictsOf`)
- Test: `server/edits.test.mjs`, `server/draft.test.mjs`

**Interfaces:**
- Produces:

```ts
/** Computed by whoever has the base (reach.ts), so that this file needs none. */
export interface Composition {
  inBase(id: string): boolean;
  /** Roots the screen removes, and all that goes with them. */
  removed: { root: string; ids: Set<string> }[];
  /** Screen edits left out: what they were about is gone, or the name was taken. */
  skip: Set<string>;
  /** Removals of the chat that do not hold while the person's edits do. */
  overruled: Set<string>;
}
export function composeDelta<D extends DeltaShape>(delta: D | null, edits: Edits | null | undefined, c: Composition): D | null
/** key → resolution of what the screen answers itself: 'take', 'yes' or 'different'. */
export function screenAnswers(plan, edits): Record<string, 'take' | 'yes' | 'different'>
// draft.ts
type SeenPlan = FinalPlan & { seen?: string }; // and every plan gains `conflicts: ScreenConflict[]`
export const conflictsOf = (draft: Pick<Draft, 'plan'>): ScreenConflict[] => draft.plan?.conflicts ?? [];
```

Composição, na ordem:

1. Cada `removed`: tira do delta os elementos, documentações e operações sobre `ids`, as relações com ponta neles e os criados na tela que estão neles. Se a raiz está na base, acrescenta `{ op: 'remove', id: root }`. Se uma visão do chat cita um elemento novo de `ids`, esse elemento fica e a raiz nova também recebe `remove`.
2. Unidade nova que sai: os elementos novos com `group` nela perdem o campo.
3. Tira os `remove` do chat sobre `overruled`.
4. Elementos criados: `{ id, name, type, tags?, parent?, group?, description?, status?, properties?, sources: [{ kind: 'prompt', ref: 'gui' }] }`, sem `skip`.
5. Nome, descrição e ciclo de vida de elemento novo do chat: no próprio elemento.
6. De elemento da base: tira do delta o `name` e os `rename` do chat sobre ele e acrescenta `rename`; o mesmo com `status`; a descrição vai no elemento.
7. As operações da tela ficam sempre depois das do chat.

`replanDraft`: planeja com as respostas que não são de operação; depois põe as de operação pela tríade (operação, elemento, estado) lida do plano anterior; depois as da tela; replaneja uma vez só se algo mudou.

- [ ] **Step 1: testes que falham** em `edits.test.mjs`, um por linha da tabela de composição do spec e por passo acima. E em `draft.test.mjs`, sobre `examples/loja-online`:

```js
test('o sim de uma exclusão não passa para outra', () => {
  const chat = { ...NEW, ops: [{ op: 'rename', id: 'cliente', name: 'Consumidor' }, { op: 'remove', id: 'atendente' }] };
  // the screen renames the same element: the chat's op leaves, and the ones after it move up
  const one = replan({ ...draft(chat), edits: { 'loja.busca': { remove: true } } });
  assert.equal(answerTo(one, 'remove', 'loja.busca'), 'yes');
  assert.equal(answerTo(one, 'remove', 'atendente'), null);
  const two = replan({ ...one, edits: { ...one.edits, cliente: { name: 'Freguês' } } });
  assert.equal(answerTo(two, 'remove', 'atendente'), null);
  assert.equal(answerTo(two, 'remove', 'loja.busca'), 'yes');
  const no = replan(answered(two, 'remove', 'atendente', 'no'));
  assert.equal(answerTo(replan({ ...no, edits: {} }), 'remove', 'atendente'), 'no');
});
```

  Mais: `excluir vence a documentação e as propriedades do mesmo elemento e dos de dentro, que voltam ao desfazer`; `elemento da tela dentro de sistema excluído não entra no histórico`; `relação do chat com um elemento que sai não deixa erro`; `visão do chat que cita o elemento novo que sai: plano sem bloqueio`; `elemento criado leva a fonte da tela num rascunho com fonte de repositório`; `descrição respondida com take`; `aposentar da tela respondido; o do chat pergunta`; `conflito pendente → draftOpsHash null`; `plan.conflicts mandado pelo navegador é ignorado`; `rascunho de antes desta versão: plano, opsHash e ops iguais aos de hoje` (gravar o valor atual num fixture **antes** de mexer no código).

- [ ] **Step 2:** FAIL. **Step 3:** implementar; `conflictsOf` sai de `jobs.ts` e passa a ler o plano. **Step 4:** `node --test server/*.test.mjs` → PASS. **Step 5: commit** `Rascunho: a tela cria, renomeia, aposenta e exclui no mesmo plano`.

### Task 4: criar

**Files:**
- Create: `server/plan/create.ts`, `server/plan/palette.ts`
- Modify: `scripts/lib/index.ts` (exportar `aliasKey`, `findCandidates`, `describe`, `inferKind`), `tests/core-boundary.test.mjs`, `server/plan/reach.ts` (`taken`)
- Test: `server/create.test.mjs`, `server/palette.test.mjs`

**Interfaces:**
- Produces:

```ts
export interface CreateOp { op: 'create'; names: string[]; type: string; tags?: string[]; parent?: string; group?: string; description?: string; distinct?: boolean }
export interface Held { name: string; why: 'alias' | 'alike'; same: boolean; of: { id: string; name: string; type: string } }
export const CREATE_MAX = 50;
/** `also`: elements of another type with the same name; only told, never refused. */
export function createElements(draft: Draft, op: CreateOp, model: Model): { draft: Draft; created: string[]; held: Held[]; also: { id: string; name: string; type: string }[] }
/** null: free. Used by create and by rename (`id`: itself). */
export function nameHeld(name: string, el: { id?: string; type: string; parent?: string }, draft: Draft, model: Model): Held | null
export function freeId(name: string, parent: string | undefined, draft: Draft, model: Model): string
// palette.ts
export interface PaletteType { type: string; label: string; layer: string; tags?: string[]; kind: C4Kind | null }
export interface Palette { types: PaletteType[]; unit: PaletteType; inside: { softwareSystem: PaletteType[]; container: PaletteType[] } }
export function palette(): Palette
```

Regras: `inside.softwareSystem` = componente de aplicação e o mesmo com `tags: ['database']`; `inside.container` = componente de aplicação. `types` traz todo tipo de `ELEMENT_TYPES` das camadas de motivação a implementação e física, sem as de `composite`; `kind` é o que ele tem sem pai. `createElements` aceita só tipo e lugar que estão na paleta; unidade só sem pai e sem unidade; `group` tem de ser um `grouping`.

Identificador: `aliasKey(name)` com `-` no lugar do espaço, até 80 caracteres; vazio vira `elemento`; com pai, `<pai>.<parte>`; se já existe na base, no delta, na camada, é reservado ou bate (por `aliasKey`) com um apelido, acrescenta `-2`, `-3`…

- [ ] **Step 1: testes que falham:**

```js
test('cria vários, com identificadores livres', () => {
  const r = createElements(d(), { op: 'create', names: ['Troca e devolução', 'Constructor', '日本', ' '], type: 'business-process', group: 'plat-vendas' }, model);
  assert.deepEqual(r.created, ['troca-e-devolucao', 'constructor-2', 'elemento']);
  assert.deepEqual(r.draft.edits['troca-e-devolucao'], { name: 'Troca e devolução', create: { type: 'business-process', group: 'plat-vendas' } });
});
```

  Mais: `dentro de um sistema: loja.fila, e o plano o deixa como container`; `banco leva a etiqueta database`; `nome antigo de outro (com acento e caixa diferentes): held alias, mesmo de outro tipo`; `igual do mesmo tipo: held alike same; com distinct cria e o plano não pergunta`; `parecido: held alike`; `igual de outro tipo: cria, e o outro vem em also`; `igual ao identificador de outro: cria com -2`; `repetido dentro da lista: o segundo fica em held`; `igual a um que o chat propôs ou a tela criou: held`; `igual a um que o rascunho exclui: cria`; `pai que não é sistema nem container, unidade que não existe, tipo fora da paleta, mais de 50, nome acima de 200: recusa com E_GUI_DRAFT, rascunho intacto`.
  - `taken`: com a base trocada por outra em que o nome virou apelido, ou o identificador existe, `conflictsOver` traz `taken`, o elemento e os de dentro saem da composição, `draftOpsHash` é null e o elemento da base não muda; renomear resolve o primeiro caso, desfazer resolve os dois.
  - Paleta: todo `type` existe em `ELEMENT_TYPES`; `kind` de cada um igual ao que o plano dá ao criá-lo.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, e `node --test tests/core-boundary.test.mjs`. **Step 5: commit** `Rascunho: criar elementos pela tela`.

### Task 5: as operações

**Files:**
- Modify: `server/plan/edits.ts` (`applyEdit`), `server/plan/jobs.ts`
- Test: `server/edits.test.mjs`, `server/plan-jobs.test.mjs`

**Interfaces:**
- Produces: `Edit` como o navegador manda:

| `op` | Campos | O que faz |
|---|---|---|
| `create` | `CreateOp` | Tarefa 4 |
| `rename` | `id, name, description?, distinct?` | igual à base sai da camada; confere o nome |
| `status` | `id, status` | igual à base sai da camada |
| `remove` | `id` | criado na tela: some da camada, com os de dentro; se o chat o cita, fica como `create` + `remove` |
| `undo` | `id, field?` | sem `field`, tudo do elemento; com, só ele. Desfazer `create` = `remove` dele |
| `resolve` | `id, field, choice` | também `remove` e `remove-chat` |
| `answer` | `key, resolution` | responde à pergunta do plano |

`planJobs.edit` devolve `Replanned & { created?: string[]; held?: Held[]; also?: … }` (`also`, também ao renomear).

`resolve`: `remove`/`mine` guarda o digest em `kept`; `remove`/`theirs` tira a exclusão; `remove-chat`/`mine` guarda e a exclusão do chat não vale; `remove-chat`/`theirs` tira as edições de dentro. Ao excluir, o que o chat já propunha ali entra em `kept`.

- [ ] **Step 1: testes que falham:** um por linha da tabela e por ramo de `resolve`, e:
  - `renomear para o nome da base tira da camada`; `renomear para nome antigo de outro: held, e nada muda`; `renomear elemento novo para um parecido: held; com distinct, sem pergunta`.
  - `desfazer o nome deixa o ciclo de vida`; `desfazer a criação de um sistema leva os criados dentro`; `desfazer uma unidade criada deixa os elementos, sem unidade`; `desfazer a criação de um elemento que o chat ligou: some do plano, sem erro, e volta se a exclusão for desfeita`.
  - `editar o que o chat exclui: recusa "Responda em Mudanças: o chat quer excluir <nome>"`.
  - `answer: responde e replaneja; chave que não está no plano ou resposta que a pergunta não aceita: E_GUI_DRAFT`.
  - `aposentar unidade que uma visão lista: recusa com a mensagem do núcleo, sem o código, e o rascunho fica`; `rascunho já bloqueado por outra coisa: a edição entra`; `a que conserta entra`.
  - `nenhuma edição altera a base` (a base congelada do arquivo).
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `Rascunho: operações de edição da tela`.

### Task 6: o impacto

**Files:**
- Modify: `server/plan/jobs.ts`
- Test: `server/plan-jobs.test.mjs`

**Interfaces:**
- Produces:

```ts
impact: { input: { draft?: unknown; id: string; action: 'remove' | 'retired' }; output: Impact };
export interface Impact {
  elements: { id: string; name: string; type: string }[];          // without itself
  relationships: { id: string; type: string; from: string; to: string; fromName: string; toName: string }[];
  /** Elements left without a unit. */
  members: { id: string; name: string }[];
  views: { key: string; title: string; action: 'remove' | 'trim' | 'hide' }[];
  /** Why it cannot be done, as the edit would answer. */
  refused?: string;
}
```

Vem do plano do rascunho com a edição posta: a `cascade` da operação (`remove`) ou `views` dela (`retired`, `action: 'hide'`). Para o que nem chega ao núcleo (elemento novo), de `subtree` e das relações tiradas.

- [ ] **Step 1: testes que falham:** `sistema: os mesmos elementos, relações e visões que o plano grava ao aplicar`; `unidade: members, elements vazio`; `aposentar: visões que ele esconde`; `criado na tela com filho e ligação do chat: os dois aparecem`; `refused para a unidade que uma visão lista`; `rascunho ausente: sobre a base`; `o rascunho recebido não muda`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `Rascunho: impacto de excluir e aposentar`.

### Task 7: a prévia e o chat

**Files:**
- Modify: `server/plan/preview.ts` (`deltaList`), `server/plan/edits.ts` (`originOf`), `server/plan/agent.ts` (`screenEdits`)
- Test: `server/plan-routes.test.mjs` ou o teste da prévia existente, `server/plan-agent.test.mjs`, `server/plan-tools.test.mjs`

**Interfaces:**
- Produces: `DraftChange` ganha `undo?: string[]` (os campos que a tela pode desfazer, de `fieldsOf`) e `with?: string` (o elemento cuja exclusão o leva). A origem deixa de supor que só o chat cria, exclui e aposenta. `PreviewResult.questions` já traz `options`.

Linhas para o chat, junto das de hoje: `<id>: criado na tela ("<nome>", <tipo>, em <pai ou unidade>)`, `<id>: nome = <nome>`, `<id>: descrição = <texto, até 200>`, `<id>: ciclo de vida = <status>`, `<id>: excluído na tela, com <n> dentro`. O texto do sistema do agente não muda.

- [ ] **Step 1: testes que falham:** origem `tela` para criar, renomear, aposentar e excluir; `ambos` quando o chat propôs a criação e a tela renomeou; `with` nos de dentro; as cinco linhas; `o chat pode ligar um elemento criado na tela: set_delta com a relação e plan_draft sem erro`; `nome com marcação hostil continua dentro das marcas de conteúdo externo`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS; `npm run prompt:check`. **Step 5: commit** `Prévia e chat veem as edições da tela`.

### Task 8: as rotas e o servidor sem modelo

**Files:**
- Modify: `server/plan/routes.ts`, `server/app.ts`, `server/config.ts`, `scripts/lib/cli/help.ts` (texto do `--plan`; depois `npm run cli-doc`), `web/src/api.ts`, `web/src/App.tsx`, `web/src/chat/Chat.tsx`
- Test: `server/plan-routes.test.mjs`, `server/ask.test.mjs`, `server/config.test.mjs`, `server/auth-routes.test.mjs`, `web/src/App.single.test.tsx`

**Interfaces:**
- Produces:
  - `POST /plan/edit` aceita as operações da Tarefa 5 (`id` só é exigido onde a tabela pede) e devolve também `created`, `held` e `also`.
  - `POST /plan/impact` `{ draft?, id, action }` → `Impact`. `GET /plan/palette` → `Palette`. Permissão `planejar` nas três.
  - `/api/info`: `plan: { enabled, chat: boolean, reason?, … }`. `enabled` depende só de `plan` na configuração; `chat`, de haver modelo com ferramentas; `reason` diz por que `chat` é falso.
  - `POST /plan` sem modelo: 409, `E_GUI_LLM`, com o motivo.
  - Em `api.ts`: tipos de `ScreenEdit`, `ScreenConflict`, `Held`, `Impact`, `Palette`, `PreviewChange.undo`/`with`, e `planImpact`, `getPalette`. Na tela, `canPlan` continua valendo para editar; `canTalkPlan = canPlan && info.plan.chat` passa a decidir o que é da Conversa.

- [ ] **Step 1: testes que falham:**
  - `config: plan sem llm carrega` (substitui o caso `plan exige llm`); `--llm sem chave continua impedindo a subida`; `modelo sem ferramentas: enabled true, chat false, com o motivo`.
  - Um servidor com `plan` e sem `llm`: criar, prévia, impacto, responder uma pergunta e aplicar; `POST /plan` → 409.
  - `nenhuma chamada ao modelo`: provedor que lança se usado, com todas as operações e as duas rotas novas; `limite diário atingido: as edições continuam`.
  - `leitor e quem só pergunta: 403 nas três rotas`; `corpo grande demais e rascunho acima do teto: as recusas de hoje`.
  - `registro (audit) e telemetria não trazem nome criado`.
  - Tela: `sem modelo: Mudanças e Editar aparecem; a Conversa explica`; `com modelo: como hoje`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `npm run gui:test` → PASS; `npm run check-cli-doc`. **Step 5: commit** `Editar pela tela sem modelo de linguagem`.

### Task 9: tempo, documentação e PR

**Files:**
- Modify: `docs/GUI.md`, `docs/login.md` (a tabela de permissões, se citar o plano), `docs/modelo-de-ameacas.md` (rotas novas), `CHANGELOG.md`

- [ ] **Step 1: tempo.** Script temporário fora do repositório: nas bases pequena e média de `bench/gerar.mjs`, 20 edições de cada tipo por HTTP. Meta: resposta de `/plan/edit` em até 500 ms no p95, para sobrar tempo ao resto do 1 s. Os números vão para o PR. Se a média passar, perfilar antes de abrir o PR e registrar a causa.
- [ ] **Step 2:** `docs/GUI.md`: `plan` sem `llm`; o que sai do ar sem modelo; as rotas novas em `docs/GUI.md` se as outras estiverem lá.
- [ ] **Step 3:** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e` → PASS.
- [ ] **Step 4: commit** `docs: editar pela tela sem modelo`. PR com "archlens-ask: sem impacto", o impacto na GUI e os números.
