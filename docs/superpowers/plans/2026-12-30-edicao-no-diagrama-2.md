# Edição no diagrama, entrega 2 (o diagrama): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ao selecionar um nó, em ArchiMate ou C4, uma barra de ícones permite editar nome e descrição, mudar o ciclo de vida, criar e excluir, com o impacto à vista e tudo desfazível em Mudanças.

**Architecture:** O diagrama só diz onde está o nó selecionado e pinta de vermelho o que lhe mandam. A barra e os cartões são da GUI, desenhados por cima do iframe. Um módulo único (`useNodeEdit`) guarda qual cartão está aberto e faz as edições; a barra, o menu de contexto, Detalhes e, na entrega 3, a árvore só o chamam.

**Tech Stack:** React 18, vitest, Playwright já instalado, o cliente do diagrama em TypeScript. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-edicao-no-diagrama-design.md` (seções "A barra no nó", "Criar pelo diagrama", "Elemento sem ligação", "Nomes repetidos", "Excluir ou aposentar", "Depois de cada mudança" e "Na tela")

**O que muda para quem usa:** a edição pelo diagrama. A criação pela árvore é a entrega 3.

## Global Constraints

- Linha v1: branch a partir de `origin/next` com a entrega 1; um PR para a `next`.
- O iframe segue sem `allow-same-origin`; nada de `on*=` nem recurso externo no HTML gerado. As mensagens levam só identificadores, números e booleanos, validados nos dois lados. Nada de edição entra no diagrama.
- O HTML exportado e o `archlens render` ficam iguais: os snapshots de render não mudam.
- Mudou `scripts/lib/render/client/`: `npm run client`.
- Sem permissão de planejar, sem planejamento ou numa base sem suporte, nada disto aparece.
- Excluir e Aposentar sempre passam por um cartão da GUI, também pelo teclado.
- Nenhuma regra de modelagem na tela: tipos da paleta, nomes e impacto vêm do servidor.
- `App.tsx` até 350 linhas; os outros arquivos de `web/src` até 500 (fora testes e `styles.css`).
- Cores e fontes pelas variáveis de `styles.css`; ícones no traço de `icons.tsx`. Contraste e foco visível como nos testes de hoje. Movimento reduzido respeitado.
- Textos em português; comentários em inglês. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`.

## Decisões deste plano

1. **`mark` leva só elementos.** O diagrama pinta também as linhas com uma ponta neles, que são as que somem. Dispensa casar relações da base com as linhas da visão.
2. **No impacto, "N delas não aparecem nesta visão"** no lugar de "só visíveis em ArchiMate". A tela sabe o que a visão aberta mostra, e a frase vale nas duas notações.
3. **A moldura do sistema C4 fica selecionável só dentro da GUI,** pelo título, com os atributos postos pelo cliente. O HTML exportado não muda.
4. **O cartão fica preso ao nó enquanto está aberto;** zoom e arrasto o levam junto. Se o nó sai da tela, o cartão encosta na borda, sem perder o texto.
5. **Um clique no ciclo de vida guarda e fecha o cartão.**
6. **Ícones, em ordem:** Editar, Ciclo de vida, Novo, Excluir. O "Ligar" do P15-2 entra entre Novo e Excluir; não se reserva espaço vazio.

## Review Focus

