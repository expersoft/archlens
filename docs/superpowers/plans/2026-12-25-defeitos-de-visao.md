# Defeitos de visão do P10: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o apply remove a relação certa, nenhum sistema perde ligações pela granularidade, e a prévia distingue planejado, inferido e pendência de visão.

**Architecture:** `merge.mjs` fixa os ids das relações antes das operações e deixa de casar relações novas com as que o delta remove. `query-archimate.mjs`
eleva ao ancestral visível as relações escondidas pela granularidade e só depois deriva. `render.mjs` ganha a marca de inferido e a etiqueta de pendência da visão.

**Tech Stack:** Node ESM (`.mjs`, `node:test`), SVG e CSS gerados em `render.mjs`, playwright-core no e2e da GUI.

**Spec:** [2026-12-25-defeitos-de-visao-design.md](../specs/2026-12-25-defeitos-de-visao-design.md). Leia antes: é a autoridade.

## Global Constraints

- Formato 2.0 intocado: nenhum tipo, campo ou `id` novo gravado em base existente. Nenhuma dependência nova.
- Visões C4 e `granularity: "component"` resolvem exatamente como hoje.
- Nada de `on*=`, recurso externo ou `allow-same-origin`. Todo texto da base passa por `esc`.
- Testes usam `tests/fixtures/` ou modelos montados no teste, nunca `examples/`.
- Interface, documentação e commits em português do Brasil, linguagem simples. Contraste mínimo de 4,5:1 nos dois temas.
- Não rebaixar regra de lint. Snapshot só muda com `UPDATE_SNAPSHOTS=1` e o diff lido linha a linha.
- Cada tarefa termina com `npm run lint` limpo, os testes da tarefa passando e um commit com os trailers de atribuição da sessão.

## Review Focus

1. **Base sem ids gravada por conector** (json e markdown): remover duas de três paralelas e reler do store deixa a terceira. (Tarefa 1)
2. **Elemento removido junto com uma paralela dele na mesma rodada:** a segunda operação dá `E_UNKNOWN_REF`, não remove outra coisa. (Tarefa 1)
3. **Container escondido por `exclude`, com o sistema visível:** a relação dele não sobe para o sistema. (Tarefa 3)
4. **Dois containers do mesmo sistema ligados entre si:** nenhuma seta do sistema para ele mesmo. (Tarefa 3)
5. **Pergunta de visão com `<script>` ou aspas no título:** aparece como texto na etiqueta. (Tarefa 5)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/merge.mjs` | ids fixos nas operações; relações removidas fora do casamento |
| `scripts/lib/preview.mjs`, `scripts/lib/api.mjs` | a prévia não pareia o que o plano remove; pendência da visão |
| `scripts/lib/query-archimate.mjs` | elevação e derivação |
| `scripts/lib/render.mjs`, `scripts/lib/layout.mjs` | marca de inferido, tracejados, etiqueta, legenda |
| `tests/{merge,preview,query,render}.test.mjs` | testes de cada tarefa |
| `references/`, `docs/GUIA.md`, `portable/archlens-ask/`, `CHANGELOG.md`, `examples/` | derivados e textos (Tarefa 6) |

---

### Task 1: remover a relação pedida

**Files:** Modify `scripts/lib/merge.mjs` · Test `tests/merge.test.mjs`, `tests/preview.test.mjs`

**Interfaces:** Produces: `ctx.relIds: Map<relaçãoCrua, string>`, preenchido no começo de `runOps`. `relIds(ctx)` e `relationshipIds(raw)` não mudam.

- [ ] **Step 1: testes que falham.** Em `merge.test.mjs`, com `threeParallels()`: a base `shop()` mais três `serving` de `pagamentos` para `cliente`, sem `id`,
  com descrições `um`, `dois`, `três`. Ids: `pagamentos-serving-cliente`, `…#2`, `…#3`.

