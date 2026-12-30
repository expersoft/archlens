# Ligações pela tela, entrega 2 (arrastar): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ligar arrastando: dos pontos na borda do nó, do botão "Ligar" ou de uma linha da árvore, até um elemento do diagrama ou outra linha.

**Architecture:** Um gesto só (`useLinkDrag`), com captura do ponteiro na GUI. Sobre a árvore, ele acha a linha pelo DOM; sobre o diagrama, pergunta pela ponte (`over`) qual elemento está no ponto. Soltar num destino válido chama `Linking.pick`, da entrega 1, e o cartão é o mesmo.

**Tech Stack:** o da entrega 1. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-ligacoes-pela-tela-design.md` (seções "Caminhos (entrega 2)" e "Na tela")

**O que muda para quem usa:** quatro pontos no nó selecionado e o arrasto na árvore. Nada do que existe muda de lugar.

## Global Constraints

- As da entrega 1. Branch a partir de `origin/next` com ela; um PR para a `next`.
- Eventos de ponteiro, nunca arrastar-e-soltar do HTML5.
- Tudo que o arrasto faz já se faz por clique e teclado; os pontos ficam fora da ordem do Tab e do leitor de tela.
- O arrasto não grava nada: só abre o cartão.
- O destino acende em até 100 ms.

## Decisões deste plano

1. **Limiar de 5 px** em todos os inícios; abaixo dele é clique.
2. **Pontos com alvo de 24 px e desenho de 10 px;** aparecem se o nó tem ao menos 64 × 40 px na tela.
3. **O diagrama também acende o destino** ao receber `over`, porque o contorno precisa seguir a forma do nó.
4. **Soltar no vazio** mostra por alguns segundos "Solte sobre um elemento para ligar", no lugar dos avisos de hoje.
5. **Só o botão principal do mouse, a caneta ou o toque primário** começa; um segundo dedo cancela.

## Review Focus

1. **Soltar fora da janela, trocar de aba, perder a captura ou abrir um menu do sistema no meio:** o gesto termina limpo, sem linha presa na tela. (Tarefa 2)
2. **A visão é redesenhada ou o chat começa durante o arrasto:** cancela com o motivo. (Tarefa 2)
3. **Soltar rápido, antes da resposta do último ponto:** vale o ponto da soltura, nunca o destino de antes. (Tarefas 1 e 2)
4. **Clicar numa linha da árvore com a mão trêmula, ou selecionar com duplo clique:** continua sendo clique. (Tarefa 4)
5. **Nó colado na borda ou coberto pelo painel flutuante:** os pontos visíveis são clicáveis, e a barra continua por cima deles. (Tarefa 3)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/render/messages.ts`, `client/{bridge,pick}.ts` | `over`, nos dois sentidos |
| `web/src/edit/useLinkDrag.ts` (novo) | O gesto |
| `web/src/edit/LinkPoints.tsx`, `LinkThread.tsx` (novos) | Pontos; a linha até o ponteiro |
| `web/src/edit/{EditLayer,NodeBar,useEditor}`, `ArchTree.tsx`, `bridge.ts`, `center/useBridge.ts`, `styles.css` | Ligação das peças |

---

### Task 1: o diagrama responde quem está no ponto

**Files:** Modify `messages.ts`, `client/bridge.ts`, `client/pick.ts`, `EMBED_CSS`, `web/src/bridge.ts`; `npm run client`; Test: `tests/client-page.test.mjs`, `web/src/bridge.test.ts`

**Interfaces — Produces:**

```ts
// HostMessage
| { type: 'over'; n: number; x: number; y: number } | { type: 'over'; n: number; x: null; y: null }   // px of the page; null: the drag is over
// DiagramEvent
| { type: 'over'; n: number; id: string | null }
```

- [ ] **Step 1: testes** — no Chromium, com `pick` ligado: ponto no centro de um nó dá seu id e a classe de destino nele; no título de um sistema C4 aberto, o sistema; no fundo de uma moldura, numa linha ou fora, `null`; em quem está em `not`, `null`; com zoom e com a visão movida, o mesmo; `x: null` apaga o destaque; `n` volta igual; número não finito é ignorado, sem resposta; sem `pick` ligado, não responde.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar com `document.elementFromPoint`, ignorando os cartões da página. Uma resposta por mensagem.
- [ ] **Step 4:** rodar e `npm run check-client`; Expected: PASS.
- [ ] **Step 5:** commit `feat(render): o diagrama diz quem está no ponto`.

### Task 2: o gesto

**Files:** Create `web/src/edit/useLinkDrag.ts`; Modify `center/useBridge.ts` (entrega `over`); Test: `web/src/edit/useLinkDrag.test.tsx`

**Interfaces:**
- Consumes: `Linking.pick`, `Linking.begin` e `not` da entrega 1.
- Produces:

