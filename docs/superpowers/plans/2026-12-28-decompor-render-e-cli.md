# P03: `render`, CLI e `layout` em partes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `render`, `layout` e a CLI divididos por responsabilidade, e o cliente do diagrama com lint, tipos e testes, sem mudar nada para quem usa.

**Architecture:** o cliente vira módulos TypeScript em `scripts/lib/render/client/`, juntados pelo `esbuild` num arquivo gerado e versionado. `render.ts` e
`layout.ts` continuam sendo as entradas e passam a reexportar. Na CLI, cada comando é um arquivo, e um erro é uma exceção que só o `main` transforma em
código de saída. Uma ferramenta compara a saída desta árvore com a da `next` antes e depois de cada passo.

**Tech Stack:** o atual, mais `esbuild` 0.25.12 e `jsdom` 27.0.1 como dependências de desenvolvimento da raiz (as versões que a GUI já traz).

**Spec:** [2026-12-28](../specs/2026-12-28-decompor-render-e-cli-design.md)

## Global Constraints

- Linha `next`, **quatro PRs em sequência**, todos na branch `claude/peaceful-brahmagupta-0mrwxf`. Cada um começa da `next` depois que o anterior entra.
- SVG, CSS, marcação e dados do HTML idênticos byte a byte. O script do cliente e o hash dele mudam no PR 1 e em nenhum outro.
- CLI: mesma saída, mesma ajuda, mesmo código de saída, mesmos arquivos gravados.
- `scripts/lib/index.ts`, `render.ts` e `layout.ts` exportam os mesmos nomes. `window.archlens` também.
- Arquivo escrito à mão com mais de 400 linhas nessas três partes só com o motivo no topo.
- Quem instala não compila nada: `client.gen.ts` é versionado, e o que roda não importa `esbuild` nem `jsdom`.
- Mover não é melhorar: função que muda de arquivo vai inteira, com o comentário dela. Defeito achado no caminho é anotado, não corrigido.
- Iframe do diagrama sem `allow-same-origin`; nada de `on*=` nem de recurso externo no HTML.
- Sem `@ts-nocheck`, `@ts-ignore`, `any` sem motivo nem regra de lint rebaixada; nenhum teste pulado ou apagado sem outro que prove o mesmo.
- `merge.ts` e `gbrain-mcp.ts` ficam como estão.

## Review Focus

1. **Arquivo que não existe passado a `plan`, `show` ou `apply --receipts`:** sai com 1 e uma mensagem só. Hoje `fail()` encerra dentro do `try`; como
   exceção, o `catch` em volta trocaria o código para 2. (Tarefa 9)
2. **Página num lugar sem `localStorage`** (o iframe da GUI, sem origem): abre, com o tema do host. (Tarefa 2)
3. **Id com ponto, aspas ou colchete:** destacar, passar o mouse e centrar funcionam; o id não vira marcação. (Tarefas 2 e 4)
4. **Migração que falha no meio da troca de pastas:** a base volta ao que era, sem pasta temporária sobrando. (Tarefa 10)
5. **Cliente alterado sem `npm run client`:** o CI acusa e diz o comando, em vez de sair um HTML com o script antigo. (Tarefa 3)

---

# PR 1: cliente do diagrama

### Task 1: `npm run same-output`

**Files:**
- Create: `scripts/same-output.mjs`, `scripts/same-output/collect.mjs` (roda dentro de cada árvore), `scripts/same-output/cli-scenes.mjs`
- Create: `tests/page.mjs` (abre uma página do diagrama no `jsdom`)
- Modify: `package.json` (script `same-output`; devDependency `jsdom` 27.0.1), `package-lock.json`, `CONTRIBUTING.md`
- Test: `tests/same-output.test.mjs`

**Interfaces:**
- Produces:
  - `npm run same-output -- [ref] [--ignore-client] [--only html|layout|cli]`; `ref` padrão `origin/next`; saída 0 sem diferenças, 1 com elas, 2 se `ref` não existe.
  - `compare(a, b, { ignoreClient }): string[]` em `same-output.mjs`: os nomes dos itens que diferem ou que só um lado tem. `a` e `b` são `Record<string, string>`.
  - `openPage(html, { hash = '', storage = true } = {})` em `tests/page.mjs`: `{ window, document, archlens, posts, errors, host(data, source?) , close() }`. `posts` guarda o que
    a página mandou por `postMessage`; `host` entrega uma mensagem com `source` igual a `window.parent`, se nada for dito.

**Decisões:**
- A outra árvore sai de `git archive <ref>` para uma pasta temporária, com link para o `node_modules` desta. A pasta é apagada no fim, também em erro.
- `collect.mjs <raiz> <saida.json>` roda uma vez por árvore, em processos separados e ao mesmo tempo. Importa de `<raiz>` só as entradas públicas:
  `model.ts`, `query.ts`, `view-summary.ts`, `layout.ts`, `render.ts`, `build.ts`.
