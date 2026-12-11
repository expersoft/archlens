# Identidade visual da GUI, corte 1 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar a moldura da GUI (`apps/gui/web/`) pela identidade nova: tokens neutros com o âmbar como lente,
fonte própria, ícones SVG, cartão do elemento flutuante com alfinete, barra do diagrama agrupada, Explorador por
notação e textos sem jargão.

**Architecture:** Só o front React da GUI muda. O CSS continua num arquivo (`styles.css`), com tokens novos. O estado
do cartão (fixado ou não) mora num hook novo e passa ao `Shell` por props; o agrupamento do Explorador vira uma função
pura testável. O iframe do diagrama, a ponte e o servidor não mudam.

**Tech Stack:** React 18, TypeScript 5.9, Vite 6, Vitest 4 com Testing Library e jsdom, Playwright (e2e),
`@fontsource/atkinson-hyperlegible-next` e `@fontsource/atkinson-hyperlegible-mono` 5.3.1 (OFL-1.1).

**Spec:** `docs/superpowers/specs/2026-12-10-identidade-visual-da-gui-corte-1-design.md`

## Global Constraints

- Worktree criada a partir de `docs/p19-identidade-visual` (que traz o spec); o PR vai para `develop-v2` depois que
  expersoft/archlens#44 entrar.
- Não tocar `scripts/lib/` (`render.mjs`, `layout.mjs`, `query*.mjs`, `view-build.mjs`, `store/`), `references/`,
  as skills nem `apps/gui/server/`.
- Iframe: nada de `allow-same-origin`; o tema do diagrama vai pela ponte (`send(frame, { type: 'theme' })`).
- Nenhum recurso de outra origem; a CSP de `apps/gui/server/headers.mjs` não muda.
- As variáveis de camada (`--biz`…`--oth` e `-s`) e o bloco `:root{--biz…}` ficam idênticos (o
  `layer-colors.test.ts` confere).
- Tokens (claro / escuro): `--bg` `#F3F4F2`/`#16191D`; `--panel` `#FFFFFF`/`#1E2227`; `--line` `#DDE0E3`/`#353B42`;
  `--muted` `#5F6670`/`#9AA1AB`; `--ink` `#22262B`/`#E8EAED`; `--sel` `#E8A33D`/`#E8A33D`; `--sel-soft`
  `#FBF1DF`/`#33270F`; `--sel-ink` `#5C3D06`/`#F2D49A`; `--seg` `#E9EBEC`/`#2A2F35`; `--line-strong`
  `#80878F`/`#6E757E`; `--sel-line` `#B26F00`/`#E8A33D`; `--accent` = `var(--sel)`.
- Escala de texto: 19, 14 (base), 13,5, 12,5, 11,5 px. Sem `text-transform: uppercase` nem `letter-spacing` em
  rótulos.
- Fonte: `'Atkinson Hyperlegible Next', system-ui, sans-serif`; mono: `'Atkinson Hyperlegible Mono', ui-monospace,
  monospace`.
- Textos fixados pelo spec (copiar literalmente):
  - convite do cartão: "Clique num elemento do diagrama para ver o que ele é e com quem se relaciona."
  - fora da visão: "Não aparece nesta visão"
  - busca com LLM: "Buscar elemento ou perguntar… (Ctrl+K)"; sem LLM: "Buscar elemento pelo nome (Ctrl+K)"
  - conversa sem LLM: "A busca por nome funciona. Para fazer perguntas em texto livre, quem administra precisa ligar
    um modelo de linguagem."
- Antes de cada commit: `npm --prefix apps/gui test` e `npm run lint` verdes. Ao final, também
  `npm --prefix apps/gui run test:e2e` e `npm run ci`.

## Review Focus

1. **Cartão fixado com a janela estreita:** abaixo de 1100 px o cartão fixado deve flutuar sem apagar a escolha
   guardada; ao alargar, volta a fixado. (Teste na Task 5.)
2. **Seleção trocada pelo iframe com editor sujo no Navegar editável:** o cartão não pode fechar nem trocar; o caminho
   `leaveBrowseEdit` atual continua valendo para o × e para o atalho. (Teste na Task 5.)