```js
for (const [ops, left] of [
  [['', '#2'], ['três']], [['#2', ''], ['três']], [['#2', '#3'], ['um']], [['#3', ''], ['dois']],
]) test(`removing parallels ${ops.map(o => o || '#1').join(' and ')} keeps the one not asked for`, () => {
  const d = delta({}, { ops: ops.map(s => ({ op: 'remove', id: `pagamentos-serving-cliente${s}` })) });
  const plan = planMerge(threeParallels(), d, TODAY);
  assert.equal(plan.blocked, false, JSON.stringify(plan.errors));
  const { raw } = applyPlan(threeParallels(), answer(plan, { 'op:0': 'yes', 'op:1': 'yes' }), TODAY);
  const rels = raw.model.relationships.filter(r => r.from === 'pagamentos' && r.to === 'cliente');
  assert.deepEqual(rels.map(r => r.description), left);
  assert.ok(rels.every(r => r.id === undefined), 'the base gains no ids');
});
```

  Mais dois testes: `removing the same relationship twice is an unknown reference` (duas operações com o mesmo id: `plan.errors[0].code === 'E_UNKNOWN_REF'`,
  em `ops[1]`), e o mesmo quando `ops[0]` remove o elemento `pagamentos` e `ops[1]` remove `pagamentos-serving-cliente#2`.
- [ ] **Step 2: teste de ida e volta.** Em `merge.test.mjs`, `removed parallels survive a store round trip`: aplica o caso `['', '#2']` pelos conectores `json` e
  `markdown` numa pasta temporária (siga a preparação de `tests/apply-flow.test.mjs`) e relê; a única descrição que sobra é `três`.
- [ ] **Step 3: teste da prévia.** Em `preview.test.mjs`, `the question lands on each removed parallel`: remove `''` e `'#2'`; as relações com `kind: 'removed'` em `relChanges` têm
  descrições `['um', 'dois']`, e cada uma tem em `pending` exatamente uma pergunta (`op:0` na `um`, `op:1` na `dois`).
- [ ] **Step 4:** `node --test tests/merge.test.mjs tests/preview.test.mjs`. Esperado: falham os casos em que a remoção anterior renumera (`#1 and #2`, `#2 and #3`), a ida e volta e a prévia.
- [ ] **Step 5: implementar.** `runOps` grava `ctx.relIds = relIds(ctx)` antes da primeira operação. `findRelationship`, a linha `const id = el ? … : relIds(ctx).get(rel)` e
  `removalCascade` leem `ctx.relIds`. `findRelationship` só devolve relação que ainda está em `ctx.raw.model.relationships`.
- [ ] **Step 6:** repetir o Step 4. Esperado: tudo passa.
- [ ] **Step 7: commit** `fix(merge): remover paralelas sem id apaga as relações pedidas`

### Task 2: trocar uma relação por duas num delta só

**Files:** Modify `scripts/lib/merge.mjs`, `scripts/lib/preview.mjs`, `scripts/lib/api.mjs` · Test `tests/merge.test.mjs`, `tests/preview.test.mjs`

**Interfaces:**
- Consumes: ids fixos da Tarefa 1.
- Produces: `diffModels(baseRaw, raw, { deltaViews, removedRels })`, com `removedRels: Set<string>` de ids de relações da base (padrão vazio), e
  `removedRelIds(plan): Set<string>` exportada de `preview.mjs`: junta `cascade.relationships` dos itens `class: 'op'`, `op: 'remove'`, com `resolution !== 'no'`.

- [ ] **Step 1: testes que falham.** Base `shop()` mais uma `serving` `pagamentos → cliente` com descrição `usa`; delta com duas do mesmo tipo e pontas, `lê` e `grava`, e a
  operação que remove `pagamentos-serving-cliente`.

```js
assert.deepEqual(plan.items.filter(i => 'resolution' in i).map(i => i.key), ['op:0'], 'only the removal is asked');
// removal answered yes → descrições ['lê', 'grava']; answered no → ['usa', 'lê', 'grava']
// prévia do delta: kinds de relChanges → { usa: 'removed', lê: 'added', grava: 'added' }
// prévia do plano final (api.preview com memStore): os mesmos três
```

  Repita a primeira asserção com a relação da base sem descrição. Mais um: `an explicit id in the delta still matches a relationship being removed` (delta com `id` igual ao
  gravado: item `rel:0` com `target` esse id, como hoje).