- As bases são sempre as **desta** árvore, para os dois lados.
- Itens `html/…` e `layout/…`: todas as visões salvas e sugeridas de `tests/fixtures/` e `examples/`, no modo comum, no embutido e em prévia (o delta de
  `examples/telemedicina`); mais o mapa resumido da base `media` de `bench/gerar.mjs`.
- Itens `client/…`: cada página aberta no `jsdom`, com o HTML do painel, do cartão e da matriz de cada nó, linha e grupo, e as classes do SVG depois
  de destacar cada nó. **É o que prova que o cliente novo desenha o mesmo que o antigo** e não sai com `--ignore-client`.
- `--ignore-client` troca por marca só o conteúdo de `<script>…</script>` e o valor `sha256-…` da CSP.
- Itens `cli/…`: um por comando rodado, com código, saída, erro e resumo dos arquivos deixados. As cenas cobrem os 20 comandos (`serve` só nos erros de
  argumento) e os erros de cada um, sobre json, vault, base antiga, base do zero e gbrain MCP. Trocam-se por marcas: caminhos da árvore e da pasta,
  sufixos com PID, UUIDs, datas de hoje e linhas de pilha. O navegador fica desligado (`PLAYWRIGHT_BROWSERS_PATH=/nenhum`).

- [ ] **Step 1: testes que falham.** Em `tests/same-output.test.mjs`:

```js
const page = (js, hash) => `<meta content="script-src 'sha256-${hash}'"><p>x</p><script>${js}</script>`;
test('igual não acusa nada', () => assert.deepEqual(compare({ a: '1' }, { a: '1' }), []));
test('acusa o que difere e o que só um lado tem', () => assert.deepEqual(compare({ a: '1', b: '1' }, { a: '2', c: '1' }), ['a', 'b', 'c']));
test('--ignore-client deixa de fora o script e o hash, e nada mais', () => {
  const [a, b] = [page('um', 'AAA='), page('dois', 'BBB=')];
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b }), ['html/x']);
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b }, { ignoreClient: true }), []);
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b.replace('<p>x', '<p>y') }, { ignoreClient: true }), ['html/x']);
});
test('as cenas da CLI cobrem todo comando da ajuda', () => {
  const used = new Set(scenes.flatMap(s => s.steps.filter(Array.isArray).map(c => c[0])));
  assert.deepEqual(cliCommands().filter(c => !used.has(c)), []); // cliCommands: scripts/gen-cli-doc.mjs
});
```

- [ ] **Step 2:** `node --test tests/same-output.test.mjs` → FAIL (módulo não existe).
- [ ] **Step 3:** implementar. O `cmp.mjs` usado no P04 é a base das cenas. Preencher no `openPage` o que o `jsdom` não tem: `matchMedia` (responde `matches: true`, para não
  animar), `ResizeObserver`, `CSS.escape` e `scrollIntoView`; opções `runScripts: 'dangerously'` e `pretendToBeVisual: true`. Com `storage: false`, ler
  `localStorage` lança erro.
- [ ] **Step 4:** `node --test tests/same-output.test.mjs` → PASS.
- [ ] **Step 5: provar que acusa.** `npm run same-output` → 0 diferenças. Mudar uma cor do CSS e uma mensagem da CLI, rodar de novo → exit 1, citando itens
  `html/` e `cli/`. Desfazer as duas.
- [ ] **Step 6:** documentar o comando no `CONTRIBUTING.md`, ao lado do `same-js`. Commit: `ferramenta que compara a saída com a de outra versão (P03)`.

### Task 2: testes do cliente, contra o código de hoje

**Files:**
- Test: `tests/client-page.test.mjs`
- Modify: `tests/render.test.mjs` (saem os trechos que procuram linhas exatas do cliente)

**Interfaces:**
- Consumes: `openPage` (Tarefa 1).
- Produces: os testes que as Tarefas 3 e 4 têm de manter verdes, sem mudar asserção.

As páginas saem de `renderHtml` com `tests/fixtures/shop.json` e com modelos pequenos montados no teste.

- [ ] **Step 1: escrever os testes.** Uma asserção por linha da tabela:

| Teste | Asserção |
|---|---|
| rastreio em C4 | com A usa B usa C, `trace('b')`: C e a linha B→C ficam `down`, A e a linha A→B ficam `up`, e um D solto não ganha `lit` |
| rastreio em ArchiMate | serving segue de quem é sustentado para quem sustenta; composition, aggregation e access, da origem para o destino |
| rastreio com ciclo | A → B → A termina, com os dois nós `lit` |
| rastreio no mapa resumido | só as linhas diretas, todas `down`, nenhuma `up` |
| troca de visão | `show(1)` esconde a seção 0, mostra a 1, põe `#<chave>` no endereço e limpa o destaque |
| visão inexistente | `show(-1)` e `show(99)` não mudam `current`; endereço com chave desconhecida abre a visão 0 |
| endereço com `#` | abrir com a chave da segunda visão começa nela; `hashchange` troca |
| ponte: origem | `host({ source: 'archlens-host', type: 'act', act: 'legend' }, null)` não muda nada; vinda do pai, abre a legenda e envia `state` |
| ponte: desconhecidas | `act: 'export'`, `act: 'constructor'`, `type: 'x'`, `source: 'outro'`, `null` e texto não mudam nada nem lançam erro |
| ponte: seleção | `select` com `focus: true` destaca e muda o `viewBox`; com id inexistente, limpa e envia `select` com `id: null` |
| ponte: tema | `theme: 'dark'` vale; `theme: 'azul'` não |
| fora do modo embutido | `trace`, duplo clique, troca de tema e teclas não enviam mensagem |
| teclas | embutido: Ctrl+K e Escape saem pela ponte, Ctrl+J não; `m` abre a matriz; Escape limpa o destaque |
| sem `localStorage` | `openPage(html, { storage: false })` abre sem erro e respeita o `data-theme` já escrito em `<html>` |
| id com ponto e aspas | `x."y]` destaca, mostra o cartão e centra, sem erro |
| painel | documentação: antes do clique na aba o texto não está no DOM, depois está |

- [ ] **Step 2:** `node --test tests/client-page.test.mjs` → PASS com o cliente atual. São testes do que já existe; para saber que cada um acusa, quebrar
  no `render.ts` a origem na ponte, a direção em `orient`, o `seen` de `walk` e o `CSS.escape`, um por vez, e ver o teste da linha cair. Desfazer.
- [ ] **Step 3:** tirar de `tests/render.test.mjs` só as asserções que leem código do cliente: a do `const HOST_ACTS` e as listas de `needle` com nomes de função e
  `case`. As de marcação e CSS ficam. Teclado, tela cheia e roda do mouse continuam cobertos pelos testes de navegador; conferir cada `needle` que sai
  contra eles ou contra a tabela acima.
- [ ] **Step 4:** `node --test tests/render.test.mjs tests/client-page.test.mjs` → PASS. Commit: `testes do cliente do diagrama no jsdom`.

### Task 3: o cliente em módulos, com arquivo gerado

**Files:**
- Create: `scripts/gen-client.mjs`, `scripts/lib/render/client.gen.ts`, `scripts/lib/render/messages.ts`, `scripts/lib/render/client/tsconfig.json`
- Create em `scripts/lib/render/client/`: `main.ts`, `state.ts`, `dom.ts`, `theme.ts`, `views.ts`, `zoom.ts`, `trace.ts`, `play.ts`, `export.ts`, `keys.ts`, `bridge.ts`, `card.ts`,
  `drawer.ts`, `matrix.ts`
- Modify: `scripts/lib/render.ts` (sai a constante `JS`), `package.json`, `tsconfig.json`, `biome.json`, `.github/workflows/ci.yml` (job "Lint e derivados")
- Test: `tests/client-gen.test.mjs`

**Interfaces:**
- Consumes: `ViewData`, `ViewDataNode`, `ViewDataEdge` de `render.ts` (só tipos).
- Produces:
  - `CLIENT: string` em `client.gen.ts`.
  - `bundleClient(): Promise<string>` e `asModule(js: string): string` em `gen-client.mjs`; com `--check`, compara e sai com 1.
  - `messages.ts`, só tipos: `DiagramEvent` (o `BridgeEvent` da GUI de hoje, mesma forma), `HostAct` (`'play' | 'flow' | 'labels' | 'legend' | 'matrix' | 'fit' | 'svg' | 'png' |
    'present' | 'glossary'`) e `HostMessage` (idem GUI).
  - `state.ts`: `state` (`data`, `sections`, `vb`, `fitted`, `current`, `selected`, `timer`, `previewing`, `pinned`, `dragging`, `hoverTimer`), `initState()`, `view()`, `sec()`, `svg()`.
  - `dom.ts`: `$`, `$$`, `tb`, `escH`.

**Decisões:**
- **Só `main.ts` tem código solto.** Os outros exportam funções e um `initX()`; importar um deles não toca no `document`. Assim as funções puras rodam no `node:test`
  sem página, e os imports em círculo (`views` ↔ `trace` ↔ `play`) não têm ordem que importe.
- `main.ts` chama os `init` na ordem em que o código de hoje registra os eventos: tema, zoom, cartão, tamanho da tela, painel, matriz, apresentação, barra e teclas,
  ponte, `hashchange`; depois a primeira visão, o aviso `ready` e `window.archlens`.
- Onde fica o que o spec não nomeia: `present` e a barra que aparece na apresentação, em `keys.ts`; `checkLegibility` e o `ResizeObserver`, em `zoom.ts`; `openFrame`, em
  `drawer.ts`; `post`, em `bridge.ts`.
