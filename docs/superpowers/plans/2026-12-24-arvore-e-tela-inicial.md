# Árvore da arquitetura e tela inicial da GUI: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** abrir uma base numa página inicial com quatro portas de entrada e navegar pela arquitetura numa árvore própria, com os gráficos de cada nó e o
cruzamento entre unidades.

**Architecture:** o servidor da GUI passa a informar, no catálogo, a unidade efetiva de cada elemento e o que cada unidade usa das outras; também marca o gráfico
principal de um nó e monta a visão do cruzamento com campos que já existem. No front, uma função pura transforma o catálogo em árvore; a árvore, a lista de visões
e a página inicial são componentes separados; "estar no Início" é um estado do histórico.

**Tech Stack:** Node ESM (`.mjs`, `node:test`), React 18 + TypeScript + Vite (Vitest, Testing Library), playwright-core.

**Spec:** [2026-12-24-arvore-e-tela-inicial-design.md](../specs/2026-12-24-arvore-e-tela-inicial-design.md). Leia antes: é a autoridade; este plano a argumenta.

## Global Constraints

- Nada muda em `scripts/lib`, `references/`, `skills/`, `schemas/` nem `portable/archlens-ask`. Nenhuma dependência nova.
- Nada de `allow-same-origin`, `on*=` nem recurso externo no HTML gerado. O iframe e a CSP não mudam.
- Textos da interface, comentários, documentos e commits em português do Brasil, linguagem simples. Textos entre aspas neste plano são exatos.
- Cores, fontes e foco vêm dos tokens de `apps/gui/web/src/styles.css` (P19). Contraste mínimo de 4,5:1 em texto.
- A regra dos gráficos mora só em `actionsFor` (servidor); o front não a repete.
- Metas, nas três faixas: abrir até a página inicial em 1 s (navegador, servidor no ar); na grande, abrir ou fechar pasta em 200 ms e filtrar em 200 ms.
- Cada tarefa termina com `npm run lint` e `npm --prefix apps/gui run typecheck` limpos e um commit, com o trailer de coautoria do modelo que escreveu.
- Testes do front: `npm --prefix apps/gui run test:web -- <arquivo>`. Do servidor: `node --test apps/gui/server/<arquivo>`. e2e: `npm --prefix apps/gui run test:e2e`.
- Fixtures: testes novos usam `tests/fixtures/` ou modelos montados no próprio teste, nunca o conteúdo de `examples/`.

## Review Focus