3. **Visão sem `notation` nem `level` conhecido no catálogo:** cai em ArchiMate, sem quebrar o Explorador; título sem
   " — " fica numa linha só. (Teste na Task 6.)
4. **Tema do diagrama nunca escolhido, com valor antigo gravado só em `archlens-theme`:** quem já tinha escolhido o
   tema do diagrama mantém a escolha; a interface não passa a herdá-la. (Teste na Task 3.)
5. **Erro de busca ou de carga com a barra de status sem a repetição de base e visão:** a mensagem continua visível
   no mesmo lugar. (Teste na Task 7.)

---

### Task 1: Tokens, fonte e foco

**Files:**
- Modify: `apps/gui/web/src/styles.css` (blocos `:root` de linhas 1–2, todos os usos de `--accent`, `--warn*`,
  `text-transform:uppercase`, `outline:0`)
- Modify: `apps/gui/web/src/main.tsx` (importar as fontes)
- Modify: `apps/gui/package.json` (dependências das fontes)
- Create: `apps/gui/web/src/tokens.test.ts`

**Interfaces:**
- Produces: as variáveis CSS da Global Constraints, usadas por todas as tasks seguintes; as classes `.seg` (grupo
  segmentado neutro) e `.primary` (ação principal: fundo `--ink`, texto `--panel`, negrito) disponíveis para qualquer
  botão.