- `HOST_ACTS` vira `Record<HostAct, true>`, lido com `Object.hasOwn`: ação nova no tipo sem entrada na lista não compila.
- `esbuild`: `bundle`, `format: 'iife'`, `target: 'es2022'`, `charset: 'utf8'`, `legalComments: 'none'`, sem minificar.
- `asModule` escapa barra invertida, crase e `${` num template literal, com cabeçalho "gerado por npm run client; não edite". Lança erro se o texto lido de volta
  difere do original ou se contém `</script` ou `<!--`.
- `tsconfig.json` do cliente estende o da raiz com `lib: ["ES2023", "DOM", "DOM.Iterable"]`. Mantém os tipos do Node, porque `ViewData` os alcança. O da raiz exclui
  `scripts/lib/render/client`. `typecheck` = `tsc --noEmit && tsc -p scripts/lib/render/client`.
- Um teste recusa, em `client/`, import de valor de fora da pasta: só `import type`.

- [ ] **Step 1: testes que falham.** `tests/client-gen.test.mjs`:

```js
test('o texto gerado volta igual: barra, crase, ${ e acento', async () => {
  const js = 'const a = `x${1}\\n`; // ação "✓"\n';
  assert.equal((await import(`data:text/javascript,${encodeURIComponent(asModule(js))}`)).CLIENT, js);
});
test('recusa o que fecharia a tag', () => {
  for (const bad of ['"</script>"', '"</SCRIPT "', '"<!--"']) assert.throws(() => asModule(bad), /script/i);
});
test('client.gen.ts está em dia com client/', async () => assert.equal(CLIENT, await bundleClient(), 'rode "npm run client"'));
test('os módulos do cliente só importam valores de client/', () => { /* todo import de '../…' em client/*.ts começa por "import type" */ });
test('importar um módulo do cliente não toca na página', async () => {
  for (const f of readdirSync(CLIENT_DIR).filter(f => f.endsWith('.ts') && f !== 'main.ts')) await import(new URL(f, CLIENT_URL)); // sem document
});
```

- [ ] **Step 2:** rodar → FAIL (módulos não existem).
- [ ] **Step 3:** criar `messages.ts`, o gerador e os módulos, movendo o código com os tipos. Os comentários de seção viram o cabeçalho de cada arquivo.
- [ ] **Step 4:** `npm run client`; em `render.ts`, `CLIENT` entra no lugar de `JS` na página e no hash.
- [ ] **Step 5:** ligar `client`, `check-client` e os dois `tsc` no `package.json`; `check-client` no `npm run ci` e no job "Lint e derivados"; `!scripts/lib/render/client.gen.ts` no
  `files.includes` do `biome.json`.
- [ ] **Step 6: verificar.** `node --test tests/client-*.test.mjs tests/render*.test.mjs tests/typescript.test.mjs` → PASS. `npm run lint && npm run typecheck && npm run check-client` → exit 0.
  `npm run same-output -- --ignore-client` → 0 diferenças. Mudar um texto em `client/drawer.ts` sem gerar → `check-client` sai com 1 e cita `npm run client`; desfazer.
- [ ] **Step 7:** Commit: `cliente do diagrama em módulos TypeScript, com arquivo gerado`.

### Task 4: HTML montado por funções puras, com teste de escape

**Files:**
- Modify: `scripts/lib/render/client/card.ts`, `drawer.ts`, `matrix.ts`, `client.gen.ts`
- Test: `tests/client-html.test.mjs`

**Interfaces:**
- Produces (devolvem HTML, sem ler estado nem página):
  - `card.ts`: `cardHtml(v: ViewData, kind: 'node' | 'edge', id: string): string`; `pinnedCardHtml(v: ViewData, id: string): string`
  - `drawer.ts`: `frameHtml(v: ViewData, id: string): string`; `nodeHtml(v: ViewData, id: string): string`; `withDocTabs(details: string, id: string): string`;
    `questionsHtml(list: PendingQuestion[]): string`
  - `matrix.ts`: `matrixHtml(v: ViewData): string`

- [ ] **Step 1: testes que falham.** Uma `ViewData` montada no teste, com o ataque em **todo** campo de texto: `const EVIL = '"><img src=x onerror=alert(1)></script>\'&'`. Campos: do nó
  `name`, `typeLabel`, `c4Label`, `technology`, `description`, `tags`, chave e valor de `properties`, `statusReason`, `layer`, `role`, `status`, `changeFields` (nome, antes e depois) e
  `pending` (`n`, `question`, `assumed`, `options`); da linha `type`, `technology`, `pending` e todo o `help`; do grupo `name`, `description`, `status`; da matriz `id`, `name`,
  `typeLabel`, `layerLabel`, `path[].via`, `path[].name`; e o id do nó.