1. **Nome digitado e a visão redesenhada por outro motivo** (base mudou, chat terminou, notação trocada): o cartão e o texto continuam. (Tarefas 4 e 7)
2. **Delete ou F2 com o foco num campo, num menu ou no cartão:** só o campo recebe. (Tarefa 7)
3. **Exclusão confirmada depois de o rascunho mudar noutra aba:** o impacto mostrado já não é o de agora; pede de novo. (Tarefa 5)
4. **Nó minúsculo, nó maior que a tela e nó colado na borda:** a barra aparece inteira e clicável. (Tarefa 3)
5. **Trocar de base ou perder a sessão com o cartão aberto:** pergunta antes, ou guarda o texto; nenhuma edição cai na base nova. (Tarefas 4 e 7)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/render/messages.ts`, `client/box.ts` (novo), `client/{bridge,zoom,trace,main}.ts` | Mensagens; posição, vermelho, molduras, teclas |
| `web/src/bridge.ts`, `web/src/center/useBridge.ts` | Validar e encaminhar |
| `web/src/edit/useNodeEdit.ts` (novo) | Cartão aberto, edições, recusas |
| `web/src/edit/NodeBar.tsx`, `edit/Popover.tsx`, `edit/place.ts` (novos) | Barra e cartões no lugar certo |
| `web/src/edit/EditCard.tsx`, `LifeCard.tsx`, `NewCard.tsx`, `RemoveCard.tsx`, `Held.tsx` (novos) | Os cartões |
| `web/src/edit/palette.ts` (novo) | Paleta do servidor em pt-BR, por camada e lugar |
| `web/src/ContextMenu.tsx`, `right/DetailsPane.tsx` | As mesmas ações |
| `web/src/plan/DeltaPanel.tsx`, `plan/ScreenConflictDialog.tsx`, `plan/Questions.tsx` (novo) | Desfazer por campo, conflitos, perguntas |

Os caminhos `web/` são de `apps/gui/`. Rodar: `npx vitest run <arquivo>` em `apps/gui`; o cliente, `node --test tests/client-*.test.mjs` na raiz.

---

### Task 1: o diagrama diz onde está o nó

**Files:**
- Create: `scripts/lib/render/client/box.ts`
- Modify: `scripts/lib/render/messages.ts`, `client/bridge.ts`, `client/zoom.ts`, `client/trace.ts`, `client/main.ts`, estilos do cliente; `client.gen.ts` por `npm run client`
- Test: `tests/client-page.test.mjs` (abre o Chromium), `tests/client-html.test.mjs`

**Interfaces:**
- Produces:

```ts
// DiagramEvent
| { type: 'box'; id: string | null; x: number; y: number; w: number; h: number; visible: boolean }
// HostMessage
| { type: 'mark'; ids: string[] }
// client/box.ts
/** Tells where the chosen node or frame is, at most once per frame; nothing when neither the place nor the node changed. */
export function postBox(): void
export function selectFrame(id: string): void
```

`x, y, w, h` em px da página do iframe. `visible`: há pelo menos 24 × 24 px dele na tela e não se está arrastando. `mark` põe a classe `gone` nos nós, molduras e linhas com ponta em `ids`; vazio limpa; trocar de visão limpa. `key` passa a levar `F2` e `Delete`, sem Ctrl/Meta/Alt, só com algo selecionado.

- [ ] **Step 1: testes que falham:**
  - `selecionar manda box com o retângulo do nó (±1 px de getBoundingClientRect)`; `roda do mouse manda box novo, no máximo um por quadro`; `arrastar manda visible false e, ao soltar, o lugar novo`; `limpar a seleção manda id null`; `redimensionar manda de novo`.
  - `clique na etiqueta da moldura e no título do sistema C4 seleciona, com contorno; Enter também`; `select do host com o id de uma moldura destaca e não limpa`; `contextmenu na moldura manda context`.
  - `mark pinta nós e linhas com ponta neles; vazio limpa; não mexe na seleção`.
  - `F2 e Delete só com seleção`; `fora da GUI (sem embutir): nada é mandado, o título do sistema não vira botão`.
  - Os snapshots de `render*.test.mjs` passam sem atualização.
- [ ] **Step 2:** FAIL. **Step 3:** implementar; `postBox` sai de `setVB`, `trace`, `clearTrace`, `selectFrame`, do fim do arrasto e de `watchSize`. `npm run client`. **Step 4:** PASS, `npm run check-client`. **Step 5: commit** `Diagrama: posição do nó, molduras selecionáveis e destaque do que sai`.

### Task 2: a ponte na GUI

**Files:**
- Modify: `web/src/bridge.ts`, `web/src/center/useBridge.ts`, `web/src/center/Center.tsx`
- Test: `web/src/bridge.test.ts`, `web/src/center/Center.test.tsx`

**Interfaces:**
- Produces: `useSelection()` ganha `box: Box | null` (`{ id, x, y, w, h, visible }`, só do nó escolhido) e `mark(ids: string[])`. `useBridge` recebe `onKey(key: 'F2' | 'Delete')`. `drawsIt` vale para molduras e sistemas em volta.

- [ ] **Step 1: testes que falham:** `parseMessage: box com id longo demais, número não finito, w ou h negativos → null`; `key F2 e Delete passam; com Ctrl ou outra tecla, não`; `box de outro nó que não o escolhido é ignorado`; `outra página: box volta a null até o ready`; `selecionar uma moldura pela árvore destaca no diagrama`; `no mapa resumido nada disto acontece`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: a ponte leva a posição do nó e o que sai`.