- [ ] **Step 1: Escrever `tokens.test.ts`** (lê `styles.css` como o `layer-colors.test.ts` lê)

  Testes:
  - `tokens do tema claro`: o bloco `:root{` (o primeiro, não o de camadas) tem exatamente os valores claros da Global
    Constraints para os 11 tokens.
  - `tokens do tema escuro`: idem para `:root[data-theme="dark"]{`.
  - `contraste`: com uma função `contrast(a, b)` (fórmula WCAG de luminância relativa) no próprio teste, nos dois
    temas: `--ink` e `--muted` sobre `--panel` e `--bg` ≥ 4,5; `--sel-ink` sobre `--sel-soft` ≥ 4,5; `--line-strong`
    sobre `--panel`, `--bg` e `--seg` ≥ 3; `--sel-line` sobre `--panel`, `--bg` e `--sel-soft` ≥ 3.
  - `sem caixa alta`: `styles.css` não contém `text-transform:uppercase` nem `text-transform: uppercase`.
  - `foco visível`: contém `:focus-visible{outline:2px solid var(--sel-line);outline-offset:2px}` (espaços livres) e
    não contém `outline:0` em regra de foco sem anel.
  - `fonte`: a regra de `body` usa `'Atkinson Hyperlegible Next'` primeiro.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- tokens`
  Expected: FAIL nos tokens, no contraste (o `--muted` atual passa, os novos não existem) e na caixa alta.

- [ ] **Step 3: Instalar as fontes**

  Run: `npm --prefix apps/gui install --save-exact @fontsource/atkinson-hyperlegible-next@5.3.1 @fontsource/atkinson-hyperlegible-mono@5.3.1`
  Em `main.tsx`, importar só os pesos usados: `@fontsource/atkinson-hyperlegible-next/{400,500,700}.css` e
  `@fontsource/atkinson-hyperlegible-mono/400.css`, antes de `./styles.css`.

- [ ] **Step 4: Reescrever os tokens e as regras em `styles.css`**

  - Os dois blocos `:root` com os valores da Global Constraints; `--warn-bg` → `var(--sel-soft)`, `--warn` →
    `var(--sel-ink)` (mantém os nomes para não tocar cada uso).
  - `body`: fonte da Global Constraints, 14px/1.45. `code`, `.doc-win-ta`, `.np-doc-ta`, `.doc-diff`: a pilha mono.
  - Cada uso de `var(--accent)`: estado ligado (`.seg button.on`, `.toolbar button.on`, `.split-bar .seg button.on`,
    `.preview-tabs [role=tab].on`, `.doc-win-seg button.on`) vira o padrão neutro (fundo `--panel`, borda 1px
    `--line-strong`, negrito, sobre fundo `--seg`); barras e sublinhados de ativo (`.rail button.on`, `.history
    button.on`, `.dp-tabs button.on`, `.side-tabs button.on`, `.doc-win-nav [aria-current]`) usam `--sel-line`; links
    de texto (`.trail button`, `.dp .linkish`, `.doc-text a`, `.undo`, `.doc-sum`) usam `--ink` sublinhado; botões de
    envio e confirmação (`.plan-chat .send`, `.doc-win-act button.primary`) usam o padrão `.primary`.
  - Bordas de `button`, `input`, `select`, `textarea` e `.seg`: `--line-strong`.
  - Rótulos em caixa alta (`.ph`, `.tag`, `.dp h3`, `.np-toggle`, `.history .k`, `.answer h4`, `.delta-panel h3`,
    `.doc-win-nav-t`): sem `text-transform` e sem `letter-spacing`, 13,5px negrito, cor `--ink`.
  - `:focus-visible` global da Global Constraints; trocar os `outline:0`/`outline:none` de foco (`.menu .mi:focus`,
    `.split-handle:focus-visible`, `.apply-dialog:focus`, `.doc-win-ta`) por fundo mais o anel.
  - Sombras de sobreposição: `0 12px 32px rgba(34,38,43,.14)`; no escuro, `rgba(0,0,0,.45)`.

- [ ] **Step 5: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS, incluindo `layer-colors.test.ts` sem mudança.

- [ ] **Step 6: Commit**

  ```bash
  git add apps/gui/package.json apps/gui/package-lock.json apps/gui/web/src/main.tsx apps/gui/web/src/styles.css apps/gui/web/src/tokens.test.ts
  git commit -m "feat(gui): tokens da identidade nova, fonte Atkinson e foco visível (P19)"
  ```

### Task 2: Ícones SVG e marca

**Files:**
- Modify: `apps/gui/web/src/icons.tsx`
- Modify: `apps/gui/web/public/favicon.svg`
- Modify: `apps/gui/web/src/Shell.tsx`, `AlertBadge.tsx`, `NodeCard.tsx`, `Explorer.tsx`, `DocWindow.tsx`,
  `Details.tsx`, `App.tsx:515`, `plan/NodePanel.tsx:81`, `plan/DeltaPanel.tsx:16,19`, `plan/ApplyDialog.tsx:36`
- Create: `apps/gui/web/src/icons.test.tsx`

**Interfaces:**
- Produces, em `icons.tsx`, cada um `(p: { size?: number }) => JSX.Element`, `<svg>` com `viewBox="0 0 24 24"`,
  `stroke="currentColor"`, `strokeWidth={1.5}`, `fill="none"`, `aria-hidden="true"`, `focusable="false"`, e
  `data-icon="<nome>"`: `ChatIcon` (conversa), `ViewsIcon` (camadas empilhadas), `HistoryIcon`, `SunIcon`, `MoonIcon`,
  `CloseIcon`, `PinIcon`, `ChevronDownIcon`, `ChevronRightIcon`, `PlayIcon`, `WarnIcon`, `EditIcon`, `UndoIcon`,
  `CheckIcon`, `LinkIcon`, `QuoteIcon`, `TableIcon`, `ListIcon`. `InfoIcon` continua (passa a 1,5). `ArchlensMark`
  muda de desenho (abaixo).

- [ ] **Step 1: Escrever `icons.test.tsx`**

  - `cada ícone é SVG decorativo`: renderiza cada export acima; o `<svg>` tem `aria-hidden="true"`,
    `data-icon` igual ao nome esperado e `stroke-width="1.5"`.
  - `marca nova`: `ArchlensMark` tem `viewBox="0 0 22 22"`, um `<circle cx="11" cy="11" r="9">` sem preenchimento e
    um `<circle cx="13.5" cy="8.5" r="3.6">` com `fill="var(--sel)"`.
  - `sem glifo como ícone`: lê como texto os `.tsx` de `web/src` e `web/src/plan` (fora `*.test.tsx`) e falha se
    algum contém um destes caracteres: 💬 🗂 ⓘ ☀ ☾ ⚠ ▾ ▸ ★ ✎ ↶ ✓ ✕ 🔗 ⊞ ❝ ☰. (Setas `→` em frases e o `−` dos
    marcadores de mudança do delta, `DeltaPanel.tsx:5,6,67`, são texto e ficam.)

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- icons`
  Expected: FAIL (ícones não exportados; glifos presentes).