- [ ] **Step 2:** `node --test tests/merge.test.mjs tests/preview.test.mjs`. Esperado: falham com os conflitos `rel:0:description` e `rel:1:description`.
- [ ] **Step 3: implementar.** Em `mergeRelationships`, junte num `Set` as relações da base cujo id aparece num `remove` de `ctx.delta.ops` e tire-as do grupo passado a
  `sameRelationship`; o casamento por `r.id` explícito fica. `diffRelationships(baseRaw, raw, removedRels)` manda direto para `removed` as relações da base cujo id
  está no conjunto. `previewModel` e o ramo de plano final de `api.preview` passam `removedRelIds(plan)`.
- [ ] **Step 4:** repetir o Step 2, mais `node --test tests/api.test.mjs tests/plan-report.test.mjs`. Esperado: passam.
- [ ] **Step 5: commit** `fix(merge): trocar uma relação por duas paralelas numa rodada só`

### Task 3: elevar relações escondidas pela granularidade

**Files:** Modify `scripts/lib/query-archimate.mjs` · Test `tests/query.test.mjs`, snapshots de `tests/query-md.test.mjs`

**Interfaces:** Produces: arestas elevadas com a forma das derivadas de hoje: `{ id: "derived:<from>-<type>-<to>", from, to, type, derived: true, label: '', technology: '', via: string[], viaIds: string[], chain: string[], relIds: [] }`,
mais `accessType` quando a origem é `access`.

- [ ] **Step 1: testes que falham.** Monte `lifted()` no teste, um modelo 2.0: sistemas `sis`, `ext`, `outro`; containers `sis.api` e `sis.fila` em `sis`; `svc`
  (`application-service`), `proc` (`business-process`). Relações: `sis.api realization svc`, `svc serving proc`, `ext serving sis.api`, `outro serving sis.fila`,
  `sis.api serving sis.fila`. `v(extra)` resolve `{ notation: 'archimate', viewpoint: 'layered', granularity: 'system', ...extra }`; `pairs(v)` devolve `"from type to"` das arestas, ordenado.

| Teste | Esperado |
|---|---|
| sem âncora | `ext serving sis`, `outro serving sis`, `sis realization svc`, `svc serving proc` |
| âncora `proc` | `ext serving sis`, `sis realization svc`, `svc serving proc`; `outro` não é nó; sem `ext serving svc` |
| âncora `proc`: nós, `distance`, `role` | iguais aos de hoje: `proc 0`, `svc 1`, `sis 3`, `ext 3` |
| `derive: false` | só `svc serving proc`, com e sem âncora |
| `exclude: ['sis.api']` | nenhuma aresta de `sis` para `svc` |
| `via` | `sis realization svc` tem `viaIds: ['sis.api']`; toda elevada tem `derived: true` |
| relação real `ext serving sis` acrescentada | uma aresta só no par, com `derived: false` |
| `sis.fila serving svc` acrescentada | uma aresta só no par, `realization` (a mais forte) |
| duas opostas (`ext serving sis.api`, `sis.fila serving ext`) | uma aresta só no par, a primeira do modelo |
| qualquer caso | nenhuma aresta com `from === to` |
| `granularity: 'component'` e visões C4 | iguais ao resultado de antes |

  E, em `container`, com um componente `sis.api.c` que realiza `svc`: `sis.api realization svc`, derivada via `sis.api.c`.
- [ ] **Step 2:** `node --test tests/query.test.mjs`. Esperado: falham os casos de elevação; os de "igual a hoje" passam.
- [ ] **Step 3: implementar**, entre as arestas implícitas e as derivadas, só com `derive` ligado e granularidade diferente de `component`:

```
visível(id): sobe por parent enquanto o elemento não está em kept;
             devolve null se algum elemento do caminho não é (allowed && tooFine);
             com âncora, devolve null se id não está em info.
elevar: para cada relação com alguma ponta fora de kept, (from, to) = visível das pontas;
        ignora null, from === to e pares em linked; por par (sem direção) guarda a de maior
        RELATIONSHIP_TYPES[type].strength, no empate a primeira; empurra e marca linked nos dois sentidos.
derivar: no laço atual, ao chegar a um cur escondido, se visível(cur) existe e é diferente de id,
         inclui cur em via e para em visível(cur); senão continua. Descarta from === to.
```

- [ ] **Step 4:** `node --test tests/query.test.mjs tests/layout.test.mjs tests/view-summary.test.mjs`. Esperado: passam. Rode `node --test tests/query-md.test.mjs`, leia cada diferença: só pode
  haver relação derivada nova, trocada ou removida, nunca elemento, distância ou linha de matriz. Regrave com `UPDATE_SNAPSHOTS=1` e rode de novo.
- [ ] **Step 5: desempenho.** Meça com `npm run bench -- --faixa media --conector json --nivel 1 --repeticoes 3 --out <arquivo>`, no commit da Tarefa 2 (numa worktree à parte) e neste, um depois do outro. Esperado: nenhum orçamento passa a estourar. Anote os dois números para o PR.
- [ ] **Step 6: commit** `fix(visões): relações escondidas pela granularidade sobem para o elemento visível`

### Task 4: planejado tracejado, inferido com marca

**Files:** Modify `scripts/lib/render.mjs`, `scripts/lib/layout.mjs` · Test `tests/render.test.mjs`

**Interfaces:** Produces: marca `<g class="mark m-inferred">` com `⚠︎`, desenhada em `decorations`. Na caixa com filhos ela entra na fila de marcas do topo, que conta 26 px em `amNode` (`shift`) e em `amNodeBox` (`marks`).

- [ ] **Step 1: testes que falham.** Um modelo com `a` (confirmado), `b` (`inferred`), `c` (`status: 'planned'`), `d` (os dois) e um delta que cria `e` (os dois). Em ArchiMate e em C4 `landscape`:
  - `b`, `d` e `e` têm `m-inferred`; `a` e `c` não;
  - o CSS não tem `.node.inferred .shape{stroke-dasharray`; tem `.node.st-planned .shape{stroke-dasharray:14 5` e uma regra de tracejado para `.node.sketchy.st-planned .sk-line`;
  - a legenda tem `planejado` e `inferido` nessa visão, e nenhum dos dois numa visão só com `a`;
  - numa caixa ArchiMate com filhos (`nesting: 'nested'`), inferida, com mudança e pendência, o `x` do título é maior que o das três marcas.
- [ ] **Step 2:** `node --test tests/render.test.mjs`. Esperado: falham.
- [ ] **Step 3: implementar.** Centro da marca em `(x + w − 15, y + h − 15)`, raio 11, nas caixas sem filhos. Textos da legenda, exatos: `<b>planejado</b> — ainda não existe` e
  `<b>inferido</b> — deduzido, falta confirmar`.
- [ ] **Step 4:** `node --test tests/render.test.mjs tests/layout.test.mjs tests/render-csp.test.mjs`. Esperado: passam (se `render-page.html` mudar, leia o diff e regrave).
- [ ] **Step 5: olhar.** Renderize a visão do teste nos dois temas com o Chromium instalado e confira contraste e sobreposição com ícone, distância e `?`.
- [ ] **Step 6: commit** `fix(diagramas): inferido vira marca e o tracejado fica só para o ciclo de vida`

### Task 5: pendência da visão no diagrama

**Files:** Modify `scripts/lib/preview.mjs`, `scripts/lib/render.mjs` · Test `tests/preview.test.mjs`, `tests/render.test.mjs`, `apps/gui/e2e/plan.test.mjs`

**Interfaces:** Produces: `view.pending` (as entradas de `p.pending.get('view:' + view.key)`, ausente se não há) e `viewData(v).pending: Entry[]` (`[]` por padrão). Elemento `.view-pending` na `section` da visão.