```js
function safe(html, tags) { // nada além do que o código escreve
  const root = new JSDOM(`<body>${html}</body>`).window.document.body;
  for (const el of root.querySelectorAll('*')) {
    assert.ok(tags.includes(el.localName), el.outerHTML);
    for (const a of el.attributes) assert.match(a.name, /^(class|style|type|role|hidden|aria-selected|data-(act|type|go|id|tab|pane))$/, el.outerHTML);
  }
  return root;
}
```

  Para cada função: `safe(...)` passa, e o texto do elemento contém `EVIL` tantas vezes quantos são os campos mostrados. Os valores de `data-go`, `data-id` e `data-type` são
  iguais ao id ou ao tipo original.
- [ ] **Step 2:** mais dois testes: (a) na página, clicar na aba "Documentação" põe `<p><b>x</b></p>` como HTML, e nenhum outro ponto aceita marcação; (b) em `client/` há
  exatamente **seis** `innerHTML =` (dois no cartão, três no painel, um na matriz), e a mensagem manda cobrir o sétimo aqui.
- [ ] **Step 3:** rodar → FAIL (funções não existem).
- [ ] **Step 4:** separar as funções, com `q.n` escapado; `npm run client`.
- [ ] **Step 5:** rodar → PASS. Tirar o `escH` de um campo de cada um dos cinco pontos que montam HTML, um por vez → o teste cai. Desfazer.
- [ ] **Step 6:** `npm run same-output -- --ignore-client` → 0 diferenças. Commit: `HTML do cartão, do painel e da matriz em funções puras, com teste de escape`.

### Task 5: a GUI usa as mensagens do núcleo

**Files:**
- Create: `scripts/lib/browser.ts`
- Modify: `apps/gui/web/src/bridge.ts`, `apps/gui/tsconfig.json` (`allowImportingTsExtensions: true`), `biome.json`, `tests/core-boundary.test.mjs`, `AGENTS.md`, `CONTRIBUTING.md`

**Interfaces:**
- Consumes: `messages.ts` (Tarefa 3).
- Produces: `browser.ts` com `export type { DiagramEvent, HostAct, HostMessage } from './render/messages.ts'`. `bridge.ts` mantém os nomes `BridgeEvent`, `Act` e `HostMessage` para o resto da GUI,
  agora como apelidos. `parseMessage`, `send` e `withTheme` não mudam.

- [ ] **Step 1: testes que falham.** Em `tests/core-boundary.test.mjs`: `browser.ts` só tem linhas `export type` e nada do que ele alcança importa `node:`; `import('../scripts/lib/browser.ts')` não
  exporta valor nenhum; no teste do lint, `apps/gui/web/src/ponte.ts` com `import type { HostMessage } from '…/scripts/lib/browser.ts'` passa, e os seis de hoje continuam recusados.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. A mensagem do lint passa a citar as duas entradas.
- [ ] **Step 4:** `node --test tests/core-boundary.test.mjs`, `npm --prefix apps/gui run build` e `npm run gui:test` → PASS. Tirar um campo de `DiagramEvent` → o `build` da GUI
  falha nos tipos; desfazer.
- [ ] **Step 5:** `AGENTS.md`, item "Fronteira do núcleo": o servidor importa `index.ts`; a tela, só tipos de `browser.ts`. Commit: `GUI e diagrama com uma definição só das mensagens`.

### Task 6: fechamento do PR 1

- [ ] `CONTRIBUTING.md`: seção "Cliente do diagrama" (onde está, `npm run client`, os testes) e o começo da tabela "trecho antigo → arquivo novo", com a linha do cliente de
  `render.mjs`. `AGENTS.md`: no item de segurança do diagrama, "o script de `render.ts`" vira `scripts/lib/render/client/`, e entra o lembrete de rodar `npm run client`.
  `docs/modelo-de-ameacas.md`: `escH` está em `render/client/dom.ts`.
- [ ] Instalação sem desenvolvimento, em cópia temporária: `npm ci --omit=dev`, `archlens render` de um exemplo e `archlens serve` com a GUI construída → desenha e responde, sem `esbuild` nem
  `jsdom` em `node_modules`.
- [ ] `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e` → verdes. `npm run check-ask` sem mudança. Medir o tamanho do HTML de `examples/loja-online` antes e depois, para o PR.
- [ ] Roadmap: P03 "em execução, PR 1 de 4". Revisão da branch inteira; depois, perguntar ao dono antes de enviar e abrir o PR.

---

# PR 2: `render`

### Task 7: `render/` por responsabilidade

**Files:**
- Create em `scripts/lib/render/`: `svg.ts`, `c4.ts`, `archimate.ts`, `edges.ts`, `legend.ts`, `view-data.ts`, `page.ts`, `styles.ts`
- Modify: `scripts/lib/render.ts` (só reexporta), `scripts/gen-ask.mjs`, `apps/gui/web/src/layer-colors.test.ts`, os comentários que citam `render.ts`, `CONTRIBUTING.md`
- Test: `tests/render-parts.test.mjs`