- [ ] **Step 3: Implementar os ícones e a marca em `icons.tsx`**

  `ArchlensMark({ size = 22 })`: `viewBox="0 0 22 22"`, círculo (11, 11) r 9, `stroke="currentColor"`
  `strokeWidth={2}`, `fill="none"`; ponto (13,5; 8,5) r 3,6 `fill="var(--sel)"`. `favicon.svg`: o mesmo desenho, com
  `stroke="#22262B"` e `fill="#E8A33D"` fixos.

- [ ] **Step 4: Trocar cada glifo pelo ícone**

  Shell: 💬 → `ChatIcon`, 🗂 → `ViewsIcon`, ☀/☾ → `SunIcon`/`MoonIcon` (ⓘ some na Task 5). Diagram: ☀/☾ (a Task 4
  move o botão). AlertBadge: ⚠ → `WarnIcon` (o nome acessível "Avisos da visão (N)" não muda). NodeCard e
  Explorer: ▾/▸ → `ChevronDownIcon`/`ChevronRightIcon`; ★ sai (Task 6 refaz a lista). ✎ → `EditIcon` mantendo o
  texto "Editar" ao lado. DeltaPanel ↶ → `UndoIcon`. ApplyDialog ✓/✕ → `CheckIcon`/`CloseIcon`. DocWindow: 🔗
  `LinkIcon`, ⊞ `TableIcon`, ❝ `QuoteIcon`, ☰ `ListIcon`, ✕ `CloseIcon`, com o mesmo `aria-label`/`title` de hoje.
  Ajuste os testes existentes que procuram o glifo por texto para procurar pelo nome acessível.

- [ ] **Step 5: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS.

- [ ] **Step 6: Commit**

  ```bash
  git add apps/gui/web
  git commit -m "feat(gui): ícones SVG no lugar de emoji e glifos, marca nova (P19)"
  ```

### Task 3: Herança dos temas invertida

**Files:**
- Modify: `apps/gui/web/src/theme.ts`
- Create: `apps/gui/web/src/theme.test.ts`

**Interfaces:**
- Consumes: `useStoredState` de `store.ts`.
- Produces: `useTheme(): [Theme, (t: Theme) => void]` (interface: escolha própria em `archlens-gui-theme`, senão o
  tema do sistema; **não** lê mais `archlens-theme`) e `useDiagramTheme(uiTheme: Theme): [Theme, (t: Theme) => void]`
  (diagrama: escolha em `archlens-theme`, senão `uiTheme`, acompanhando-o enquanto não houver escolha). `App.tsx:39`
  passa a chamar `useDiagramTheme(theme)`.

- [ ] **Step 1: Escrever `theme.test.ts`** (com `renderHook`)

  - `interface sem escolha usa o sistema, não o diagrama`: com `archlens-theme = "dark"` gravado e sistema claro,
    `useTheme()` devolve `'light'`.
  - `diagrama sem escolha acompanha a interface`: sem `archlens-theme`, `useDiagramTheme('dark')` devolve `'dark'`;
    re-render com `'light'` devolve `'light'`.
  - `diagrama com escolha fica independente`: depois de `setDiagram('light')`, re-render com `uiTheme = 'dark'`
    devolve `'light'`, e `localStorage['archlens-theme'] === 'light'`.
  - `escolha antiga preservada`: com `archlens-theme = "dark"` gravado, `useDiagramTheme('light')` devolve `'dark'`.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- theme`
  Expected: FAIL nos dois primeiros (hoje a interface herda o diagrama e o diagrama segue o sistema).

- [ ] **Step 3: Implementar em `theme.ts`**

  `useDiagramTheme` guarda `string | null` (`null` = nunca escolhido) e devolve `uiTheme` quando `null`.

- [ ] **Step 4: Rodar e ver passar; ajustar `App.tsx:39`**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/gui/web/src/theme.ts apps/gui/web/src/theme.test.ts apps/gui/web/src/App.tsx
  git commit -m "feat(gui): tema do diagrama acompanha a interface até ser escolhido (P19)"
  ```

