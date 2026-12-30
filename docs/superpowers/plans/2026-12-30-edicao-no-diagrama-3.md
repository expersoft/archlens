# Edição no diagrama, entrega 3 (a árvore): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Criar elementos direto na árvore, no lugar certo e em sequência, e editar por ela o que não está na visão aberta; uma base vazia começa por ali.

**Architecture:** Funções puras dizem o que cada linha cria (`edit/places.ts`) e a árvore ganha uma linha de criação que é uma linha como as outras na lista virtualizada. Uma fila manda os nomes um pedido por vez, sem prender o teclado. As edições passam pelo `useNodeEdit` da entrega 2.

**Tech Stack:** React 18, vitest, Playwright já instalado. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-edicao-no-diagrama-design.md` (seções "Criar pela árvore" e "Nomes repetidos")

**O que muda para quem usa:** o `+` e o menu `⋯` nas linhas da árvore. Quem só consulta não vê diferença.

## Global Constraints

- Linha v1: branch a partir de `origin/next` com as entregas 1 e 2; um PR para a `next`.
- O servidor e o cliente do diagrama não mudam nesta entrega.
- A árvore em repouso é a de hoje: mesmas linhas, contagens e teclas; pastas vazias não aparecem. Os testes atuais de `ArchTree` e `tree` passam sem mudança.
- As linhas continuam com 28 px e só as visíveis vão para o DOM; o foco fica na árvore (`aria-activedescendant`), menos dentro do campo de criação.
- Sem permissão de planejar ou sem planejamento: nenhum `+`, `⋯` ou tecla nova.
- Nenhuma regra de modelagem na tela: o que cabe onde vem da paleta do servidor. As pastas continuam em `tree.ts`.
- `ArchTree.tsx` e os outros arquivos até 500 linhas (fora testes); `App.tsx` até 350.
- Textos em português; comentários em inglês nos arquivos novos. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`.

## Decisões deste plano

1. **Teclas na árvore:** `Insert` ou `+` na linha ativa é o mesmo que clicar no `+`; F2 e Delete, os da entrega 2; Shift+F10 ou a tecla de menu abre o `⋯`.
2. **A linha de criação ocupa três alturas de linha** (nome; tipo e lugar; aviso), para a conta da rolagem continuar exata.
3. **Um nome recusado não para a fila.** Ele vai para a lista "Não criados", logo abaixo da linha de criação, com os botões de cada um.
4. **Mais de 50 linhas coladas:** nada é criado e o texto fica no campo, com o aviso.
5. **Com o filtro ligado não há `+`;** o `⋯` continua.
6. **Criar numa unidade recortada** (seletor de unidade da árvore) põe o elemento nela, também pelas pastas de camada.

## Review Focus

1. **Enter rápido em cinco nomes seguidos com a rede lenta:** os cinco entram, na ordem, e o que se digita não é engolido. (Tarefa 2)
2. **A linha ativa, a rolagem e a linha de criação quando o elemento criado entra na pasta em ordem alfabética:** a linha de criação não sai de vista. (Tarefa 3)
3. **Nomes colados de planilha** (tabulação, linhas vazias, espaços, marcadores "- " e "• "): só os nomes. (Tarefa 2)
4. **O chat começa a responder no meio da sequência:** o que está na fila espera e depois entra; nada se perde. (Tarefa 2)
5. **A pasta, a unidade ou o sistema onde se cria some** (desfeito, base trocada): a linha fecha e devolve o texto digitado no aviso. (Tarefas 2 e 3)

## Arquivos

| Arquivo | Papel |
|---|---|
| `web/src/tree.ts` | Pastas inclusive vazias, para o `+` |
| `web/src/edit/places.ts` (novo) | O que cada linha cria |
| `web/src/edit/queue.ts` (novo) | Fila de criação, leitura do texto colado |
| `web/src/edit/NewRow.tsx`, `edit/RowMenu.tsx` (novos) | Linha de criação; escolha de pasta e menu da linha |
| `web/src/ArchTree.tsx`, `web/src/App.tsx`, `styles.css` | Ligação |

Os caminhos são de `apps/gui/`. Rodar: `npx vitest run <arquivo>` em `apps/gui`.

---

### Task 1: o que cada linha cria

**Files:**
- Create: `web/src/edit/places.ts`
- Modify: `web/src/tree.ts`
- Test: `web/src/edit/places.test.ts`, `web/src/tree.test.ts`

**Interfaces:**
- Consumes: `Palette`, `Place` (entrega 2), `Row`, `Catalog`.
- Produces:

```ts
// tree.ts
export interface FolderDef { key: string; label: string; layer: string; types: string[] }
/** The folders of a layer, empty ones included, in the order of the tree; the layers without fixed folders have one per type. */
export function foldersOf(layer: string, p: Palette): FolderDef[]
// places.ts
export interface Offer { types: PaletteType[]; place: Place; /** Where its row goes, under this key. */ at: string }
/** `offer`: creates here; `pick`: chooses the folder first; null: creates nothing. `unit`: the one the tree is cut to. */
export type RowCreate = { offer: Offer } | { pick: { folder: FolderDef; offer: Offer }[] } | null
export function createAt(row: Row, p: Palette, c: Catalog, unit?: string | null): RowCreate
/** "Processo de negócio, na unidade Varejo" */
export function whereText(type: PaletteType, place: Place, c: Catalog): string
```

| Linha | `createAt` |
|---|---|
| `units` | `offer` de `palette.unit` |
| Unidade | `pick` das pastas de negócio, aplicação e tecnologia, na unidade |
| `units/<u>/<pasta>` | `offer` da pasta, na unidade |
| `layer/<camada>` | `pick` das pastas da camada; com uma só pasta possível, `offer` |
| `layer/<camada>/<pasta>` | `offer`, sem unidade (ou na recortada) |
| Sistema | `offer` de Container e Banco de dados, dentro |
| Container | `offer` de Componente, dentro |
| Componente, banco de dados, outros elementos, "Usa de outras unidades", `misc`, aposentado, `−` | null |

- [ ] **Step 1: testes que falham:** a tabela, linha a linha; `todo tipo de foldersOf está na paleta, e a pasta em que cada um cai ao ser criado é a de onde se criou`, para todas as pastas; `whereText` nas formas com unidade, dentro de sistema (`Container, em Plataforma de E-commerce`) e `sem unidade`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, com `tree.test.ts` intacto. **Step 5: commit** `Árvore: o que cada lugar cria`.

### Task 2: a fila

**Files:**
- Create: `web/src/edit/queue.ts`
- Test: `web/src/edit/queue.test.ts`

**Interfaces:**
- Consumes: `DraftSession.edit`, `subscribe`, `get().lock`.
- Produces:

```ts
export const PASTE_MAX = 50;
/** One name per line: no bullets, tabs cut at the first cell, blanks out. */
export function namesOf(text: string): string[]
export interface Waiting { names: string[]; offer: Offer; type: PaletteType }
export interface CreateQueue {
  get(): { waiting: Waiting[]; held: (Held & { ask: Waiting })[]; error: { text: string; names: string[] } | null; created: string[] };
  subscribe(fn: () => void): () => void;
  add(names: string[], offer: Offer, type: PaletteType): void;
  /** It is another one: asks again for it, as said. */
  insist(name: string): void;
  dismiss(name?: string): void;
  close(): void;
}
export function createQueue(session: DraftSession): CreateQueue
```

Um pedido por vez. Com o rascunho travado pelo chat ou por outra gravação, espera a trava cair. Nomes seguidos com o mesmo tipo e lugar que ainda esperam vão num pedido só. Erro de rede ou do servidor: a fila para, os nomes ficam em `error` com "Tentar de novo".