| Arquivo | Recebe de `render.ts` |
|---|---|
| `svg.ts` | `esc`, `f`, `TONES`, `markerDefs`, `roundedPolyline`, `textLines`, `statusClass`, `sketchy`, `INFERRED`, `changeClass`, `rowMarks`, `decorations` |
| `c4.ts` | `C4Shape`, `c4Node`, `c4Boundary` |
| `archimate.ts` | `AmShape`, `amNode`, `band`, `groupFrame` (usado pelas duas notações) |
| `edges.ts` | `pathMiddle`, `edgePath`, `edge` |
| `legend.ts` | `relSample`, `legend`, `glossaryHtml`, `viewPending` |
| `view-data.ts` | `ViewData`, `ViewDataNode`, `ViewDataEdge`, `viewData` |
| `styles.ts` | `CSS` |
| `page.ts` | `PageSource`, `renderHtml`, `viewSvg`, `failedNotice`, `CLIENT_SCRIPT_HASH`, `DIAGRAM_CSP` |

**Interfaces:**
- Produces: `render.ts` reexporta exatamente `viewData`, `renderHtml`, `CLIENT_SCRIPT_HASH`, `DIAGRAM_CSP` e os tipos `ViewData`, `ViewDataNode`, `ViewDataEdge`, `PageSource`. O cliente passa a importar os
  tipos de `../view-data.ts`.

- [ ] **Step 1: teste que falha.** `render-parts.test.mjs`: `Object.keys(await import('render.ts'))` é igual à lista acima; `render.ts` só tem comentários e linhas `export`; nenhum arquivo de `render/`
  importa `../render.ts`.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** mover, uma parte por commit, com `npm run typecheck` a cada uma.
- [ ] **Step 4:** `gen-ask.mjs` e `layer-colors.test.ts` leem `styles.ts`.
- [ ] **Step 5:** `npm run same-output` (sem `--ignore-client`) → 0 diferenças, **inclusive o hash**. `npm run check-client && npm run check-ask` → sem mudança.
- [ ] **Step 6:** tabela "trecho antigo → arquivo novo" no `CONTRIBUTING.md`; `AGENTS.md` cita `render/` onde cita `render.ts`; comentários de `theme.ts`, `labels.ts` e `styles.css` da GUI.
- [ ] **Step 7:** `npm run ci`, `npm run gui:test` e e2e → verdes. `wc -l scripts/lib/render/*.ts` → nenhum acima de 400, fora `client.gen.ts`. Revisão e pergunta ao dono sobre o PR.

---

# PR 3: `layout`

### Task 8: `layout/` por responsabilidade

**Files:**
- Create em `scripts/lib/layout/`: `types.ts`, `text.ts`, `frames.ts`, `elk.ts`, `c4.ts`, `map.ts`, `archimate-nodes.ts`, `archimate-flow.ts`, `archimate-bands.ts`, `archimate-mix.ts`, `grid-router.ts`
- Modify: `scripts/lib/layout.ts`, `CONTRIBUTING.md`
- Test: `tests/layout-parts.test.mjs`

| Arquivo | Recebe de `layout.ts` |
|---|---|
| `types.ts` | os tipos das linhas 14 a 60, mais `AmStyle` |
| `text.ts` | `FONT`, `MIN_FONT`, `MIN_SCREEN_PX`, `CHAR`, `wrap`, `textWidth`, `EdgeText`, `edgeLabel` |
| `frames.ts` | `frameChipWidth`, `frameMin`, `frameMargin` |
| `elk.ts` | os tipos do ELK e `elkEngine` (caminho novo: `../../vendor/elk.bundled.js`) |
| `c4.ts` | `C4Box`, `C4_FAST`, `isLargeC4`, `c4NodeBox`, `runElk`, `layoutC4` |
| `map.ts` | de `MAP` a `layoutMap` |
| `archimate-nodes.ts` | o que mais de um estilo usa: `AmBox`, `amGroup`, `amNodeBox`, `AmFrame`, `amFrames`, `Kids`, `nestedKids`, `placeLayers`, `amElkNode` |
| `archimate-flow.ts` | `layoutArchimateElk`, `runAmElk` |
| `archimate-bands.ts` | `TRACK` e as constantes ao lado, `LongRun`, `Side`, `Plan`, `layoutArchimateRouted` |
| `archimate-mix.ts` | `MAX_ROUTING`, `layoutArchimateMix` |
| `grid-router.ts` | `PortSide`, `Port`, `gridRouter` |

`frames.ts` e `archimate-nodes.ts` não estão no spec: são o código que dois ou três dos arquivos dele usam. Em `layout.ts` ficam `layoutView`, `Legibility`, `legibility`, `AM_STYLES`,
`layoutArchimateStyled` e `layoutQuality`, mais as reexportações.

- [ ] **Step 1: teste que falha.** `layout-parts.test.mjs`: as chaves de `import('layout.ts')` são `FONT MIN_FONT MIN_SCREEN_PX wrap frameChipWidth layoutView legibility C4_FAST isLargeC4 MAX_ROUTING AM_STYLES
  layoutQuality`; nenhum arquivo de `layout/` importa `../layout.ts`; só `elk.ts` cita `elk.bundled`.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** mover, uma parte por commit.