### Task 4: Barra do diagrama agrupada e controle do canto

**Files:**
- Modify: `apps/gui/web/src/Diagram.tsx`, `apps/gui/web/src/App.tsx:640-656` (trilha), `styles.css`
- Modify: `apps/gui/web/src/Diagram.test.tsx`

**Interfaces:**
- Consumes: ícones da Task 2.
- Produces: `DiagramProps.trail?: ReactNode` (renderizado à esquerda da barra; o `nav[aria-label="Trilha"]` de
  `App.tsx` passa a ir por essa prop, com o mesmo `aria-label`). Nomes acessíveis: grupo `role="group"`
  `aria-label="Mostrar no diagrama"` com Fluxo, Rótulos, Legenda, Matriz (`aria-pressed` como hoje); botão
  "Animar"; botão "Exportar" com `aria-haspopup="menu"` abrindo `role="menu"` com itens "Exportar SVG" e
  "Exportar PNG"; botão "Apresentar" com a classe `.primary`; o controle do canto `role="toolbar"`
  `aria-label="Controles do diagrama"` com "Ajustar" e o botão do tema com `aria-label` "Tema do diagrama: claro"
  ou "Tema do diagrama: escuro" (o tema atual). O botão do glossário, se houver, fica ao lado de Animar.

- [ ] **Step 1: Reescrever os testes de `Diagram.test.tsx`**

  - `alternâncias num grupo`: `getByRole('group', { name: 'Mostrar no diagrama' })` contém os quatro botões.
  - `exportar é menu`: clicar "Exportar" mostra `menuitem` "Exportar SVG" e "Exportar PNG"; clicar em "Exportar
    SVG" manda `{ type: 'act', act: 'svg' }` ao iframe (espiar `postMessage` do `contentWindow`, como os testes atuais
    fazem) e fecha o menu; Esc fecha o menu.
  - `tema do diagrama no canto`: dentro de `getByRole('toolbar', { name: 'Controles do diagrama' })`, o botão "Tema do
    diagrama: claro" chama `onThemeChange('dark')`.
  - `trilha na barra`: com `trail={<nav aria-label="Trilha">x</nav>}`, a trilha fica dentro de
    `getByRole('toolbar', { name: 'Ferramentas do diagrama' })`.
  - O teste antigo de "Alternar tema do diagrama" com ☀/☾ é substituído por este, não apagado sem substituto.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- Diagram`
  Expected: FAIL.

- [ ] **Step 3: Implementar em `Diagram.tsx` e mover a trilha em `App.tsx`**

  Menu Exportar: estado local, fecha com Esc, clique fora e `blur` da janela (mesmo padrão de `AlertBadge`). O
  controle do canto é `position:absolute` no canto inferior esquerdo de `.diagram`, acima do iframe (`z-index` acima
  de `.busy`).

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS (ajuste `App.test.tsx` onde ele procura a trilha ou "Alternar tema do diagrama").

- [ ] **Step 5: Commit**

  ```bash
  git add apps/gui/web/src
  git commit -m "feat(gui): barra do diagrama agrupada, exportar em menu e controle do canto (P19)"
  ```

### Task 5: Cartão do elemento flutuante com alfinete

**Files:**
- Create: `apps/gui/web/src/card.ts`
- Modify: `apps/gui/web/src/Shell.tsx`, `apps/gui/web/src/App.tsx` (`rightContent`, seleção), `Details.tsx`,
  `styles.css`
- Modify: `apps/gui/web/src/Shell.test.tsx`, `App.browseEdit.test.tsx:390-425`, `Details.test.tsx`

**Interfaces:**
- Produces:
  - `card.ts`: `useCardPinned(): [boolean, (v: boolean) => void]` (chave `archlens-card-pinned`, padrão `false`) e
    `NARROW_PX = 1100`.
  - `ShellProps.card: { pinned: boolean; selection: string | null }` no lugar do trilho direito. O Shell mostra o
    cartão quando `right` (estado `archlens-right`, como hoje) e (`pinned` ou `selection !== null`). Modo efetivo:
    fixado só se `pinned` e largura ≥ `NARROW_PX`. O `<aside data-testid="side-right">` continua sendo o cartão nos
    dois modos, com `data-mode="floating"` ou `data-mode="pinned"`. Quando `selection` muda para um id não nulo,
    `right` volta a `true`.
  - `DetailsProps.headerActions?: ReactNode` (botões no cabeçalho colorido) e `DetailsProps.inView: boolean` (o
    elemento está na visão aberta).
  - Em `App.tsx`: `clearSelection(): void` (respeita `leaveBrowseEdit()`; zera `selected`; manda
    `{ type: 'select', id: null }` ao iframe) e os botões do cabeçalho: alfinete (`aria-label` "Fixar o cartão ao
    lado" ou "Soltar o cartão", `aria-pressed`) e × (`aria-label` "Fechar o cartão", chama `clearSelection`).

- [ ] **Step 1: Reescrever os testes do Shell (`Shell.test.tsx`)**

  - `flutua por padrão`: com `card={{ pinned: false, selection: 'x' }}`, `side-right` tem `data-mode="floating"`;
    com `selection: null`, não existe.
  - `fixado mostra coluna mesmo sem seleção`: `pinned: true, selection: null` → `side-right` com
    `data-mode="pinned"`.
  - `atalho esconde sem depender da seleção`: Ctrl+Alt+B esconde `side-right`; de novo mostra. Com `canHideRight`
    devolvendo `false`, não esconde.
  - `nova seleção mostra de novo`: escondido pelo atalho, re-render com outra `selection` → `side-right` volta.
  - `janela estreita`: com `pinned: true`, disparar `resize` com `innerWidth = 1000` → `data-mode="floating"`;
    `innerWidth = 1400` → `data-mode="pinned"`; `localStorage['archlens-card-pinned']` não muda. A lateral esquerda
    fecha abaixo de 1100 e volta ao valor anterior acima.
  - `sem trilho direito`: não existe botão "Detalhes".

- [ ] **Step 2: Testes de `Details.test.tsx` e `App.browseEdit.test.tsx`**

  - Details: `fora da visão`: com `inView={false}` e um `card`, mostra "Não aparece nesta visão" e não mostra
    "Nesta visão"; sem `nodeId`, mostra o convite da Global Constraints; os `headerActions` aparecem dentro do
    `header`.
  - App: `× limpa a seleção`: com um elemento selecionado, clicar "Fechar o cartão" some com `side-right` e manda
    `select null` ao iframe. `alfinete lembra`: clicar "Fixar o cartão ao lado", desmontar e montar de novo →
    `data-mode="pinned"`. `editor sujo segura o ×`: com o editor de propriedades sujo, "Fechar o cartão" pergunta (o
    mesmo `confirm` que os testes atuais de `leaveBrowseEdit` usam) e, recusado, mantém o cartão e a seleção.
  - Os testes atuais que clicam no botão "Detalhes" (`App.browseEdit.test.tsx:395-422`) passam a usar o atalho
    Ctrl+Alt+B, mantendo o que verificam.

- [ ] **Step 3: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- Shell Details App.browseEdit`
  Expected: FAIL.

