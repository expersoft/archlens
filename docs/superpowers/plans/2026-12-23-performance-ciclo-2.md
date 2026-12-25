# P05, ciclo 2: performance e visões grandes demais — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** nenhuma visão deixa a tela vazia, trava a GUI ou derruba o servidor, e o que cabe fica rápido.

**Architecture:** o núcleo ganha um estimador de tamanho e um resumo por unidade de negócio, funções puras usadas pela GUI,
pela CLI e pela página salva. A GUI calcula visões num pool de worker threads com limite de tempo e memória; a primeira
resposta de uma visão pesada é o mapa resumido, e o diagrama completo chega depois.

**Tech Stack:** Node ESM (`.mjs`), `node:worker_threads`, ELK (`scripts/vendor/elk.bundled.js`), React/Vite em `apps/gui`,
node:test, Vitest, playwright-core.

**Spec:** `docs/superpowers/specs/2026-12-23-performance-ciclo-2-design.md`

## Global Constraints

- Node 20, 22 e 24. Nenhuma dependência nova.
- Diagramas C4 com até 60 caixas **e** até 120 linhas ficam idênticos aos de hoje. ArchiMate mantém `NETWORK_SIMPLEX` sempre.
- `bands-flow` pedido explicitamente na visão nunca é abandonado.
- Nenhum tipo de visão novo, nem campo novo no spec, nos schemas ou nos formatos da base.
- Limites: cabe = até 20 s; cálculo normal = 30 s; "Desenhar tudo mesmo assim" = 5 min; mapa no lugar da espera depois de 2 s.
- O texto do resumo diz sempre os números da visão completa: `Mapa resumido: a visão completa tem N caixas e M ligações`.
- Resposta HTTP nunca expõe caminho da máquina (`hideMachinePaths`); o erro original vai para o log do servidor.
- Iframe sem `allow-same-origin`; nada de `on*=` nem recurso externo no HTML gerado. A ponte com o iframe não muda.
- Textos da interface, comentários de domínio e commits em português; identificadores no estilo do arquivo tocado.
- `portable/archlens-ask`, skills e formatos não mudam para acomodar nada daqui.
- Todo commit termina com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A base muda enquanto a visão é calculada: o resultado antigo não pode aparecer como atual nem entrar no cache da versão nova (Tarefa 6).
2. O usuário navega para outra visão enquanto a completa é desenhada: o diagrama que chega tarde não toma a tela (Tarefa 8).
3. Base com `grouping`, mas todos os sistemas numa unidade só, ou unidades sem nenhum sistema: lista, não um mapa de uma caixa (Tarefa 4).
4. O worker morre por memória ou erro nativo: o próximo pedido funciona, e quem esperava recebe erro, não silêncio (Tarefa 6).
5. Uma visão salva inválida (id removido da base) numa página com outras boas: as boas são geradas e a falha é listada (Tarefa 5).

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/layout.mjs` | posicionamento rápido no C4 grande; abandono de `bands-flow` caro |
| `scripts/lib/query-archimate.mjs`, `query-c4.mjs` | ordenação sem custo quadrático |
| `scripts/lib/view-size.mjs` (novo) | limites e estimador: cabe ou não |
| `scripts/lib/view-summary.mjs` (novo) | mapa resumido, lista de sistemas, recorte |
| `scripts/lib/view-build.mjs`, `build.mjs`, `render.mjs`, `scripts/archlens.mjs` | uso do resumo, falha isolada, `--full` |
| `apps/gui/server/view-pool.mjs`, `view-worker.mjs` (novos) | cálculo fora da thread |
| `apps/gui/server/views.mjs`, `app.mjs`, `ask/tools.mjs`, `plan/preview.mjs`, `plan/routes.mjs` | rotas sobre o pool |
| `apps/gui/web/src/SummaryBar.tsx`, `SystemList.tsx` (novos), `App.tsx`, `api.ts` | tela do resumo |
| `apps/gui/server/bases.mjs` | releitura da base |
| `bench/`, `.github/workflows/ci.yml`, `docs/` | medição 2 e documentação |

---

### Task 1: Ordenação dos nós sem custo quadrático

**Files:** Modify `scripts/lib/query-archimate.mjs:146-147`, `scripts/lib/query-c4.mjs:219-220`. Test: `tests/query.test.mjs`.

**Interfaces:** Produces: nada novo; a ordem dos nós continua a de `model.elements`.

- [ ] **Step 1: teste que falha.** `resolveView: a ordem dos nós é a do modelo e não custa quadrático`: modelo gerado no teste com
  20 000 elementos `application-component` (`c4.kind: 'softwareSystem'`, ids em ordem embaralhada determinística). Para
  `{ notation: 'archimate', viewpoint: 'application' }` e `{ notation: 'c4', level: 'landscape' }`:

```js
assert.deepEqual(view.nodes.map(n => n.id), [...model.elements.keys()]);
assert.ok(ms < 3000, `levou ${ms} ms`);
```

- [ ] **Step 2:** `node --test tests/query.test.mjs` → FAIL pelo tempo. Se já passar em menos de 3 s, aumente os elementos até o
  código atual falhar com folga de 3×, e registre o número no teste.
- [ ] **Step 3:** nos dois arquivos, trocar `order.indexOf` por `const pos = new Map([...model.elements.keys()].map((id, i) => [id, i]))`.
- [ ] **Step 4:** `node --test tests/query.test.mjs tests/doc.test.mjs tests/examples.test.mjs` → PASS, sem mudar snapshot.
- [ ] **Step 5:** commit `perf(query): ordena os nós por posição, sem varrer a lista a cada comparação`.

### Task 2: Posicionamento rápido no C4 grande

**Files:** Modify `scripts/lib/layout.mjs` (`runElk`, 114–169). Test: `tests/layout.test.mjs`.

**Interfaces:** Produces: `export const C4_FAST = { nodes: 60, edges: 120 }` e
`export const isLargeC4 = view => view.nodes.length > C4_FAST.nodes || view.edges.length > C4_FAST.edges`.

- [ ] **Step 1: testes que falham.** Espionar `ELK.prototype.layout` (como `createRequire` do vendor permite) e guardar a opção
  `elk.layered.nodePlacement.strategy` de cada chamada:
  - `C4 com 60 caixas e 120 linhas mantém NETWORK_SIMPLEX`
  - `C4 com 61 caixas usa BRANDES_KOEPF` e `C4 com 121 linhas usa BRANDES_KOEPF`
  - `ArchiMate com 61 caixas mantém NETWORK_SIMPLEX`
- [ ] **Step 2:** rodar → FAIL só nos dois casos grandes de C4.
- [ ] **Step 3:** em `runElk`, escolher a estratégia por `isLargeC4(view)`.
- [ ] **Step 4:** `node --test tests/layout.test.mjs tests/examples.test.mjs tests/render.test.mjs` → PASS, sem mudar snapshot.
- [ ] **Step 5:** commit `perf(layout): posicionamento rápido nas visões C4 grandes`.

### Task 3: `auto` abandona `bands-flow` caro

**Files:** Modify `scripts/lib/layout.mjs` (`layoutArchimateMix`, `layoutArchimateStyled`). Create
`docs/desempenho/comparacao-archimate.md`. Test: `tests/layout.test.mjs`.

**Interfaces:** Produces: `export const MAX_ROUTING = 12_000_000`; `layoutArchimateMix(view, { maxRouting = Infinity } = {})`
devolve `null` quando `cross.length * células > maxRouting`, com `células = (ceil(width / GRID) + 1) * (ceil(height / GRID) + 1)`,
depois do empilhamento das faixas e antes de criar o `gridRouter`. O valor vem da sonda: 98 linhas × 1,7 milhão de
células ≈ 130 s, logo 12 milhões ≈ 10 s.

- [ ] **Step 1: testes que falham.**
  - `auto: bands-flow caro sai da disputa` — visão de duas camadas com custo acima do limite: `layoutScores` não tem
    `'bands-flow'` e `layoutStyle` é um dos outros.
  - `bands-flow pedido na visão é desenhado mesmo caro` — `layout: { style: 'bands-flow' }` numa visão pouco acima do limite:
    `layoutStyle === 'bands-flow'`.
  - `bands com molduras continua caindo em bands-flow, sem limite` — o caminho de `framed && want === 'bands'`.
- [ ] **Step 2:** rodar → FAIL no primeiro.
- [ ] **Step 3:** só o laço do `auto` passa `maxRouting: MAX_ROUTING`; resultado `null` não entra em `tried`.
- [ ] **Step 4:** testes de layout e exemplos → PASS, sem mudar snapshot.
- [ ] **Step 5: comparação.** Script descartável no scratchpad (não commitar) que desenha, com e sem o limite, nas bases sintéticas
  pequena e média: `business`, `technology`, `layered`, `product-support` ancorado no primeiro `product` (ou no primeiro
  `business-process` se não houver), `layered` com `nesting: "nested"` e `application` com `groups.frames`. Limite de 60 s por
  desenho, no máximo 2 em paralelo. Registrar em `comparacao-archimate.md` uma tabela com visão, faixa, caixas/linhas, estilo,
  tempo e cruzamentos dos dois lados, e "passou de 60 s" onde for o caso.
- [ ] **Step 6: portão do dono.** Se em alguma visão que termina dos dois lados o estilo mudou **e** os cruzamentos subiram mais de
  20%, o controlador mostra o par de imagens ao dono antes de concluir a tarefa. Senão, segue.
- [ ] **Step 7:** commit `perf(layout): auto não roteia bands-flow quando custaria mais que ~10 s`.

### Task 4: Estimador e resumo no núcleo

**Files:** Create `scripts/lib/view-size.mjs`, `scripts/lib/view-summary.mjs`, `tests/view-summary.test.mjs`. Modify
`scripts/lib/render.mjs` (linha sem ponta, aviso do resumo).

**Interfaces:**
- Consumes: `isLargeC4` (Tarefa 2).
- Produces:

```js
// view-size.mjs — LIMITS são calibrados na Tarefa 10; estes são os iniciais, das sondas
export const LIMITS = { c4: { nodes: 150, edges: 350 }, archimate: { nodes: 900, edges: 1300 } };
export function fitsView(view) // boolean: os dois números dentro do limite da notação
export function isHeavy(view)  // boolean: isLargeC4 no C4; mais de 150 caixas no ArchiMate; ou não cabe