- [ ] **Step 4:** `npm run same-output` → 0 diferenças. `node --test tests/core-boundary.test.mjs` → o ELK continua carregado só ao desenhar.
- [ ] **Step 5:** tabela do `CONTRIBUTING.md`; `npm run ci`, `npm run gui:test`, e2e → verdes; nenhum arquivo acima de 400 linhas. Revisão e pergunta ao dono sobre o PR.

---

# PR 4: CLI

### Task 9: `CliError` e as partes comuns

**Files:**
- Create em `scripts/lib/cli/`: `errors.ts`, `args.ts`, `help.ts`, `files.ts`, `base.ts`, `report.ts`, `preview.ts`, `delivery.ts`, `plan-flow.ts`, `apply-flow.ts`, `receipts.ts`
- Modify: `scripts/cli.ts`, `scripts/gen-cli-doc.mjs`, `docs/cli.md` (gerado), `tests/entry.test.mjs`
- Test: `tests/cli-exit.test.mjs`

**Interfaces:**
- Produces:
  - `errors.ts`: `class CliError extends Error { readonly exitCode: number }`; `fail(msg: string, code = 1): never` lança; `failFrom(e: unknown, code = 1): never` repassa um `CliError` intacto e transforma o
    resto em `fail(mensagem, code)`.
  - `args.ts`: `Args`, `Option`, `parseArgs`. `help.ts`: `HELP`.
  - `files.ts`: `relPath`, `atomicWrite`, `readJson`, `readInventory`, `loadSpecs`, `openFile`.
  - `base.ts`: `openBase`, `loadBase`, `requireRaw`, `assertWritable`, `assertDocOwned`, `writeDoc`, `outputsToKeep`.
  - `report.ts`: `revisionName`, `updateCommand`, `printCheck`, `printIssues`, `printWarnings`, `printBehind`, `reportDelivery`.
  - `preview.ts`: `loadPreview`, `selectSpecs`. `delivery.ts`: `rendered`, `buildHtml`, `deliverOpts`, `deliver`.
  - `plan-flow.ts`: `Names`, `Refusal`, `withArgs`, `failApi`, `answersFrom`, `planCommand` (devolve `{ plan, exitCode } | null`, em vez de mexer em `process.exitCode`).
  - `apply-flow.ts`: `refreshKept`, `afterApply`, `applyCommand`. `receipts.ts`: `RemoteFlow`, `handOver`, `remoteApply`, `afterConvert`.

- [ ] **Step 1: testes de hoje, antes de mudar.** `tests/cli-exit.test.mjs` roda a CLI e confere o código e que a saída de erro tem **uma** linha `archlens: …`:

| Comando | Código | Mensagem |
|---|---|---|
| `plan <base> falta.json --out p.json` | 1 | `arquivo não encontrado: falta.json` |
| `plan <base> quebrado.json --out p.json` | 1 | `JSON inválido` |
| `plan <base> --answers falta.json --out p.json` | 1 | `arquivo não encontrado` |
| `show <base> falta.json` | 1 | `arquivo não encontrado` |
| `apply <base mcp> --receipts falta.json` | 1 | `arquivo não encontrado` |
| `remote <base mcp> pull --ingest falta.json` | 1 | `arquivo não encontrado` |
| `scan --from falta.json` | 1 | `arquivo não encontrado` |
| `query <base> --element loja --depth 0` | 1 | `--depth aceita` |
| `query <base> --spec '{'` | 1 | `--spec inválido` |
| `migrate <pasta com archlens.json quebrado>` | 1 | `JSON inválido` |
| `plan <base> <delta com tipo inexistente> --out p.json` | 2 | o plano sai gravado e bloqueado |
| `validate <base com erro>` | 2 | |
| `check <base com documento atrasado e mantido>` | 1 | |

- [ ] **Step 2:** `node --test tests/cli-exit.test.mjs` → PASS com o código atual. Commit: `testes dos códigos de saída da CLI`.
- [ ] **Step 3:** acrescentar os testes da estrutura e vê-los falhar: em `scripts/lib/cli/`, `process.exit(` só em `commands/serve.ts`, e em `scripts/cli.ts` uma vez; nenhum `process.exitCode` fora de
  `cli.ts`; nenhum `catch` com `fail((e as Error).message` (é `failFrom`).
- [ ] **Step 4:** criar os módulos. Em todo `catch` da CLI, `failFrom` ou o repasse explícito de `CliError` no começo (`rendered`, `failApi`, `answersFrom`, `attempt` de `refreshKept`, `loadPreview`,
  a abertura da base no `scan`). O `main` tem um `catch` só: `CliError` escreve `archlens: <mensagem>` e sai com o código dele; outro erro escreve a pilha e sai com 1, como hoje.