- [ ] **Step 4: Implementar**

  - `Shell.tsx`: tira o `nav.rail.r`; o cartão flutuante é absoluto dentro de `main.center`, 16px das bordas, abaixo
    da barra do diagrama (48px), 360px de largura, raio 10, sombra; fixado, é a coluna de 360px de hoje. `narrow()`
    vira estado atualizado num listener de `resize`.
  - `App.tsx`: `useCardPinned()`, `clearSelection`, os dois botões em `headerActions`, `inView` a partir de
    `viewData.nodes[selected]`; tira o `<div className="ph">Detalhes</div>`.
  - `Details.tsx`: cabeçalho com o nome (19px) e o tipo numa linha (C4 e ArchiMate juntos, como texto, não chips);
    `inView` decide entre a seção "Nesta visão" e o aviso; o texto sem seleção vira o convite.

- [ ] **Step 5: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS.

- [ ] **Step 6: Commit**

  ```bash
  git add apps/gui/web/src
  git commit -m "feat(gui): cartão do elemento flutuante, com alfinete para fixar ao lado (P19)"
  ```

### Task 6: Explorador agrupado por notação

**Files:**
- Create: `apps/gui/web/src/viewGroups.ts`, `apps/gui/web/src/viewGroups.test.ts`
- Modify: `apps/gui/web/src/Explorer.tsx`, `App.tsx` (prop da visão aberta), `styles.css`