// view-summary.mjs
export const NO_UNIT = 'summary:none';
export function summarizeView(model, view, spec)
// → { kind: 'map' | 'list', note, full: { nodes, edges },
//     units: [{ id, name, count, what: 'sistemas' | 'elementos', spec }],   // spec: null em NO_UNIT
//     systems: [{ id, name, links, spec }],                                 // do mais ligado para o menos; empate por nome
//     view }                                                                // ViewResult do mapa; null em 'list'
export function cutSpec(spec, unitIds, title) // { ...spec, title, groups: { ...spec.groups, only: unitIds } } sem crossOnly
```

- Regras: unidade é o `group` do nó (o `grouping` efetivo). `kind: 'map'` pede duas ou mais unidades reais com pelo menos um
  item contado; senão `'list'`. Conta sistemas (`c4Kind === 'softwareSystem'`); se a visão não tem nenhum, conta elementos.
  Uma linha por par, com rótulo `1 ligação` / `N ligações`, soma dos dois sentidos; relações internas não aparecem.
  `NO_UNIT` chama-se `Sem unidade`. O `ViewResult` do mapa leva a `key` do original, `matrix` do original e
  `summary: { nodes, edges }`. Em `systems`, `spec` é o contexto C4 do sistema; se a visão não tem sistemas, a lista traz os
  elementos com `spec` `{ notation: 'archimate', viewpoint: 'layered', anchor: id, traverse: { mode: 'both', maxDepth: 2 } }`.

- [ ] **Step 1: testes que falham** (modelo pequeno escrito no teste: 2 unidades com 2 sistemas cada, 1 sistema sem unidade,
  relações nos dois sentidos entre as unidades e uma interna):
  - `mapa: uma caixa por unidade e uma linha por par, com os dois sentidos somados`
  - `mapa: a soma das unidades bate com os sistemas da visão completa`
  - `sem unidade vira caixa própria, sem recorte` (`spec === null`)
  - `base sem grouping, com uma unidade só ou com unidade vazia vira lista`
  - `cutSpec preserva scope/anchor/viewpoint e troca o only existente`
  - `a matriz da visão continua no mapa`
  - `o recorte de duas unidades resolve e traz as ligações entre elas` (via `resolveView`)
  - `fitsView: exatamente no limite cabe; um a mais não`
  - `o HTML do mapa traz a nota e linhas sem ponta` (via `renderHtml`, com `embed` falso)
- [ ] **Step 2:** rodar → FAIL (módulos não existem).
- [ ] **Step 3:** implementar. No mapa: `notation: 'c4'`, `layout: { direction: 'auto' }`, `c4Label: 'Unidade de negócio'` nas caixas e
  `undirected: true` nas linhas, que o `render.mjs` desenha sem marcador. Na página avulsa, a nota aparece num elemento fixo
  `.summary-note`; no `embed` não (a GUI mostra a dela). `viewData` passa a levar `summary`.
- [ ] **Step 4:** `node --test tests/view-summary.test.mjs tests/render.test.mjs tests/render-csp.test.mjs` → PASS. Conferir que o
  mapa da base média (406 caixas) sai em menos de 2 s e olhar o desenho num screenshot 1600 × 900.
- [ ] **Step 5:** commit `feat(visoes): estimador de tamanho e mapa resumido por unidade`.

### Task 5: Página salva e CLI

**Files:** Modify `scripts/lib/build.mjs`, `scripts/lib/view-build.mjs`, `scripts/lib/render.mjs`, `scripts/archlens.mjs`,
`apps/gui/server/plan/routes.mjs` (`rebuild`), documentação gerada por `npm run cli-doc`. Test: `tests/cli.test.mjs`,
`tests/view-build.test.mjs`, `apps/gui/server/plan-apply.test.mjs`.

**Interfaces:**
- Consumes: `fitsView`, `summarizeView`.
- Produces: `renderViews(raw, specs, { …, full = false, draw = layoutView })` →
  `{ html, laid, warnings, summarized: [{ key, title, nodes, edges }], failed: [{ key, title, reason }] }`; `deliverHtml` e
  `buildDiagrams` repassam as opções e os dois campos. `buildView(model, spec, { …, full = false })` devolve também
  `summary` (o objeto da Tarefa 4 sem `view`) quando resumiu; `kind: 'list'` devolve `html: null` e `data: null`.
  `rebuild(store, build, opts)` devolve também `summarized` e `failed`.

- [ ] **Step 1: testes que falham.**
  - `renderViews: uma visão que falha não impede as outras` (injetar `draw` que lança `RangeError` numa delas)
  - `renderViews: visão salva com id inexistente entra em failed e as boas são geradas`
  - `renderViews: visão que não cabe entra como mapa; com full, como diagrama` (`LIMITS` injetável por opção `limits`, só para teste)
  - `renderViews: visão que não cabe e só tem lista entra em failed com o motivo "grande demais e sem unidades para resumir"`
  - `renderViews: todas falharam → E_BUILD_VIEW`; `modelo inválido` e `nenhuma com conteúdo` recusam como hoje
  - `CLI build: página com falha é gravada, o aviso nomeia a visão e a saída é 1`
  - `CLI build: visão resumida avisa e sai com 0 ou 3, como hoje`
  - `rebuild: devolve summarized e failed sem caminho da máquina, e registra o erro original no log`
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar. As visões que falharam não entram em `DATA.views`; a página traz um aviso fixo que as lista com o
  motivo (escapado). `reason` é texto para o usuário: tempo, memória, desenho grande demais ou a mensagem `E_VIEW_*`. A
  recusa antiga por visão que não resolve deixa de existir fora do caso "todas falharam": ajustar o teste que a esperava.
- [ ] **Step 4:** `--full` em `render`, `build` e `deliver`; `npm run cli-doc`.
- [ ] **Step 5:** `node --test tests/cli.test.mjs tests/view-build.test.mjs`, `npm --prefix apps/gui test`, `npm run check-cli-doc` → PASS.
- [ ] **Step 6:** commit `feat(build): cada visão por si, mapa resumido na página e --full`.

### Task 6: Pool de cálculo

**Files:** Create `apps/gui/server/view-pool.mjs`, `apps/gui/server/view-worker.mjs`, `apps/gui/server/view-pool.test.mjs`.

**Interfaces:**
- Consumes: `buildView`, `summarizeView`, `isHeavy`, `layoutView`, `renderHtml`, `viewData`, `viewAlertInfo`.
- Produces:

```js
createViewPool({ interactive = 2, heavy = 1, timeoutMs = 30_000, fullTimeoutMs = 300_000, graceMs = 10_000, memoryMb = 2048, workerUrl })
pool.view({ baseId, version, raw, spec, force = false })
// → { map: Promise<buildView result | null>, full: Promise<buildView result>, release() }
pool.draw({ view, title, subtitle })  // → Promise<{ html, data, alertInfo }>, 30 s, para visões já resolvidas (prévia)
pool.layout(view)                     // → Promise<laid>, faixa heavy, 30 s; é o `draw` de renderViews
pool.close()
```

- Erros com `code`: `E_VIEW_TIMEOUT`, `E_VIEW_MEMORY`, `E_VIEW_CANCELLED`, `E_VIEW_CRASH`; `E_VIEW_*` do núcleo passam com código e mensagem.
- Regras: worker persistente, com o modelo da última versão de cada base em memória; `raw` só é enviado quando a versão muda.
  `force` e `layout` usam a faixa heavy. Em `view`, o worker resolve, manda o mapa se `isHeavy`, e só então desenha; se não
  cabe e não é `force`, `full` rejeita com `E_VIEW_TOO_LARGE`. Pedidos iguais (`baseId`, `version`, spec canônica, `force`)
  dividem o cálculo; sem ninguém esperando por `graceMs`, o worker é encerrado e recriado. Limite de tempo conta do início do
  cálculo, não da fila. `resourceLimits.maxOldGenerationSizeMb = memoryMb`.

- [ ] **Step 1: testes que falham**, com `workerUrl` de um worker de teste controlável (demora, laço infinito, alocação sem fim, erro):
  - `dois pedidos iguais fazem um cálculo só`
  - `um cancela e o outro recebe o resultado`
  - `sem ninguém esperando, o worker é encerrado depois da carência`
  - `laço infinito termina com E_VIEW_TIMEOUT e o pedido seguinte funciona`
  - `memória esgotada termina com E_VIEW_MEMORY e o pedido seguinte funciona`
  - `versões diferentes da base não dividem cálculo nem resultado`
  - `um pedido heavy não atrasa um interactive`
  - `close encerra tudo e rejeita quem espera`
  - com o worker real: `visão pequena chega sem mapa` e `erro E_UNKNOWN_REF chega com o código`
- [ ] **Step 2:** `node --test apps/gui/server/view-pool.test.mjs` → FAIL.
- [ ] **Step 3:** implementar. **Step 4:** PASS, em Node 20 e 22.
- [ ] **Step 5:** commit `feat(gui): pool de workers para calcular visões`.

### Task 7: Rotas da GUI sobre o pool

**Files:** Modify `apps/gui/server/views.mjs`, `app.mjs`, `ask/tools.mjs`, `plan/preview.mjs`, `plan/routes.mjs`. Test:
`apps/gui/server/app.test.mjs`, `tools.test.mjs`, `plan-routes.test.mjs`, `plan-apply.test.mjs`.

**Interfaces:**
- Consumes: Tarefa 6; `renderViews({ draw })` (Tarefa 5).
- Produces: `POST /api/bases/:b/view` com `{ spec, mode?: 'auto' | 'full' | 'force' }` (padrão `auto`) →

```ts
ViewResult & { summary?: { kind, note, full, units, systems }, pending?: boolean }
```

- `auto`: completa do cache; senão a que chegar primeiro em 2 s; senão o mapa com `pending: true`. Não cabe → mapa, sem
  `pending`. Se o mapa ainda não estiver pronto aos 2 s, espera o primeiro dos dois. Para `kind: 'list'`, `html` é `null`.
- `full`: junta-se ao cálculo em curso ou o inicia (30 s). `force`: 5 min. Fechar a conexão libera o pedido.
- Falha por tempo ou memória fica no cache da versão: `auto` volta com o mapa e `summary.reason` (`'tempo' | 'memoria'`), sem
  recalcular; `force` sempre recalcula. A chave do cache separa mapa e completa.

- [ ] **Step 1: testes que falham:** um por regra acima; mais
  - `modo desconhecido → 400`
  - `durante um force que não termina, GET /find responde em menos de 500 ms`
  - `ask: visão que não cabe responde com o mapa` e `try_view não calcula layout do que não cabe; devolve o alerta de tamanho`
  - `prévia: visão que não cabe vem com summary; a que falha não derruba as outras`
  - `aplicar: os diagramas são calculados pelo pool e o servidor responde durante o cálculo`
  - `resposta de erro não traz caminho da máquina`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar; `startServer` cria e fecha o pool. **Step 4:** `npm --prefix apps/gui test` → PASS.
- [ ] **Step 5:** commit `feat(gui): visões fora da thread do servidor, com mapa quando demora`.

### Task 8: Tela do resumo

**Files:** Create `apps/gui/web/src/SummaryBar.tsx`, `SystemList.tsx` e os testes. Modify `api.ts`, `App.tsx`, `styles.css`,
`plan/` (resultado do aplicar com `summarized` e `failed`).

**Interfaces:**
- Consumes: a resposta da Tarefa 7.
- Produces: `<SummaryBar summary pending elapsedMs drawing error onOpen(ids) onDrawAll onCancel />`;
  `<SystemList systems onOpen(spec) />`.

- Comportamento: a barra fica acima do mapa, com a nota, uma caixa de seleção por unidade, "Abrir seleção" (habilitado com uma
  ou mais) e "Desenhar tudo mesmo assim". Clicar numa caixa do mapa (evento `select` da ponte) abre a unidade; `summary:none`
  abre a lista de sistemas. No mapa não há cartão de elemento, menu de contexto nem agrupar/desagrupar. O recorte entra no
  histórico; Voltar retorna ao mapa. Com `pending`, a tela pede `mode: 'full'` sozinha e troca pelo diagrama quando chegar, **só
  se a pessoa ainda estiver nessa visão e base**, preservando a posição no histórico. "Desenhar tudo" mostra o tempo decorrido e
  "Cancelar". Erros: `Não deu para desenhar em 5 minutos`, `Faltou memória para desenhar tudo`, `Erro ao desenhar`.

- [ ] **Step 1: testes que falham** (Vitest), um por frase do comportamento; mais
  - `completa que chega depois de navegar não troca a tela`
  - `trocar de base durante o cálculo aborta o pedido`
  - `lista filtra sem diferenciar acento nem maiúscula`
  - `a barra é operável por teclado e a nota é anunciada (role="status")`
- [ ] **Step 2:** FAIL. **Step 3:** implementar com os tokens do P19. **Step 4:** `npm run gui:test` → PASS.
- [ ] **Step 5:** olhar em Chromium, claro e escuro, em 1600 × 900 e 1280 × 720: mapa, lista, desenhando, erro.
- [ ] **Step 6:** commit `feat(gui): mapa resumido, seleção de unidades e desenhar tudo`.

### Task 9: Releitura da base

**Files:** Modify (se confirmado) `apps/gui/server/bases.mjs`. Test: `apps/gui/server/bases.test.mjs`.

- [ ] **Step 1: perfil.** Base grande em markdown, servidor em processo próprio com `--cpu-prof`, abrir `unidade-bu-1` no navegador
  cinco vezes. Atribuir os ~9 s de diferença entre servidor e navegador a: releitura, catálogo, transferência, interface.
  Registrar em `docs/desempenho/medicao-2.md`.
- [ ] **Step 2: portão.** Se a releitura não for a maior parcela, parar a tarefa aqui, registrar a causa achada e levar ao dono.
- [ ] **Step 3: testes que falham:**
  - `nada mudou no disco: a base não é relida`
  - `arquivo editado, criado ou removido: a base é recarregada em até um ciclo`
  - `a releitura local roda fora da thread principal`
  - `reload depois de gravar continua lendo a versão nova`
- [ ] **Step 4:** assinatura barata por ciclo (caminho, `mtimeMs` e tamanho de cada arquivo da base, com `fs.promises`); mudou → ler
  pelo `readOffThread` que as remotas já usam. A primeira carga continua síncrona.
- [ ] **Step 5:** `npm --prefix apps/gui test` → PASS; repetir o perfil e registrar o depois. Commit
  `perf(gui): relê a base só quando muda, fora da thread principal`.

### Task 10: Benchmark, calibração e CI

**Files:** Modify `bench/servidor.mjs`, `navegador.mjs`, `medir.mjs`, `concorrencia.mjs`, testes `tests/bench-*.test.mjs`,
`scripts/lib/view-size.mjs` (constantes), `.github/workflows/ci.yml`, `apps/gui/e2e/`. Create `docs/desempenho/medicao-2.md` e os JSON.

- [ ] **Step 1:** nos gestos de visão, medir a completa com `mode: 'full'`; acrescentar `paisagem-mapa` e `matriz-mapa` (`auto`, primeira
  resposta). No navegador, `abrir` termina na primeira coisa útil (diagrama, mapa ou lista) e `abrir-completo` na visão completa.
  Orçamentos da tabela do spec em `medir.mjs`. Contra uma raiz antiga (sem `mode`), os gestos novos saem como "não medido".
  Testes primeiro.
- [ ] **Step 2:** e2e na base média: `abre no mapa`, `abre uma unidade`, `abre duas`, `desenha tudo e cancela`, `o servidor responde
  durante o desenho`.
- [ ] **Step 3: calibrar `LIMITS`:** medir C4 e ArchiMate sintéticos em volta dos valores iniciais; o limite é o maior tamanho que sai em
  até 20 s. O panorama da pequena (106/232) tem de caber e o da média (406/865) não. Medição e valores no comentário do arquivo.
- [ ] **Step 4:** rodar as três faixas nos dois conectores, em processo destacado da sessão, uma faixa por JSON. O controlador acompanha;
  nada pesado roda junto.
- [ ] **Step 5:** relatório `medicao-2.md`: antes e depois por gesto, o que ficou fora da meta com o número, e o que não foi medido.
- [ ] **Step 6:** no job `desempenho`, retirar das exclusões os gestos pesados que, na pequena, somem no máximo 5 min ao job.
- [ ] **Step 7:** commit `docs(bench): medição 2 e gestos pesados no CI`.

### Task 11: Documentação e fechamento

**Files:** Modify `CHANGELOG.md`, guias que descrevem GUI e CLI, `docs/modelo-de-ameacas.md` se os workers mudarem algo nele,
`skills/archlens-query` só se a instrução atual ficar errada, `docs/superpowers/roadmap-produto/` (estado do P05).

- [ ] **Step 1:** documentar o mapa resumido, `--full`, os limites e o código de saída 1.
- [ ] **Step 2:** avaliar o archlens-ask; `npm run check-ask`. Se uma skill ou `references/` mudou, `npm run ask` e
  `npm --prefix apps/gui run prompt`.
- [ ] **Step 3:** `npm run ci`, `npm run gui:test` e `npm --prefix apps/gui run test:e2e` → PASS.
- [ ] **Step 4:** commit `docs: performance e visões grandes (P05, ciclo 2)`.