1. **Pai e filho em unidades diferentes** (o container tem `group` próprio): cada um aparece na sua unidade e nenhum some. (Tarefa 3)
2. **Dois cliques rápidos num nó, ou clique num segundo nó antes de o primeiro gráfico chegar:** vence o último; o anterior não aparece depois. (Tarefa 6)
3. **Selecionar pela árvore com um mapa resumido na tela:** o cartão aparece, embora o mapa hoje o esconda. (Tarefa 6)
4. **Editor de propriedades sujo no cartão** e clique na árvore ou em Início: pergunta antes de descartar, como hoje. (Tarefas 6 e 7)
5. **Trocar de base ou voltar ao Início com um desenho em andamento:** o pedido é cancelado e a resposta tardia não tira a pessoa de onde está. (Tarefa 7)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/units.mjs` (novo) | unidade efetiva, "usa de outras" e elementos que cruzam |
| `apps/gui/server/catalog.mjs`, `navigation.mjs`, `app.mjs` | catálogo ampliado, gráfico principal, rota do cruzamento |
| `apps/gui/web/src/tree.ts` (novo) | catálogo → árvore, linhas visíveis, filtro, pastas |
| `apps/gui/web/src/ArchTree.tsx` (novo) | a aba Árvore |
| `apps/gui/web/src/ViewsTab.tsx` (novo, sai de `Explorer.tsx`, que é apagado) | a aba Visões |
| `apps/gui/web/src/Home.tsx` (novo) | a página inicial |
| `apps/gui/web/src/{api,history,Shell,Details,App,icons}` | tipos, estado "Início", faixa de ícones, gráficos no cartão, ligação |
| `bench/{navegador,medir,run}.mjs` | gestos `abrir`, `panorama` e `panorama-completo` |

---

### Task 1: catálogo com unidades e perguntas prontas

**Files:** Create `apps/gui/server/units.mjs`, `apps/gui/server/units.test.mjs`. Modify `apps/gui/server/catalog.mjs`, `apps/gui/web/src/api.ts`.

**Interfaces — Produces:**
- `unitsOf(model) → { uses: Record<unitId, string[]>, supports: Map<supportedId, Set<supporterId>> }`, memorizado por `model` num `WeakMap`.
- `catalog(ctx)` ganha: em cada elemento, `unit: string|null` (o `groupId` efetivo), `status: string`, `external: boolean`; na raiz, `uses` e
  `starters: { title: string, spec: ViewSpec }[]`.
- Em `api.ts`: `ElementEntry` com `unit?`, `status?`, `external?`; `Catalog` com `uses?` e `starters?`.

- [ ] **Step 1: testes que falham.** Modelo no próprio teste (via `normalizeModel`): unidades `ec`, `pg`, `lg`; oferta `of` (`product`, `ec`); `f1` (`business-function`, `pg`)
  e `f2` (`lg`), ambos `serving` → `of`; sistema `s` em `pg` com container `s.c` sem `group`; `s.c` `serving` → `f2`; elemento `solto` sem unidade `serving` → `of`.

```js
assert.deepEqual(unitsOf(model).uses, { ec: ['f1', 'f2'], pg: [], lg: ['s.c'] });   // `solto` não entra: não é de outra unidade
assert.equal(entry('s.c').unit, 'pg');                                             // herdada do pai
assert.strictEqual(unitsOf(model), unitsOf(model));                                // memorizado
```

  E mais: `composition` e `access` contam pela direção de `supportDirection`; `flow` e `triggering` contam; `association` não conta; cada id aparece uma vez, na ordem do modelo.
- [ ] **Step 2: teste das perguntas.** A oferta (`product`, na falta `business-service`) e o sistema (`kind` `softwareSystem`, não externo) com mais relações diretas, contando as dos
  descendentes no sistema; empate pelo nome em ordem alfabética. Títulos exatos: `O que sustenta ${nome}?` e `Quem depende de ${nome}?`. Specs: as de "Todos" em
  "Do que depende" e "Quem depende" de `actionsFor`; se a ação não existe, a pergunta some. Elementos `retired` ficam de fora.
- [ ] **Step 3:** rodar `node --test apps/gui/server/units.test.mjs`; falha por módulo inexistente.
- [ ] **Step 4:** implementar, numa passada só pelas relações.
- [ ] **Step 5:** `node --test apps/gui/server/*.test.mjs` passa. Medir `catalog(ctx)` na base sintética grande (`gerarModelo('grande')` de `bench/gerar.mjs`) antes e depois, e anotar
  no relatório da tarefa; o acréscimo não passa de 100 ms.
- [ ] **Step 6:** commit `feat(gui): catálogo diz a unidade de cada elemento e o que cada uma usa das outras`.

### Task 2: gráfico principal e visão do cruzamento

**Files:** Modify `apps/gui/server/navigation.mjs`, `units.mjs`, `app.mjs`, `apps/gui/web/src/api.ts`. Test `navigation.test.mjs`, `units.test.mjs`, `app.test.mjs`.

**Interfaces — Consumes:** `unitsOf`. **Produces:**
- `Action.main?: true`, em exatamente uma ação com `spec` (na raiz ou num `sub`) por elemento que tenha ações.
- `crossing(ctx, unitIds) → { title: string, archimate: ViewSpec|null, c4: ViewSpec|null }`.
- `POST /api/bases/:b/crossing` com `{ units: string[] }`. Em `api.ts`: `getCrossing(base, units): Promise<Crossing>`.

- [ ] **Step 1: testes do gráfico principal.** Por tipo: agrupamento → a ação "Abrir grupo" (ou a versão em camadas, em ArchiMate); `softwareSystem` → "Contexto (C4)"; container →
  "Containers do sistema, foco aqui (C4)"; componente → "Componentes do container (C4)"; camadas `technology` e `physical` → "Todos" de "Quem depende"; os demais → "Todos" de
  "Do que depende". Sem a ação da tabela → "Ver em ArchiMate (camadas)". `primary` não muda em nenhum caso (comparar com o resultado de antes da mudança).
- [ ] **Step 2: testes do cruzamento**, com o modelo da Tarefa 1 e `crossing(ctx, ['pg', 'lg'])`:

```js
assert.equal(r.title, 'Pagamentos e Logística: o que cruza');
assert.deepEqual([...r.archimate.include].sort(), ['f1', 'f2', 'of', 's.c']);      // `of` é de uma terceira unidade
assert.deepEqual({ ...r.archimate, include: 0 }, { notation: 'archimate', viewpoint: 'custom', layers: [], include: 0, derive: false,
  groups: { frames: true }, title: r.title });
```

  Três unidades: "A, B e C: o que cruza". Elemento de fora sustentado por só uma das marcadas não entra. Relação sem direção (`association`) entre as marcadas entra pela regra 1.
  Nada cruza: `archimate` e `c4` nulos. `c4`: `{ notation: 'c4', level: 'landscape', focus, depth: 0, groups: { frames: true }, title }`, em que `focus` são os sistemas (o
  `systemOf` de containers e componentes) e pessoas da lista, sem repetir; nulo quando não há nenhum. Resolver as duas specs com `resolveView` dá exatamente esses nós.
- [ ] **Step 3: testes da rota:** menos de duas unidades diferentes, id inexistente, id que não é agrupamento ou agrupamento `retired` → 400 com mensagem em português.
- [ ] **Step 4:** rodar e ver falhar; implementar; `node --test apps/gui/server/*.test.mjs` passa.
- [ ] **Step 5:** commit `feat(gui): gráfico principal do nó e visão do que cruza entre unidades`.

### Task 3: a árvore como função pura

**Files:** Create `apps/gui/web/src/tree.ts`, `tree.test.ts`.

**Interfaces — Consumes:** `Catalog` da Tarefa 1. **Produces:**

```ts
export type NodeKind = 'folder' | 'unit' | 'element';
export interface TreeNode { key: string; kind: NodeKind; label: string; id?: string; tag?: string; count?: number; layer?: string; status?: string; children: TreeNode[] }
export interface Row extends Omit<TreeNode, 'children'> { level: number; expandable: boolean; open: boolean; setSize: number; posInSet: number }
export function buildTree(c: Catalog, unit?: string | null): TreeNode[];
export function visibleRows(nodes: TreeNode[], open: ReadonlySet<string>): Row[];
export function filterElements(c: Catalog, q: string, unit?: string | null, limit?: number): { rows: Row[]; rest: number };  // limit = 100
export function doors(c: Catalog): { key: string; label: string; count: number }[];   // para "Pelos nós"
export function openTo(key: string): string[];                                       // a pasta e as que a contêm
export const INITIAL_OPEN: string[];                                                 // ['units', 'layer/business', 'layer/application']
```

Chaves: `units`, `units/<unidade>`, `units/<unidade>/<pasta>`, `units/<unidade>/uses/<origem>`, `layer/<camada>`, `layer/<camada>/<pasta>`; um elemento acrescenta `/<id>` à chave de quem o
contém. Camadas, na ordem: `motivation` "Motivação", `strategy` "Estratégia", `business` "Negócio", `application` "Aplicação", `technology` "Tecnologia e física" (inclui `physical`),
`implementation` "Implementação", `other` "Outros".

| Camada | Pasta: tipos |
|---|---|
| business | `offers` "Ofertas": product, contract · `services` "Serviços": business-service, business-interface · `processes` "Processos e funções": business-process, business-function, business-interaction, business-event · `people` "Pessoas e papéis": business-actor, business-role, business-collaboration · `information` "Informações": business-object, representation |
| application | `systems` "Sistemas": application-component, application-collaboration · `app-services` "Serviços e funções de aplicação": application-service, -interface, -function, -interaction, -process, -event · `data` "Dados": data-object |
| technology | `nodes` "Nós e software": node, device, system-software, technology-collaboration, equipment, facility · `tech-services` "Serviços de tecnologia": technology-service, -interface, -function, -process, -interaction, -event · `networks` "Redes": path, communication-network, distribution-network · `artifacts` "Artefatos": artifact, material |
| motivation, strategy, implementation, other | uma pasta por tipo, com o nome de `ARCHIMATE_PT` |

Tipo desconhecido: pasta `misc` "Outros" da camada dele (camada desconhecida: `other`).

- [ ] **Step 1: testes que falham.**
  - Com um catálogo que tem um elemento de cada tipo de `ELEMENT_TYPES` e um tipo inventado, os ids nas pastas de camada, sem as unidades, são exatamente os ids do catálogo menos os
    agrupamentos, cada um uma vez.
  - Filho aninha no pai mesmo de outra camada; pai inexistente ou ciclo de `parent` deixa o elemento na raiz da pasta dele, sem laço infinito.
  - Na unidade: pastas vazias não aparecem; elemento cujo pai é de outra unidade vira raiz na pasta do tipo dele; "Usa de outras unidades" (`uses`) agrupa pela origem, na ordem
    alfabética, e um container ali tem `tag` igual ao nome do sistema.
  - Nas camadas, `tag` é o nome da unidade; externo sem unidade → "externo". `status` `retired` vai na linha.
  - Sem agrupamentos não há `units`. Com `unit` informado: não há `units`, só elementos dela, sem pastas vazias; um filho da unidade com pai de outra vira raiz.
  - Ordem com `localeCompare('pt-BR', { numeric: true })`: "Sistema 2" antes de "Sistema 10".
  - `filterElements` ignora acento e maiúscula, acha por nome e por id, devolve `rest`, e a `tag` tem tipo e unidade ("Sistema de software, Logística").
  - `doors`: "Unidades de negócio" primeiro (se houver), as pastas de `business`, `application` e `technology` com elementos, e uma porta por outra camada com elementos.
  - `visibleRows` numera `level` a partir de 1, com `setSize` e `posInSet` corretos.
- [ ] **Step 2:** rodar e ver falhar; implementar.
- [ ] **Step 3: teste de tempo:** 14 000 elementos em 11 unidades; `buildTree` até 150 ms e `visibleRows` mais `filterElements` até 50 ms cada, no melhor de 5.
- [ ] **Step 4:** testes passam; commit `feat(gui): árvore da arquitetura montada a partir do catálogo`.

### Task 4: componente da árvore

**Files:** Create `apps/gui/web/src/ArchTree.tsx`, `ArchTree.test.tsx`. Modify `styles.css`.

**Interfaces — Consumes:** `tree.ts`. **Produces:**

```ts
export interface ArchTreeProps {
  catalog: Catalog; selected: string | null;
  /** Cada incremento de `n` abre e mostra a pasta `key`. */
  reveal?: { key: string; n: number };
  onSelect: (id: string) => void; onOpen: (id: string) => void;
  onCross: (units: string[]) => void;
  /** Resposta do último cruzamento sem resultado. */
  crossNote?: string | null;
}
```

- [ ] **Step 1: testes que falham.**
  - `role="tree"` com nome "Árvore da arquitetura"; linhas `treeitem` com `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` só nas que abrem e `aria-selected`. Foco no contêiner, com
    `aria-activedescendant`.
  - Um clique num elemento chama `onSelect` na hora; dois cliques chamam `onSelect` uma vez e `onOpen` uma vez; clique na seta só abre ou fecha.
  - Teclado conforme a tabela "Clique, dois cliques, teclado" do desenho. `←` numa linha fechada vai ao pai; `→` numa aberta vai ao primeiro filho.
  - Campo "Filtrar a árvore": texto mostra a lista com "Mais N elementos" quando sobra; limpar volta à árvore como estava. Sem resultado: "Nenhum elemento com esse nome."
  - Seletor "Unidade", com "Todas as unidades" primeiro; não aparece sem unidades.
  - Marcar uma unidade não mostra o botão; duas mostram "Ver o que cruza (2 unidades)", que chama `onCross` com os ids na ordem da árvore. Unidade `retired`: caixa desabilitada e a
    etiqueta "aposentada" (elementos: "aposentado").
  - `reveal` abre as pastas até a chave, rola até ela e a torna a linha ativa; tira o filtro e o seletor.
  - Trocar de `catalog.id` zera aberto, marcado, filtro e seletor. O mesmo `id` com catálogo novo mantém.
- [ ] **Step 2:** rodar e ver falhar; implementar. Linhas de altura fixa (28 px) e só as visíveis, mais uma folga, no DOM; com `clientHeight` zero (jsdom), considerar 600 px.
- [ ] **Step 3:** teste: com 1 000 linhas abertas há menos de 100 `treeitem` no DOM, e a linha ativa está sempre entre elas.
- [ ] **Step 4:** testes passam; commit `feat(gui): aba com a árvore, teclado e marcação de unidades`.

### Task 5: gráficos no cartão e aba Visões

**Files:** Modify `Details.tsx`, `Details.test.tsx`, `styles.css`. Create `ViewsTab.tsx`, `ViewsTab.test.tsx` (com os testes de visões que hoje estão em `Explorer.test.tsx`).

**Interfaces — Produces:** `DetailsProps.charts?: { actions: Action[]; onOpen: (a: Action) => void }`; `ViewsTab({ catalog, activeTitle, onOpenView })`, com as props de mesmo nome do `Explorer`.

- [ ] **Step 1: testes do cartão.** Com `charts`, a primeira seção é "Gráficos": um botão por ação com `spec`, o principal primeiro e destacado; uma ação com `sub` é um botão que mostra as
  dela no lugar (`aria-expanded`). Escolher chama `onOpen` com a ação. Sem `charts` ou sem ações, a seção não existe (é o caso do Planejar).
- [ ] **Step 2: testes da aba.** Os de `Explorer.test.tsx` sobre visões, com a classe `explorer` mantida no contêiner (o benchmark a usa); sem filtro nem árvore. Sem visões: "Esta base não tem visões."
- [ ] **Step 3:** rodar e ver falhar; implementar. `Explorer.tsx` só é apagado na Tarefa 6.
- [ ] **Step 4:** testes passam; commit `feat(gui): gráficos do nó no cartão e aba só de visões`.

### Task 6: ligar a árvore à GUI

**Files:** Modify `Shell.tsx`, `App.tsx`, `history.ts`, `icons.tsx` e os testes deles. Delete `Explorer.tsx`, `Explorer.test.tsx`. Create `App.tree.test.tsx`.

**Interfaces — Consumes:** Tarefas 1 a 5. **Produces:**
- `LeftTab = 'chat' | 'views' | 'tree' | null`; `leftContent: { chat; views; tree }`; `ShellProps.treeRequest?: number` abre a aba Árvore e `viewsRequest?: number` a Visões, como `chatRequest`.
- `Step.kind` ganha `'Árvore'`; `Step.pair?: { archimate: ViewSpec | null; c4: ViewSpec | null }`.
- Em `App.tsx`: `selectOnly(id)` e `openMain(id)`.

A GUI ainda abre no panorama nesta tarefa.

- [ ] **Step 1: testes que falham** (`App.tree.test.tsx`, com os mocks de `App.test.tsx`):
  - Um clique num nó fora da visão não chama `getView`; o cartão aparece com os gráficos de `getActions(base, id, spec da visão)`. Se está na visão, `send` recebe `{ type: 'select', id }`.
  - Dois cliques abrem a ação `main`, com o passo do tipo "Árvore" e o título "*ação*: *nome*". Abrir A e logo B, com A respondendo por último: fica B.
  - Com um mapa resumido na tela, selecionar pela árvore mostra o cartão; fechar o cartão ou selecionar uma caixa do mapa volta ao comportamento de hoje.
  - Editor sujo no cartão: clicar noutro nó pergunta; recusar mantém seleção e texto.
  - `onCross` chama `getCrossing` e abre `archimate`, com `pair` no passo. O botão C4 usa `pair.c4` sem chamar `flip`, o ArchiMate volta a `pair.archimate`, e o C4 fica desabilitado com
    `pair.c4` nulo. Com `archimate` nulo, nenhuma visão abre e a árvore mostra "Nada cruza entre A e B".
  - A busca por nome continua como hoje (`pickElement`).
- [ ] **Step 2: testes do Shell:** botões "Conversa e histórico", "Visões" e "Árvore da arquitetura"; sem preferência guardada, abre a Árvore; valor guardado desconhecido também.
- [ ] **Step 3:** rodar e ver falhar; implementar; apagar o Explorador e atualizar quem usava o botão "Explorador" nos testes.
- [ ] **Step 4:** `npm run gui:test` passa; e2e passa com o seletor novo.
- [ ] **Step 5:** commit `feat(gui): árvore e visões em abas próprias, com o que cruza entre unidades`.

### Task 7: página inicial

**Files:** Create `Home.tsx`, `Home.test.tsx`, `App.home.test.tsx`, `apps/gui/e2e/home.test.mjs`. Modify `history.ts`, `App.tsx`, `Shell.tsx`, `styles.css` e os testes que esperam o
panorama na abertura.

**Interfaces — Produces:**
- `HistoryState.home: boolean` (inicial `true`); ação `{ type: 'home' }` o liga e zera `pending`; `loaded`, `go` e `reset`: os dois primeiros desligam, `reset` liga. No Início, `step` do App é
  `undefined`, e `loaded` continua a trilha a partir de `cur`.
- `ShellProps.home?: { active: boolean; onHome: () => void }`: botão "Início", o primeiro da faixa, com `aria-current="page"` quando ativo.

```ts
export interface HomeProps {
  catalog: Catalog; askEnabled: boolean;
  /** Há passos no histórico: o último aberto. */
  back?: { title: string; onBack: () => void };
  onAsk: (q: string) => void; onSearch: (q: string) => void;
  onOpenView: (spec: ViewSpec, title: string) => void;
  onOpenUnit: (id: string) => void; onFolder: (key: string) => void;
  onAllViews: () => void;
}
```

- [ ] **Step 1: testes da página** contra a seção "Página inicial" do desenho: título e totais (singular, plural e zero omitido; "sistemas" conta `kind` `softwareSystem`); campo com e
  sem modelo ("Pergunte sobre a arquitetura" e "Buscar elemento pelo nome"); perguntas prontas; as três colunas com os limites de 8 e 6 e os links "Ver todas na árvore" e "Ver todas";
  "salva" e "sugerida"; coluna vazia some; sem landscape não há "Panorama da empresa"; base vazia só com título e "Esta base ainda não tem elementos."; `back` mostra
  "Voltar para *título*". Títulos das colunas são `h2`, e tudo que age é `button` ou `form`.
- [ ] **Step 2: testes do App:**
  - Abrir a base não chama `getView`. "Panorama da empresa" chama com a spec de `pickInitialView`.
  - Início com um desenho em andamento aborta o pedido; a resposta tardia não sai do Início. Trocar de base leva ao Início da outra.
  - No Início, os botões de notação estão desabilitados, e selecionar um nó na árvore mostra o cartão sobre a página.
  - Abrir uma visão depois de voltar ao Início continua a trilha; clicar num passo do histórico ou em "Voltar para" volta a ele.
  - Editor sujo: Início pergunta antes. Uma pergunta feita no Início abre a Conversa, e o Início fica até a resposta trazer uma visão.
  - Erro ao abrir uma visão a partir do Início aparece no status e o Início continua.
- [ ] **Step 3:** rodar e ver falhar; implementar.
- [ ] **Step 4: testes existentes.** Nos do front e do e2e que dependem da visão na abertura, acrescentar um passo comum que clica em "Panorama da empresa"; não enfraquecer nenhuma verificação.
- [ ] **Step 5: e2e novo**, numa base gravada em pasta temporária com três unidades e uma oferta que cruza: abrir não faz pedido a `/view`; panorama com um clique; chegar pelo teclado, da
  árvore, ao gráfico principal de um container; "o que cruza" desenha a oferta da terceira unidade e volta ao Início; nenhuma violação de CSP nem erro no console.
- [ ] **Step 6:** `npm run gui:test` e e2e passam; commit `feat(gui): a base abre numa página inicial, sem pedir diagrama`.

### Task 8: benchmark e metas

**Files:** Modify `bench/navegador.mjs`, `bench/medir.mjs`, `bench/run.mjs`, `tests/bench-gestos.test.mjs`, `tests/bench-run.test.mjs`, `apps/gui/e2e/bench.test.mjs`, `CONTRIBUTING.md`. Create
`docs/desempenho/medicao-3.md`.

- [ ] **Step 1: testes que falham.** `GESTOS_NAVEGADOR = ['abrir', 'panorama', 'panorama-completo', 'visao-comum', 'visao-central', 'unidade', 'interseccao', 'arvore-abrir', 'arvore-filtrar']`.
  - `abrir`: até a página inicial utilizável; orçamento 1000 nas três faixas. Contra uma raiz sem página inicial, vai até a primeira coisa útil, como hoje, e `apareceu` diz o que veio.
  - `panorama`: do clique até diagrama, mapa ou lista; `{ pequena: 2000, media: 2000, grande: 5000 }`. `panorama-completo`: do clique até o diagrama completo; `{ pequena: 10000 }`. Substitui `abrir-completo`.
  - `arvore-abrir`: abrir a pasta "Sistemas" até as linhas aparecerem; `arvore-filtrar`: da última tecla até a lista; `{ grande: 200 }` cada.
  - Contra uma raiz sem página inicial ou sem árvore, os gestos que dependem dela vêm `naoMedido` com o motivo. Os demais abrem a aba "Visões" ou, na raiz antiga, "Explorador".
  - Em `run.mjs`, `abrir`, `panorama` e `panorama-completo` rodam na base completa.
- [ ] **Step 2:** ver falhar; implementar; testes da raiz e `bench.test.mjs` passam.
- [ ] **Step 3: medir** com a máquina livre: nível 2, três faixas, json e markdown, 3 repetições. Sem mais nada rodando ao mesmo tempo.
- [ ] **Step 4: relatório** `medicao-3.md`: tabela contra as metas, o aviso de que o `abrir` antigo não se compara com o novo, e qualquer estouro dito com o número. Estouro de `abrir`, `arvore-abrir` ou
  `arvore-filtrar` é defeito desta entrega: corrigir e medir de novo.
- [ ] **Step 5:** commit `feat(bench): página inicial, panorama e árvore medidos`.

### Task 9: documentação e fechamento

**Files:** Modify `docs/GUI.md`, `docs/superpowers/specs/2026-10-28-archlens-gui-design.md`, `CHANGELOG.md`, `docs/superpowers/roadmap-produto/README.md`, `P20-arvore-da-arquitetura-e-tela-inicial.md`.

- [ ] **Step 1:** `GUI.md`: página inicial, as quatro portas, árvore (clique, dois cliques, teclado), unidades e "o que cruza", com o limite das ligações diretas. Trocar toda menção ao Explorador.
- [ ] **Step 2:** CHANGELOG em "Adicionado" e "Mudado", dizendo que um clique na árvore não troca mais o diagrama e que a base não abre mais no panorama. Roadmap: P20 feito, próximo é o P10 (defeitos).
- [ ] **Step 3:** `npm run ci`, `npm run gui:test` e e2e passam. `npm run check-ask` limpo: "archlens-ask: sem impacto".
- [ ] **Step 4:** commit `docs: árvore da arquitetura e página inicial (P20)`.