**Interfaces:**
- Consumes: `ViewEntry` de `api.ts`; `LAYER_VAR` de `labels.ts`.
- Produces:
  - `interface ViewRow { key: string; title: string; subtitle: string | null; depth: 0 | 1 | 2 | 3; layerVar: string | null; entry: ViewEntry }`
  - `groupViews(views: ViewEntry[]): { c4: ViewRow[]; archimate: ViewRow[] }`
  - `ExplorerProps.activeTitle?: string` (título da visão aberta; o App passa `view?.title`).

- [ ] **Step 1: Escrever `viewGroups.test.ts`**

  - `notação pela spec`: `{ notation: 'c4', level: 'x' }` vai para `c4`; `{ notation: 'archimate', level: 'container' }`
    vai para `archimate`.
  - `notação pelo level`: sem `notation`, `level` C4 (`landscape`, `context`, `container`, `component`, `dynamic`,
    conforme `references/views.md`) vai para `c4`; sem `notation` nem `level`, vai para `archimate`.
  - `profundidade C4`: `landscape` 0, `context` 1, `container` 2, `component` 3, `dynamic` 0.
  - `título em duas linhas`: "Contexto — Plataforma de E-commerce" → `title` "Contexto", `subtitle` "Plataforma de
    E-commerce"; "Plataformas" → `subtitle` `null`.
  - `quadradinho de camada`: `viewpoint` `business` → `biz`, `application` e `application-cooperation` → `app`,
    `technology` → `tech`, `strategy` → `str`, `motivation` → `mot`, `implementation-migration` → `impl`;
    `layers: ['technology']` → `tech`; `implementation-deployment` → `null`; `layers` com duas → `null`.
  - `ordem preservada` dentro de cada grupo.

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- viewGroups`
  Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implementar `viewGroups.ts` e o novo `Explorer`**

  Explorer: grupo "C4" e grupo "ArchiMate", cada um só se tiver linhas; dentro deles, salvas e depois sugeridas
  (sugeridas com o texto "Sugerida" em `--muted` à direita); recuo de 16px por nível com guia vertical de 1,5px
  `--line`; quadradinho de 10px com fundo `--{layerVar}` e borda `--{layerVar}-s`; linha ativa (título igual a
  `activeTitle`) com fundo `--sel-soft` e barra `--sel-line`, `aria-current="page"`. O título "Explorador" (`.ph`)
  sai. Filtro e árvore de elementos ficam abaixo, como hoje.

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS (ajuste testes do App que procuram "★ " no texto das visões).

- [ ] **Step 5: Commit**

  ```bash
  git add apps/gui/web/src
  git commit -m "feat(gui): Explorador agrupado por C4 e ArchiMate, com níveis e camadas (P19)"
  ```

### Task 7: Barra de cima e textos

**Files:**
- Modify: `apps/gui/web/src/App.tsx:564` (`shownStatus`) e o `.ph` "Conversa e histórico", `Shell.tsx`
  (placeholder), `Conversation.tsx:130-135`
- Modify: `apps/gui/web/src/Conversation.test.tsx:40,46`, `Shell.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces: `ShellProps.askEnabled?: boolean` (decide o placeholder da busca); `shownStatus = hist.error ?? notice ??
  ''` quando há visão (quando não há visão, continua mostrando `status` na área vazia, como hoje).