- [ ] **Step 1: testes que falham.**
  - `preview.test.mjs`: um delta que muda uma visão salva da `shop` deixa `annotateView(...).pending` com 1 pergunta nela e `undefined` nas outras.
  - `render.test.mjs`: com 1 pendência, a `section` tem `.view-pending` com `1 decisão pendente nesta visão`; com 2, `2 decisões pendentes nesta visão`; sem, não há o elemento. O texto
    de cada pergunta está no HTML; `<script>alert(1)</script>` numa pergunta sai escapado. Vale com `embed: true` e `false`.
- [ ] **Step 2:** `node --test tests/preview.test.mjs tests/render.test.mjs`. Esperado: falham.
- [ ] **Step 3: implementar.** Etiqueta em HTML (não SVG), `position: absolute` no canto superior esquerdo da `section`: um `<details class="view-pending">` com o `?` e a contagem no `<summary>`, e
  a lista de perguntas dentro. Abre por clique e teclado, e por `:hover` em CSS. A legenda mostra `decisão pendente no plano` também quando só a visão tem pendência. Não pode cobrir `.summary-note`: com mapa, fica abaixo dela.
- [ ] **Step 4:** repetir o Step 2 e `node --test tests/render-csp.test.mjs`. Esperado: passam.
- [ ] **Step 5: e2e.** Em `plan.test.mjs`, a prévia de um rascunho que muda uma visão salva mostra `.view-pending` dentro do iframe, e `Tab` + `Enter` na etiqueta revela a pergunta. Rode `npm --prefix apps/gui run test:e2e`. Esperado: passa.
- [ ] **Step 6: commit** `feat(prévia): a visão mostra as decisões pendentes sobre ela`

### Task 6: derivados, documentação e verificação final

**Files:** Modify `references/views.md`, `references/c4.md`, `references/merge.md`, `docs/GUIA.md`, `portable/archlens-ask/RULES.md`, `EXAMPLES.md`, `eval/perguntas.json` (se mudar), `docs/superpowers/roadmap.md`, `roadmap-produto/README.md`, `roadmap-produto/P10-visoes-que-faltam.md`, `CHANGELOG.md`, `examples/`

- [ ] **Step 1: referências.** `views.md` (Derivação e a linha de `granularity`): as seis regras da seção 3 do spec. `c4.md:39` e `GUIA.md:422`: inferido tem a marca `⚠︎`, não borda tracejada.
  `merge.md`: remover e criar paralelas no mesmo delta.
- [ ] **Step 2: archlens-ask.** `RULES.md` §4: a regra de elevação e a parada no ancestral visível, sem "só com âncora". `EXAMPLES.md`: rode `bin/archlens query examples/loja-online/architecture --spec '<spec do exemplo>'`
  e copie o resultado para o passo 6, a resposta e o Mermaid de `bp-checkout`; confira os outros exemplos do mesmo jeito. Rode `npm run ask` e revise cada pergunta cujo gabarito mudou.
- [ ] **Step 3: exemplos e prompt.** `npm run examples` e `npm --prefix apps/gui run prompt`. Confira que as checagens visuais que passavam continuam passando; se uma falhar por densidade, relate no PR em vez de mudar o exemplo.
- [ ] **Step 4: roadmap e changelog.** Defeitos do P10 como feitos, versão 0.x como a seguir; pendências resolvidas marcadas em `roadmap.md`, com a nota de que tópicos com `flow` já aparecem em `impact`. Em
  `CHANGELOG.md`, `### Corrigido`, com a remoção errada em primeiro lugar e o conselho de conferir bases em que se removeram paralelas sem `id`.
- [ ] **Step 5: verificação**, em paralelo onde não há dependência: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run typecheck`; depois `npm --prefix apps/gui run test:e2e`. Esperado: tudo passa, `INSTRUCTIONS.md` abaixo de 8000 caracteres, `git status` limpo depois do commit.
- [ ] **Step 6: commit** `docs: granularidade, marcas e remoção de relações nos guias e no archlens-ask`

O PR só é aberto quando o dono pedir. A descrição diz o impacto no archlens-ask e na GUI e traz os números da Tarefa 3.