```ts
export interface LinkDrag {
  /** Null: nothing is dragged. In px of the window. */
  at: { from: string; x0: number; y0: number; x: number; y: number; over: string | null } | null;
  /** For onPointerDown of a point, of the button or of a row. `click`: what it does below the threshold. */
  start(from: string, e: React.PointerEvent, click?: () => void): void;
  onOver(e: { n: number; id: string | null }): void;
}
export const THRESHOLD = 5;
export const ANSWER_MS = 300;
```

- [ ] **Step 1: testes** (relógio falso) — menos de 5 px chama `click` e não manda `pick`; a partir dele, `pick` e no máximo um `over` por quadro, com `n` crescente; sobre uma linha da árvore (`[data-link-id]`, atributo novo só nas linhas de elemento) usa a linha, sem perguntar ao diagrama, e o destaque do diagrama apaga; **resposta de `n` antigo é ignorada**; ao soltar, espera a resposta do ponto da soltura e chama `Linking.pick` com ela; sem resposta em 300 ms, trata como vazio; soltar no vazio, na origem ou em quem não pode não chama `pick` e avisa; Esc, `pointercancel`, `lostpointercapture`, `blur` da janela, segundo dedo, outra visão, outra base e `lock` cancelam, mandam `over` nulo e `pick null`, e não deixam escutas; o clique que o navegador gera depois do arrasto é engolido; botão direito não começa.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar com `setPointerCapture`. Com a captura na GUI o iframe não recebe o ponteiro, e as coordenadas da página são as da janela menos o retângulo do iframe. A árvore se acha com `document.elementsFromPoint`.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): gesto de arrastar para ligar`.

### Task 3: pontos, botão e linha

**Files:** Create `LinkPoints.tsx`, `LinkThread.tsx`; Modify `EditLayer.tsx`, `NodeBar.tsx`, `useEditor.tsx`, `place.ts` (`pointsOf(box, stage)`), `styles.css`; Test: `place.test.ts`, `LinkPoints.test.tsx`, `NodeBar.test.tsx`

**Interfaces — Produces:** `export function pointsOf(box: Rect, stage: Size): { side: 'top' | 'right' | 'bottom' | 'left'; x: number; y: number }[]` — vazio abaixo de 64 × 40; sem os que caem fora do palco.

- [ ] **Step 1: testes** — `pointsOf` nos quatro lados, no nó pequeno e no colado na borda; os pontos só existem quando a barra existe (não em unidade, em quem sai, com `lock`, no mapa, na matriz, na apresentação); `aria-hidden` e fora do Tab; `touch-action: none`; clicar num ponto entra no modo de ligar; puxar o botão "Ligar" arrasta, e clicá-lo continua abrindo o modo; durante o arrasto a barra e os outros pontos somem e a linha vai da borda ao ponteiro, sem capturar eventos; com movimento reduzido, nada pisca.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. A barra fica acima dos pontos em `z-index`.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): pontos de ligação no nó selecionado`.

### Task 4: a árvore

**Files:** Modify `ArchTree.tsx`, `edit/useTreeEdit.ts`; Test: `ArchTree.test.tsx`

- [ ] **Step 1: testes** — arrastar com o mouse uma linha de elemento começa o gesto, sem mudar a seleção; clique, duplo clique e movimento de menos de 5 px são os de hoje; toque não começa e a árvore rola; linha de unidade e pasta não começam nem recebem; a linha sob o ponteiro ganha destaque; a menos de 24 px da borda da árvore, ela rola enquanto o ponteiro fica ali e para ao sair; sem permissão, com a linha de criação aberta ou com foco num campo, não começa.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(gui): ligar arrastando da árvore`.

### Task 5: ponta a ponta e documentação

**Files:** Modify `apps/gui/e2e/link.test.mjs`, `docs/GUI.md`, guia, `docs/modelo-de-ameacas.md`, `P15-edicao-grafica-do-modelo.md`, `docs/superpowers/roadmap.md` (P15 concluído)

- [ ] **Step 1: e2e** — do ponto a outro nó, em C4 e ArchiMate, com zoom; do botão; da árvore ao diagrama, da árvore a outra linha e do nó à árvore; soltar no vazio, na origem e fora da janela não muda o rascunho; arrastar o corpo do nó continua movendo o desenho, e nenhuma ligação nasce; tema escuro e 1000 px; toque num contexto com `hasTouch`; destino aceso em até 100 ms na base média; sem violação de CSP.
- [ ] **Step 2:** documentação, com `over` no modelo de ameaças (uma página maliciosa só poderia indicar outro elemento; o cartão mostra o nome antes de gravar).
- [ ] **Step 3:** `npm run ci`; `npm run gui:test`; depois, sozinho, `npm --prefix apps/gui run test:e2e`. Expected: tudo verde.
- [ ] **Step 4:** commit `test(gui): ligar arrastando`. Descrição do PR: "archlens-ask: sem impacto".