- [ ] **Step 1: Testes**

  - Shell: `placeholder com LLM` e `sem LLM` com os textos da Global Constraints.
  - Conversation: sem LLM e sem motivo, mostra o texto da Global Constraints; com `offReason`, o mesmo texto visível e
    o motivo no `title` do elemento (`getByTitle(offReason)`); os textos antigos não aparecem mais.
  - App: `status sem repetição`: com uma visão aberta e sem erro, o `.status` está vazio (não contém o nome da
    base); `erro continua visível`: uma busca sem resultado mostra "nada encontrado para" no `.status`.
  - App: o painel esquerdo não tem o texto "Conversa e histórico" visível (o nome acessível do botão do trilho
    continua).

- [ ] **Step 2: Rodar e ver falhar**

  Run: `npm --prefix apps/gui run test:web -- Shell Conversation App.test`
  Expected: FAIL.

- [ ] **Step 3: Implementar**

  Com a busca ligada e a conversa vazia, a dica abaixo da caixa diz "Pergunte o que sustenta um produto, o que
  depende de um sistema ou o que mudou." no lugar de "via <modelo>" (o modelo vai para o `title`).

- [ ] **Step 4: Rodar e ver passar**

  Run: `npm --prefix apps/gui test && npm run lint`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/gui/web/src
  git commit -m "feat(gui): status sem repetição, busca e conversa sem instrução de CLI (P19)"
  ```

### Task 8: e2e, spec da GUI e verificação final

**Files:**
- Modify: `apps/gui/e2e/smoke.test.mjs:97-111`, `apps/gui/e2e/isolation.test.mjs:118`
- Modify: `docs/superpowers/specs/2026-10-28-archlens-gui-design.md` (nota no topo e seção "Front")

**Interfaces:**
- Consumes: os nomes acessíveis das Tasks 4 e 5.

- [ ] **Step 1: Atualizar e acrescentar casos no e2e (`smoke.test.mjs`)**

  - Os passos de tema usam "Alternar tema" (interface) e "Tema do diagrama: …" (canto), conferindo o atributo
    `data-theme` em vez do glifo.
  - `sem outra origem`: registrar `page.on('request')` desde o início e, ao fim, nenhuma URL fora de `srv.url`
    (descontando `data:`, `blob:` e `about:`).
  - `diagrama ocupa 75%`: com viewport 1440 × 900, lateral esquerda aberta e um elemento selecionado (cartão
    flutuante), a largura do `iframe[title="Diagrama"]` ≥ 0,75 × 1440.
  - `foco visível`: `Tab` até um botão da barra; `getComputedStyle(document.activeElement).outlineStyle === 'solid'`.
  - `isolation.test.mjs:118`: o botão do tema do diagrama agora está no controle do canto.

- [ ] **Step 2: Rodar o e2e**

  Run: `npm --prefix apps/gui run test:e2e`
  Expected: PASS (inclui `xss`, `isolation` e `standalone` sem mudança de comportamento).

- [ ] **Step 3: Atualizar o spec da GUI**

  Nota no topo apontando para o spec do corte 1. Na seção "Front": cartão flutuante com alfinete no lugar da lateral
  fixa, barra agrupada, controle do canto com o tema do diagrama, nova regra de herança dos temas, Explorador por
  notação.

- [ ] **Step 4: Verificação completa**

  Run: `npm run ci && npm --prefix apps/gui test && npm --prefix apps/gui run build && npm run check-docs`
  Expected: tudo verde. Suba `bin/archlens serve examples/loja-online/architecture` e confira os dois temas a 1440 px
  e a 1000 px contra o mock (peça o link ao dono).

- [ ] **Step 5: Commit**

  ```bash
  git add apps/gui/e2e docs/superpowers/specs/2026-10-28-archlens-gui-design.md
  git commit -m "test(gui): e2e da identidade nova; spec da GUI atualizado (P19)"
  ```