### Task 3: a barra

**Files:**
- Create: `web/src/edit/place.ts`, `web/src/edit/NodeBar.tsx`, `web/src/edit/Popover.tsx`
- Modify: `web/src/icons.tsx`, `web/src/styles.css`
- Test: `web/src/edit/place.test.ts`, `web/src/edit/NodeBar.test.tsx`

**Interfaces:**
- Produces:

```ts
export interface Size { w: number; h: number }
/** Above the node, else below, else inside its top; always whole inside `stage`. */
export function place(box: Box, size: Size, stage: Size, gap?: number): { x: number; y: number; side: 'above' | 'below' | 'inside' }
export type CardKind = 'edit' | 'life' | 'new' | 'remove';
export function NodeBar(p: { box: Box; stage: Size; name: string; open: CardKind | null; lock: Lock; undo?: { label: string; run(): void }; onOpen(k: CardKind): void }): JSX.Element | null
export function Popover(p: { box: Box; stage: Size; label: string; onClose(): void; children: ReactNode })
```

- [ ] **Step 1: testes que falham:**
  - `place`: nó no meio, colado no topo, maior que a tela, minúsculo, no canto; em todos, `0 ≤ x ≤ stage.w − size.w` e idem em y.
  - Barra: `role="toolbar"` com nome `Editar <nome>`; quatro botões com nome acessível; setas, Home e End entre eles, um só no Tab; `visible false` não desenha; `lock` desabilita com o motivo no `title`; com `undo`, só ele, com o texto dado (`Desfazer a exclusão de Plataforma de E-commerce`).
  - Cartão: foco entra no primeiro campo, volta ao botão ao fechar; Esc fecha; clique no diagrama não perde texto (quem fecha decide).
- [ ] **Step 2:** FAIL. **Step 3:** implementar; alvo de 32 px no mínimo. **Step 4:** PASS. **Step 5: commit** `GUI: barra de ícones no nó`.

### Task 4: editar e ciclo de vida

**Files:**
- Create: `web/src/edit/useNodeEdit.ts`, `web/src/edit/EditCard.tsx`, `web/src/edit/LifeCard.tsx`, `web/src/edit/Held.tsx`
- Modify: `web/src/draft/session.ts` (`Done` leva `created?`, `held?` e `also?`)
- Test: um `.test.tsx` por componente, `web/src/edit/useNodeEdit.test.tsx`

**Interfaces:**
- Consumes: `session.edit`, `toDraft`, `planElement`, `Held` de `api.ts`.
- Produces:

```ts
export interface NodeEdit {
  /** Null while nothing is open. `start`: what the card began from, as the draft leaves it. */
  card: { kind: CardKind; id: string; start: { name: string; description: string; status: EditStatus } } | null;
  busy: boolean; error: string | null; held: Held[];
  open(kind: CardKind, id: string): Promise<void>;
  close(): void;
  rename(name: string, description: string, distinct?: boolean): Promise<void>;
  status(s: EditStatus): Promise<void>;
  remove(): Promise<void>;
  create(op: CreateOp): Promise<string[]>;
  undo(id: string, field?: string): Promise<void>;
}
export function useNodeEdit(p: { source: Source | null; session: DraftSession | null; toDraft(): Promise<void>; lock: Lock; onDirty(d: boolean): void }): NodeEdit
export const LIFE: [EditStatus, string][] // Em discussão, Planejado, Ativo, Obsoleto, Aposentado
```

- [ ] **Step 1: testes que falham:**
  - `abre com o nome e a descrição do rascunho, mesmo em Gravado, que passa a Com mudanças`; `Enter no nome salva; Ctrl/Meta+Enter na descrição salva; Esc cancela`; `sem mudança, salvar só fecha`; `nome vazio: "Dê um nome ao elemento." e nada é pedido`.
  - `held alias: "Comprador é um nome antigo de Cliente", com Abrir, sem "É outro"`; `held alike: "Já existe …" ou "Parecido com …", com Abrir e "É outro, salvar"`, que manda `distinct`.
  - `ciclo de vida: o atual marcado; um clique guarda e fecha; Aposentado abre o cartão de confirmação`.
  - `erro do servidor aparece no cartão e o texto fica`; `outra fonte ou desenho novo com o cartão aberto: texto intacto`; `outra base: fecha, e a resposta que chega depois não abre nada`.
  - `onDirty true só com texto diferente do inicial`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: editar nome, descrição e ciclo de vida no nó`.

### Task 5: excluir e aposentar

**Files:**
- Create: `web/src/edit/RemoveCard.tsx`
- Modify: `web/src/edit/useNodeEdit.ts`
- Test: `web/src/edit/RemoveCard.test.tsx`

**Interfaces:**
- Consumes: `planImpact`, `sel.mark`, `viewData`.
- Produces: `RemoveCard({ name, unit, action, impact, viewData, busy, error, onRemove, onRetire, onCancel })`. `useNodeEdit` guarda o `rev` do rascunho em que o impacto foi lido; se mudou, lê de novo e pede outra confirmação.

Textos: `Excluir <nome>?`; `Somem junto <n> elementos dentro dele e <n> relações, <n> delas não aparecem nesta visão.`; `<n> elementos ficam sem unidade.`; `<n> visões salvas mudam; <n> deixa de existir: <título>.`; `Nada mais muda.`; botões `Excluir`, `Aposentar no lugar`, `Cancelar`. Ao aposentar: `Aposentar <nome>?`, `O registro e as relações ficam. Ele deixa de aparecer nas visões comuns.`, `<n> visões salvas deixam de mostrá-lo` com os nomes. Singular e plural corretos.

- [ ] **Step 1: testes que falham:** cada texto com 0, 1 e 2; os números abrem listas de nomes; `mark` recebe o elemento e os de dentro, e é limpo ao fechar, confirmar e trocar de nó; `refused esconde o botão e mostra o motivo`; `impacto ainda carregando: Excluir desabilitado`; `rascunho mudou depois do impacto: nada é gravado e o cartão mostra o novo`; `foco inicial em Cancelar`; `criado no rascunho: sem "Aposentar no lugar"`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: excluir e aposentar com o impacto à vista`.

### Task 6: novo

**Files:**
- Create: `web/src/edit/palette.ts`, `web/src/edit/NewCard.tsx`
- Test: `web/src/edit/palette.test.ts`, `web/src/edit/NewCard.test.tsx`

**Interfaces:**
- Consumes: `getPalette` (uma vez por sessão), `LAYERS`, `ARCHIMATE_PT`, `C4_PT`.
- Produces:

```ts
export interface Place { parent?: string; group?: string }
export interface Choice { label: string; type: string; tags?: string[]; place: Place }
/** What "Novo" offers first at `e`, by notation; the first one comes chosen. */
export function choicesAt(p: Palette, e: ElementEntry, notation: Notation, c: Catalog): Choice[]
/** "No C4, aparece como container" | "Não aparece nas visões C4" */
export function otherNotation(p: Palette, choice: Choice, notation: Notation, c: Catalog): string
```

| Nó, em C4 | `choicesAt` |
|---|---|
| Sistema da casa | Container, Banco de dados (dentro) |
| Container | Componente (dentro), Container ao lado, Banco de dados ao lado |
| Componente | Componente ao lado |
| Pessoa, sistema externo | Pessoa, Sistema |

Em ArchiMate: os tipos da camada do nó, na unidade dele. Componente de aplicação oferece também dentro do sistema ou container. Moldura de unidade: os tipos de Negócio, na unidade.

- [ ] **Step 1: testes que falham:** a tabela, linha a linha; `trocar de camada mantém nome e unidade`; `"Mais tipos" em C4 mostra as camadas`; `a unidade pode ser tirada ou trocada; dentro de um sistema, o campo mostra a do sistema e não se troca`; `a frase da outra notação`; `Criar fecha e seleciona o novo; "Criar e adicionar outro" mantém tipo e lugar, limpa nome e descrição e lista "Criados agora: …"`; `held como na Tarefa 4, com "É outro, criar"`; `also: "Já existe Checkout, um serviço de aplicação", só como informação`.
  - Depois de criar: `elemento na visão aberta: selecionado nela`; `fora dela: "Não aparece nesta visão: ainda não tem ligação com o que ela mostra. Está na árvore e em O que muda.", com "Ver em O que muda" e, com modelo, "Pedir a ligação na Conversa"`, que abre a Conversa com `Ligue <nome> a ` escrito e não envia.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: criar a partir do nó, em ArchiMate e C4`.

### Task 7: juntar na tela

**Files:**
- Modify: `web/src/App.tsx`, `web/src/center/Center.tsx`, `web/src/ContextMenu.tsx`, `web/src/right/DetailsPane.tsx`, `web/src/shortcuts.ts`
- Test: `web/src/App.edit.test.tsx` (novo), os existentes dos arquivos mudados

**Interfaces:**
- Produces: `Center` ganha `overlay?: ReactNode`, por cima do diagrama do rascunho ou do gravado, nunca do lado a lado gravado. `ContextMenu` ganha `edits?: { label: string; run(): void }[]`, depois de um separador. `DetailsPane` ganha `onOpen(kind: CardKind)`: Editar junto do nome, ciclo de vida com o atual, Excluir. Sem nó na visão, o cartão abre preso ao painel de Detalhes.

- [ ] **Step 1: testes que falham:**
  - `a barra aparece com um nó escolhido, em Gravado e em Com mudanças`; não aparece na apresentação, na matriz, no mapa, na lista de visões grandes, sem permissão, sem planejamento e em base gbrain no modo MCP.
  - `nó que a tela exclui: só Desfazer; dentro de outro excluído: "Desfazer a exclusão de <raiz>"; excluído pelo chat: sem barra`.
  - `F2 abre Editar e Delete abre Excluir, do diagrama, da árvore e de Detalhes; num campo de texto, não`.
  - `texto por salvar: outro nó, outra notação, outra versão ou outra base perguntam antes`.
  - `chat rodando: ícones apagados com o motivo; o cartão aberto fica e espera`.
  - `depois de guardar: mesma visão, mesmo nó, e a barra volta quando o desenho novo chega`.
  - `trocar ArchiMate e C4 mantém o nó, se a outra o mostra, e o rascunho`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar; o que passar de 350 linhas em `App.tsx` vai para `useNodeEdit` ou um componente de `edit/`. **Step 4:** `npx vitest run`, `npm run typecheck` → PASS. **Step 5: commit** `GUI: edição no diagrama`.

### Task 8: Mudanças

**Files:**
- Modify: `web/src/plan/DeltaPanel.tsx`, `web/src/plan/ScreenConflictDialog.tsx`, `web/src/right/ChangesPanel.tsx`
- Create: `web/src/plan/Questions.tsx`
- Test: os `.test.tsx` deles

**Interfaces:**
- Consumes: `change.undo`, `change.with`, `questions[].options`, `ScreenConflict` da entrega 1.
- Produces: campos em português (`Nome`, `Descrição`, `Ciclo de vida`, este com os nomes de `LIFE`); `Questions({ questions, lock, onAnswer(key, resolution) })`.

Rótulos das respostas: `keep` Manter o da base; `take` Usar o proposto; `same` É o mesmo; `different` É outro; `yes` Confirmar; `no` Não fazer. `value:<x>` não vira botão.

- [ ] **Step 1: testes que falham:**
  - `desfazer por campo, com o nome do campo no botão; criação e exclusão têm um só`; `o que sai junto aparece dentro do item da exclusão, sem Desfazer próprio, e entra na contagem`; `mudança só do chat não tem Desfazer`.
  - `cada pergunta com seus botões; responder manda answer e não passa pela Conversa`; `com o chat rodando, desabilitados`; `depois da última, Aplicar fica livre`.
  - Conflitos: `removed-here: "Você excluiu <nome>; o chat quer mudar 1 e criar 2 elementos nele"`, com a lista; `removed-there: "O chat quer excluir <nome>, e você mudou 2 coisas nele"`; `taken: "O nome <x> já é de <y> na base", com Renomear e Desfazer; com o mesmo identificador, só Desfazer`; um por vez, com `1 de 3` quando há mais.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: commit** `GUI: desfazer por campo, perguntas e conflitos em Mudanças`.

### Task 9: ponta a ponta, tempo e documentação

**Files:**
- Create: `apps/gui/e2e/edit.test.mjs`
- Modify: `apps/gui/e2e/isolation.test.mjs`, `docs/GUIA.md`, `docs/GUI.md`, `docs/modelo-de-ameacas.md`, `CHANGELOG.md`

- [ ] **Step 1: e2e,** num servidor **sem modelo**:
  - `C4: seleciona o sistema pelo título, cria um container e um banco, renomeia, aposenta outro, exclui um terceiro vendo o vermelho, aplica; archlens check passa`.
  - `o mesmo em ArchiMate, só pelo teclado`.
  - `a barra fica a até 2 px do lugar depois de zoom com a roda, arrasto, tela inteira de volta e janela redimensionada`; `nó na borda: barra inteira na tela`; repetido em tema escuro e a 1000 px de largura.
  - `isolation`: uma página que manda `box` com lixo, `key` Delete e `mark` não exclui nada nem mostra texto dela.
  - `nenhum erro no console nem bloqueio da CSP`.
- [ ] **Step 2: tempo,** nas bases pequena e média de `bench/`: do Enter até Mudanças e a árvore (meta 1 s) e até o diagrama (meta 2 s), 10 vezes. Números no PR; se passar, a causa também.
- [ ] **Step 3: capturas** com `deviceScaleFactor: 2`: barra, cada cartão, impacto em vermelho e Mudanças, em ArchiMate e C4, claro e escuro. Conferir contra o protótipo aprovado (`https://claude.ai/artifact/XuaG4TAV35fBwm33nExSZH`) e mandar ao dono.
- [ ] **Step 4: documentação:** guia com a barra e os atalhos; modelo de ameaças com `box`, `mark` e as teclas.
- [ ] **Step 5:** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e` → PASS. **Commit** `GUI: testes e documentação da edição no diagrama`. PR com "archlens-ask: sem impacto", capturas e números.