- [ ] **Step 1: testes que falham:** `cinco add seguidos com a primeira resposta lenta: dois pedidos, os cinco nomes em ordem`; `trava do chat: nada é pedido até ela cair`; `held não para os seguintes; insist manda distinct só daquele`; `erro guarda os nomes; tentar de novo os manda`; `close: nada mais é pedido, e o que falta volta em error`; `namesOf('- Troca\n\n• Devolução\tfoo\n  Estorno  ')` → `['Troca', 'Devolução', 'Estorno']`; `51 nomes: error com "No máximo 50 por vez; há 51.", e nenhum pedido`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: fila de criação`.

### Task 3: a linha de criação

**Files:**
- Create: `web/src/edit/NewRow.tsx`, `web/src/edit/RowMenu.tsx`
- Modify: `web/src/ArchTree.tsx`, `web/src/styles.css`
- Test: `web/src/edit/NewRow.test.tsx`, `web/src/ArchTree.test.tsx`

**Interfaces:**
- Consumes: Tarefas 1 e 2, `NodeEdit.open`.
- Produces: `ArchTreeProps` ganha

```ts
edit?: { palette: Palette; queue: CreateQueue; lock: Lock; onCard(kind: CardKind, id: string, at: DOMRect): void; onUndo(id: string): void }
```

Sem `edit`, a árvore é a de hoje. `RowMenu({ at, title, items, onClose })` serve à escolha da pasta e ao `⋯` (`Editar nome e descrição`, `Ciclo de vida`, `Excluir`; num `−` da tela, `Desfazer`).

- [ ] **Step 1: testes que falham:**
  - `+ e ⋯ ao apontar, na linha ativa e com nome acessível ("Novo em Processos e funções", "Mais ações de Checkout"); sem edit, nenhum`.
  - `clicar no + abre a pasta, põe a linha de criação no começo dela e o foco no nome`; `numa unidade ou camada abre a escolha, com as vazias; escolher uma vazia a mostra enquanto se cria`; `Esc fecha, a vazia some e o foco volta à linha de antes`.
  - `Enter cria, limpa e continua; o nome aparece esmaecido na hora e vira linha com + quando chega`; `Tab vai ao tipo; o tipo escolhido fica para os próximos`; `colar uma lista cria todos; colar uma linha só escreve no campo`.
  - `"Não criados": o motivo de cada um, Abrir e, quando cabe, "É outro, criar"`; o número é anunciado (`role="status"`).
  - `setas, Home, End, → e ← continuam; Insert e + abrem a criação; Shift+F10 abre o ⋯`.
  - `3.000 elementos: a linha de criação à vista depois de cada Enter, e nunca mais que as linhas visíveis mais a folga no DOM`.
  - `o lugar some: a linha fecha e o aviso traz o que estava escrito`.
  - `chat rodando: o + continua, com "Entram quando o chat terminar"`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar; a linha de criação entra em `rows` com `kind: 'new'` e altura `3 * ROW`, e a posição de cada linha passa a ser a soma das alturas. **Step 4:** PASS. **Step 5: commit** `GUI: criar pela árvore`.

### Task 4: base vazia, outras camadas e a ligação com a tela

**Files:**
- Modify: `web/src/tree.ts`, `web/src/ArchTree.tsx`, `web/src/App.tsx`
- Test: `web/src/ArchTree.test.tsx`, `web/src/App.edit.test.tsx`

**Interfaces:**
- Consumes: tudo acima.
- Produces: `buildTree(c, unit, { scaffold?: boolean })`: com `scaffold`, `units` e as camadas de Negócio, Aplicação e Tecnologia aparecem mesmo sem nada dentro. `ArchTree` o liga só com `edit` e a base vazia. Botão `Outras camadas` no fim da árvore, com as que não têm linha: Motivação, Estratégia e Implementação.

- [ ] **Step 1: testes que falham:** `base vazia com edit: quatro linhas com +, no lugar de "Esta base ainda não tem elementos."`; `sem edit: a frase de hoje`; `Outras camadas: só as ausentes; escolher Estratégia, Capacidade abre a linha de criação ali; some quando todas têm linha`; `criar pela árvore em Gravado passa a Com mudanças e não troca a visão aberta; na página inicial abre "O que muda", como hoje`; `o último criado fica selecionado, com os Detalhes dele`; `⋯ Editar de um elemento fora da visão abre o cartão junto da linha`; `Excluir pela árvore pinta de vermelho o que a visão aberta mostra`; `trocar de base com a fila cheia pergunta antes`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `npx vitest run`, `npm run typecheck` → PASS; `wc -l` nos limites. **Step 5: commit** `GUI: começar uma base pela árvore`.

### Task 5: ponta a ponta e documentação

**Files:**
- Modify: `apps/gui/e2e/edit.test.mjs`, `docs/GUIA.md`, `CHANGELOG.md`, `docs/superpowers/roadmap.md`, `docs/superpowers/roadmap-produto/README.md`, `P15-edicao-grafica-do-modelo.md`

- [ ] **Step 1: e2e,** num servidor sem modelo:
  - A história do spec, só com o teclado e a partir de uma **base vazia**: cria uma unidade, um sistema nela, dois containers nele e um processo na unidade; vê "O que muda"; aplica; `archlens check` passa e a base tem os cinco, com unidade e papéis C4 certos.
  - `cinco nomes em sequência com 300 ms de atraso no servidor: os cinco, em ordem de criação no rascunho`.
  - `lista de 10 colada com um nome antigo e um repetido: 8 criados e 2 explicados`.
  - `1000 px de largura e tema escuro: +, ⋯ e a linha de criação inteiros e com foco visível`.
- [ ] **Step 2:** tempo de Enter até a linha com `+` na base média: meta de 1 s. Número no PR.
- [ ] **Step 3: capturas** com `deviceScaleFactor: 2` (criação em unidade, em sistema, base vazia, "Não criados"), claro e escuro, para o dono.
- [ ] **Step 4: documentação:** guia com "Criar pela árvore" e "Começar uma base do zero"; o P15-1 como feito no roadmap, com os PRs; os critérios do P15 que ficam para o P15-2.
- [ ] **Step 5:** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e` → PASS. **Commit** `docs: criar pela árvore`. PR com "archlens-ask: sem impacto", capturas e números.