- [ ] **Step 5:** `entry.test.mjs` procura e altera `scripts/lib/cli/help.ts`; `gen-cli-doc.mjs` cita `help.ts`; `npm run cli-doc`.
- [ ] **Step 6:** `node --test tests/cli-exit.test.mjs tests/cli.test.mjs tests/entry.test.mjs` → PASS; `npm run same-output -- --only cli` → 0 diferenças. Commit.

### Task 10: `migrate-base.ts`

**Files:**
- Create: `scripts/lib/migrate-base.ts`
- Modify: `scripts/cli.ts`
- Test: `tests/migrate-base.test.mjs`

**Interfaces:**
- Produces: `migrateInPlace(path: string, from: Snapshot & Partial<JsonBase>, to: RawModel, { rename = renameSync } = {}): { leftover: string | null }`. Copia, grava a 2.0 sobre a cópia, lê de volta, troca as
  pastas. Em erro, deixa a pasta original no lugar, apaga a temporária e lança o erro. `leftover` é a pasta antiga que não deu para apagar. O aviso ao usuário continua na CLI.

- [ ] **Step 1: testes que falham:** (a) sucesso: modelo convertido, arquivo da pessoa e divisão em arquivos preservados, `leftover: null`; (b) `rename` que falha na **segunda** troca: conteúdo da pasta igual ao de
  antes, nenhuma `.migrate-*` nem `.old-*`, erro repassado; (c) `rename` que falha na primeira: idem; (d) cópia que não reproduz o modelo: `E_STORE_MIGRATE`, pasta intacta.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** mover o trecho da CLI. A conversão para outra pasta (`--to`, base antiga em arquivo) fica no comando.
- [ ] **Step 4:** `node --test tests/migrate-base.test.mjs tests/migrate.test.mjs tests/cli.test.mjs` → PASS. Commit.

### Task 11: um arquivo por comando

**Files:**
- Create: `scripts/lib/cli/command.ts`, `scripts/lib/cli/commands/index.ts` e, em `commands/`, `serve validate doc extract views resolve query render deliver build migrate scan check plan apply show merge init remote
  store` (`.ts`)
- Modify: `scripts/cli.ts`, `CONTRIBUTING.md`, `AGENTS.md`
- Test: `tests/cli-commands.test.mjs`

**Interfaces:**

```ts
interface Common { args: Args; file: string | undefined }
export type Command =
  | { name: string; base: 'none'; run(ctx: Common): Promise<number> }
  | { name: string; base: 'create'; run(ctx: Common & { store: OpenedStore }): Promise<number> }
  | { name: string; base: 'existing'; preview?: false; run(ctx: Common & { store: OpenedStore; base: Snapshot }): Promise<number> }
  // com --delta ou --plan, `base` é null e `raw` é o modelo da prévia
  | { name: string; base: 'existing'; preview: true; run(ctx: Common & { store: OpenedStore; base: Snapshot | null; preview: BuildPreview | null; raw: RawModel }): Promise<number> };
export const COMMANDS: readonly Command[]; // commands/index.ts, na ordem da ajuda
```

`none`: `serve migrate scan init remote store`. `create`: `plan apply show merge`. `existing` com prévia: `views resolve render deliver build`. `existing`: `validate doc extract query check`.

- [ ] **Step 1: testes que falham:** os nomes de `COMMANDS` são os de `cliCommands()`, sem repetição, nos dois sentidos; cada um tem o `base` e o `preview` da lista acima; `scripts/cli.ts` não tem `case '` de
  comando.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** mover cada `case`. `break` vira `return` com o código. `cli.ts` fica com `parseArgs`, a ajuda, a abertura da base conforme o comando, as linhas "prévia de …" e o `catch`. No
  sucesso, só define `process.exitCode`, para o `serve` seguir rodando.
- [ ] **Step 4:** `node --test tests/cli-*.test.mjs tests/cli.test.mjs tests/typescript.test.mjs` → PASS. Os testes do `serve` (endereço antes da carga, Ctrl+C uma e duas vezes, base que não abre) passam sem mudança.
- [ ] **Step 5:** tabela do `CONTRIBUTING.md` com a CLI, e a nota "leve a correção para `scripts/cli.ts`" passa a apontar para ela. `AGENTS.md`: comando novo é um arquivo em `commands/`, registrado e com entrada na ajuda. Commit.

### Task 12: fechamento do P03

- [ ] `npm run same-output` → 0 diferenças. `npm run ci`, `npm run gui:test`, e2e → verdes. Instalação sem desenvolvimento, como na Tarefa 6 → desenha e serve.
- [ ] `wc -l` de `scripts/cli.ts`, `scripts/lib/{render,layout,cli}` → nenhum arquivo escrito à mão acima de 400 linhas sem motivo no topo.
- [ ] `npm run bench` da abertura da CLI contra a `next` → sem regressão. Se os arquivos novos custarem, os comandos passam a ser carregados com `import()` só quando pedidos.
- [ ] Roadmap: P03 concluído. Revisão da branch e pergunta ao dono sobre o PR.
