# Medição de performance e escala (P05, ciclo 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um comando `npm run bench` que gera bases sintéticas de três tamanhos nos conectores json e markdown, mede os gestos da GUI e da CLI contra os orçamentos, e um job de CI que falha quando um PR deixa um gesto mais de 25% mais lento.

**Architecture:** Tudo novo mora em `bench/` (fora de `scripts/`, que é o produto empacotado), em módulos `.mjs` pequenos: gerador puro, gravação da base, medição no servidor em processo, CLI, concorrência, navegador, comparação e o executor. O executor recebe a raiz do repositório a medir e importa o servidor, o store e a CLI de lá, para o CI medir o commit-base com o benchmark do PR. Nenhum arquivo do produto muda.

**Tech Stack:** Node ≥ 20, ESM `.mjs`, `node:test`, `playwright-core` (já é dependência opcional), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-10-medicao-de-performance-design.md`

## Global Constraints

- Este ciclo mede e vigia; **não otimiza nada** e não muda arquivo do produto: `scripts/`, `apps/gui/server/`, `apps/gui/web/`, `references/`, `skills/`, `schemas/`, `portable/` ficam intocados.
- Faixas: `pequena` 50 sistemas, `media` 200, `grande` 1 000. Unidades de negócio: 3, 5 e 10.
- Conectores: `json` e `markdown`, a mesma base gerada com a mesma semente nos dois. Sem git na base; gbrain fora.
- Orçamentos: abrir base e catálogo 1 s; buscar 0,3 s; visão focada (comum e central), visão de unidade, intersecção 2 s; paisagem inteira 2 s só em `pequena` e `media`; editar e aplicar 2 s. Em `grande`, paisagem inteira e matriz de impacto sem limite, mas sob elas cada pedido concorrente responde dentro do orçamento do seu gesto, contado do envio.
- CI: regressão relativa, falha acima de **25%** na mediana; gestos com mediana abaixo de **50 ms** nas duas medições não contam; só PR com destino `develop-v2`; faixas `pequena` e `media`, nível 1, os dois conectores.
- Nenhuma dependência nova. Nenhuma base sintética versionada. Resultados locais fora do git.
- Testes rápidos de `bench/` entram em `tests/` (rodam no `npm test`, cada arquivo em poucos segundos, só com a faixa `pequena`). Nada de medir de verdade dentro do `npm test`.
- Textos de saída, nomes de módulo e comentários em português, como o resto do repositório; mensagens de commit no padrão `tipo(escopo): descrição (P05)`.
- archlens-ask: sem impacto. Rodar `npm run check-ask`, `npm run ci` e `npm run gui:test` antes de concluir.

## Review Focus

1. **Recorte ignorado:** uma visão com `groups.only` que volta igual à sem recorte mediria um filtro que não existe. O benchmark tem de recusar (Task 3).
2. **Cache disfarçado de frio:** a segunda chamada de `POST /view` com o mesmo spec vem do cache (`cached: true`); uma mediana "fria" feita assim é falsa (Task 3).
3. **json e markdown divergentes:** se as duas gravações não tiverem o mesmo modelo, a comparação entre conectores não vale (Task 2).
4. **Commit-base sem algo que o benchmark usa:** no CI, uma rota ou visão que não existe no commit-base tem de virar gesto "ausente" no resultado, não queda do job (Tasks 6 e 7).
5. **Gesto que falha ou estoura o limite de 10 min:** vira violação registrada e o benchmark segue (Tasks 4 e 6).

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `bench/gerar.mjs` | gerador puro e determinístico do modelo sintético |
| `bench/base.mjs` | grava o modelo como base `json` ou `markdown` |
| `bench/medir.mjs` | repetições, mediana, p95, limite de tempo |
| `bench/servidor.mjs` | gestos contra o servidor da GUI em processo |
| `bench/cli.mjs` | gestos da CLI |
| `bench/concorrencia.mjs` | pedidos concorrentes sob a visão ampla da faixa `grande` |
| `bench/navegador.mjs` | gestos ponta a ponta no Chromium |
| `bench/comparar.mjs` | compara dois resultados (regressão relativa) |
| `bench/run.mjs` | executor: opções, ordem, arquivo de resultado, tabela |
| `tests/bench-*.test.mjs` | testes rápidos do que é lógica |
| `.github/workflows/ci.yml` | job novo `desempenho` |
| `docs/desempenho/medicao-1.md` | primeiro relatório |

### Task 1: Gerador do modelo sintético

**Files:**
- Create: `bench/gerar.mjs`
- Test: `tests/bench-gerar.test.mjs`

**Interfaces:**
- Produces:
  - `FAIXAS: { pequena: { sistemas: 50, unidades: 3 }, media: { sistemas: 200, unidades: 5 }, grande: { sistemas: 1000, unidades: 10 } }`
  - `SEMENTE = 20261210`
  - `gerarModelo(faixa: 'pequena'|'media'|'grande', semente = SEMENTE) -> { elementos, relacoes, visoes, alvos, delta }`, onde `elementos`/`relacoes`/`visoes` estão no formato que `store.apply` aceita (`upsertElement`, `upsertRelationship`, `putView`) e
  - `alvos: { sistemaComum: string, sistemaCentral: string, unidades: [string, string], termoBusca: string, noEdicao: string }`
  - `delta`: um delta `archlens-delta` `1.0` com `source: { kind: 'prompt', ref: 'bench' }` que renomeia `alvos.noEdicao` e acrescenta uma relação `serving` entre dois sistemas da mesma unidade.

Forma (do spec): cada unidade é um `grouping` (`id` `bu-<n>`); uma unidade extra `plataforma` guarda **3 sistemas centrais** (`erp`, `identidade`, `barramento`). Cada sistema é `application-component` com `c4: { kind: 'softwareSystem' }` e `group` da sua unidade, com 3 containers e 2 componentes por baixo (`parent`, herdam o grupo), e em volta, com `group` explícito: 1 serviço de aplicação, 1 serviço de negócio, 1 processo, 1 objeto de negócio, 1 objeto de dados, 1 ator (`business-actor` com `c4: { kind: 'person' }`), 1 `node` e 1 `system-software`. Relações só com as triplas abaixo, que já existem válidas em `examples/loja-online`; a maioria dentro da unidade, cerca de 15% das relações sistema→sistema cruzando unidades; cada sistema central serve (`serving`) cerca de metade dos sistemas de todas as unidades. RNG com semente (um mulberry32 local basta); nada de `Math.random`.

Triplas permitidas (`tipo[:c4.kind] -relação-> tipo[:c4.kind]`): `softwareSystem -serving-> softwareSystem`, `container -serving-> container`, `container -serving-> component`, `component -serving-> container`, `softwareSystem -serving-> person`, `container -serving-> person`, `container -realization-> application-service`, `component -realization-> application-service`, `application-service -serving-> business-process`, `business-process -realization-> business-service`, `business-process -access-> business-object`, `person -assignment-> business-process`, `component -access-> data-object`, `data-object -realization-> business-object`, `system-software -serving-> container`, `node -serving-> softwareSystem`. Todas aparecem em `examples/loja-online/architecture/model.json`.

Visões (`visoes`, chaves fixas): `paisagem` (C4 `landscape`), por unidade `unidade-<g>` (C4 `landscape`, `groups.only: [g]`) e `aplicacao-<g>` (ArchiMate `application`, `groups.only: [g]`), `interseccao` (C4 `landscape`, `groups.only: alvos.unidades`, `crossOnly: true`), `contexto-comum` e `contexto-central` (C4 `context`, `scope` no alvo), `contexto-extra` (C4 `context` num terceiro sistema).

- [ ] **Step 1: Write the failing tests**

```js
test('mesma faixa e semente geram o mesmo modelo', () => {
  assert.deepEqual(JSON.stringify(gerarModelo('pequena')), JSON.stringify(gerarModelo('pequena')));
  assert.notDeepEqual(JSON.stringify(gerarModelo('pequena', 1)), JSON.stringify(gerarModelo('pequena', 2)));
});
test('tamanho da faixa dentro de 25% do perfil do spec', () => {
  const m = gerarModelo('pequena');
  const sistemas = m.elementos.filter((e) => e.c4?.kind === 'softwareSystem');
  assert.equal(sistemas.length, 50 + 3); // mais os três centrais
  assert.ok(m.elementos.length > 700 * 0.75 && m.elementos.length < 700 * 1.25);
  const razao = m.relacoes.length / m.elementos.length;
  assert.ok(razao > 1.1 && razao < 1.6, `relações por elemento: ${razao}`);
});
test('unidades, centrais e relações seguem a forma do spec', () => {
  const m = gerarModelo('pequena');
  // 3 unidades + plataforma; todo sistema tem grupo; só triplas permitidas
  // 10% a 25% das relações sistema→sistema cruzam unidades
  // cada central serve sistemas de todas as unidades
  // alvos apontam para elementos que existem; sistemaCentral é um dos três centrais
  // as chaves de visoes são as do plano, com unidade-<g> e aplicacao-<g> para cada unidade
});
test('grande tem 1 000 sistemas e 10 unidades', () => { /* só contagens; não grava nada */ });
```

O terceiro teste lista as asserções nos comentários; escreva cada uma como `assert`.

- [ ] **Step 2: Run to verify it fails** — `node --test tests/bench-gerar.test.mjs` → FAIL (módulo inexistente).
- [ ] **Step 3: Implement `bench/gerar.mjs`** com as interfaces acima.
- [ ] **Step 4: Run to verify it passes** — mesmo comando → PASS, em menos de 2 s.
- [ ] **Step 5: Commit** — `git add bench/gerar.mjs tests/bench-gerar.test.mjs && git commit -m "feat(bench): gerador determinístico de base sintética (P05)"`

### Task 2: Gravação da base nos dois conectores

**Files:**
- Create: `bench/base.mjs`
- Test: `tests/bench-base.test.mjs`

**Interfaces:**
- Consumes: `gerarModelo` (Task 1).
- Produces: `gravarBase(dir: string, modelo, { conector: 'json'|'markdown', raiz?: string }) -> Promise<string>` que devolve o caminho da pasta `architecture` criada. Cria com `archlens init <dir> --store <conector> --name "Bench <faixa>"` (CLI de `raiz`, padrão a raiz deste repositório) e grava com um único `store.apply([...upsertElement, ...upsertRelationship, ...putView], { baseVersion: store.version() })`, como `apps/gui/e2e/doc-perf.test.mjs`. Grava também `delta.json` ao lado da pasta `architecture` (para a CLI na Task 4).

- [ ] **Step 1: Write the failing tests**

```js
test('json e markdown guardam o mesmo modelo e passam no validate', async () => {
  const m = gerarModelo('pequena');
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-base-'));
  const pj = await gravarBase(join(tmp, 'j'), m, { conector: 'json' });
  const pm = await gravarBase(join(tmp, 'm'), m, { conector: 'markdown' });
  for (const p of [pj, pm]) execFileSync(process.execPath, [CLI, 'validate', p]); // lança se inválida
  const ler = (p) => { const { raw } = openStore(resolveBase(p)).read(); return normalizar(raw); };
  assert.deepEqual(ler(pm), ler(pj));
});
```

`normalizar` ordena elementos, relações e visões por chave estável (id, ou from+type+to) e descarta campos que o conector acrescenta sozinho; defina-o no teste.

- [ ] **Step 2: Run to verify it fails** — `node --test tests/bench-base.test.mjs` → FAIL.
- [ ] **Step 3: Implement `bench/base.mjs`.**
- [ ] **Step 4: Run to verify it passes** — PASS. Se o `validate` reclamar de alguma tripla, a correção é na lista de triplas da Task 1, não no validate.
- [ ] **Step 5: Commit** — `feat(bench): grava a base sintética em json e markdown (P05)`

### Task 3: Medição e gestos no servidor (nível 1)

**Files:**
- Create: `bench/medir.mjs`, `bench/servidor.mjs`
- Test: `tests/bench-servidor.test.mjs`

**Interfaces:**
- Consumes: `gravarBase` (Task 2), `alvos` e chaves de `visoes` (Task 1).
- Produces:
  - `medir(rodar: (i: number) => Promise<void>, { repeticoes = 5, aquecimento = 1, limiteMs = 600000 }) -> Promise<{ mediana, p95, n, amostras: number[] } | { erro: string }>` — tempos em ms com `performance.now()`; estouro de `limiteMs` ou exceção viram `{ erro }`, sem lançar.
  - `ORCAMENTOS: { abrir: 1000, buscar: 300, 'visao-comum': 2000, 'visao-central': 2000, unidade: 2000, 'aplicacao-unidade': 2000, interseccao: 2000, paisagem: 2000, 'editar-aplicar': 2000 }`
  - `iniciarServidor(caminhoBase: string, raiz: string) -> Promise<{ url, close }>` — importa `startServer` de `<raiz>/apps/gui/server/index.mjs` e `scripted` de `<raiz>/apps/gui/server/ask/scripted.mjs`; config `{ port: 0, host: '127.0.0.1', bases: [{ id: 'bench', path }], llm: { provider: 'anthropic' }, plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 } }`, `provider: scripted([])`.
  - `gestosServidor({ caminhoBase, raiz, faixa, alvos, repeticoes }) -> Promise<Array<{ gesto, frio, quente?, orcamento }>>`

Gestos (nomes exatos, que viram chave no resultado):
- `abrir`: cada repetição chama `iniciarServidor` e `GET /api/bases/bench/catalog`; o tempo vai do início do `iniciarServidor` à resposta; fecha o servidor fora do tempo.
- `buscar`: `GET /api/bases/bench/find?q=<alvos.termoBusca>`; a resposta tem de trazer mais de um elemento.
- `visao-comum`, `visao-central`, `unidade`, `aplicacao-unidade`, `interseccao`, `paisagem`: `POST /api/bases/bench/view` com o spec da visão salva correspondente. **Frio:** cada repetição põe `title: "bench-<i>"` no spec, e a resposta tem de ter `cached === false`; **quente:** o mesmo spec repetido, `cached === true`. `paisagem` só tem orçamento em `pequena` e `media`; em `grande` é medida com `orcamento: null`.
- `matriz-central`: ArchiMate `{ notation: 'archimate', viewpoint: 'impact', anchor: alvos.sistemaCentral }`, `orcamento: null` em todas as faixas.
- `editar-aplicar`, **sempre por último**: `POST /plan/edit` com `{ draft: newDraft({ id: 'bench', version: '' }), edit: { op: 'properties', id: alvos.noEdicao, properties: { bench: String(i) } } }` (`newDraft` de `<raiz>/apps/gui/server/plan/draft.mjs`), depois `POST /plan/apply` com `{ draft, confirm: opsHash, stream: true }` lido até o evento `result`. Guarda também o tempo de cada `step` (`check`, `write`, `views`) a partir dos eventos.

Conferência de cada visão (Review Focus 1): resposta sem nós é erro; `unidade`, `aplicacao-unidade` e `interseccao` têm de ter menos nós que `paisagem` (ou, para `aplicacao-unidade`, que a mesma visão ArchiMate sem `groups`). Um gesto que falha na conferência vira `{ erro }`.

- [ ] **Step 1: Write the failing tests** (faixa `pequena`, conector `json`, `repeticoes: 1`, `aquecimento: 0`):

```js
test('medir devolve mediana e p95, e transforma exceção e estouro em erro', async () => {
  const r = await medir(async () => {}, { repeticoes: 3, aquecimento: 0 });
  assert.equal(r.n, 3); assert.ok(r.mediana >= 0 && r.p95 >= r.mediana);
  assert.match((await medir(async () => { throw new Error('x'); }, { repeticoes: 1, aquecimento: 0 })).erro, /x/);
  assert.ok((await medir(() => new Promise((r) => setTimeout(r, 50)), { repeticoes: 1, aquecimento: 0, limiteMs: 10 })).erro);
});
test('gestos do servidor: todos presentes, frio sem cache, recorte menor que a paisagem', async () => {
  const gestos = await gestosServidor({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1 });
  assert.deepEqual(gestos.map((g) => g.gesto), ['abrir', 'buscar', 'visao-comum', 'visao-central', 'unidade', 'aplicacao-unidade', 'interseccao', 'paisagem', 'matriz-central', 'editar-aplicar']);
  for (const g of gestos) assert.ok(!g.frio.erro, `${g.gesto}: ${g.frio.erro}`);
  assert.ok(gestos.find((g) => g.gesto === 'editar-aplicar').passos.write >= 0);
});
test('conferência recusa recorte ignorado', async () => { /* chame a função de conferência exportada com uma visão recortada do mesmo tamanho da paisagem e espere erro */ });
```

Exporte a conferência como `conferirVisao(gesto, resposta, referencia) -> string | null` (mensagem de erro ou `null`) para o terceiro teste.

- [ ] **Step 2: Run to verify it fails** — `node --test tests/bench-servidor.test.mjs` → FAIL.
- [ ] **Step 3: Implement `bench/medir.mjs` e `bench/servidor.mjs`.** Sem Chromium no teste: envolva com `PLAYWRIGHT_BROWSERS_PATH` apontando para uma pasta vazia, como `withoutChromium` em `apps/gui/server/plan-apply.test.mjs`, para o `rebuild` não tirar screenshots no `npm test`.
- [ ] **Step 4: Run to verify it passes** — PASS em poucos segundos.
- [ ] **Step 5: Commit** — `feat(bench): gestos da GUI medidos no servidor em processo (P05)`

### Task 4: CLI e concorrência

**Files:**
- Create: `bench/cli.mjs`, `bench/concorrencia.mjs`
- Test: `tests/bench-cli.test.mjs`

**Interfaces:**
- Consumes: `medir`, `iniciarServidor`, `ORCAMENTOS` (Task 3); `delta.json` (Task 2).
- Produces:
  - `gestosCli({ caminhoBase, raiz, repeticoes }) -> Promise<Array<{ gesto, frio, orcamento: null }>>` com os gestos `cli-validate`, `cli-resolve` (`--view paisagem`), `cli-render` (`--view paisagem --out <tmp>`), `cli-build` (`--out-dir <tmp>`), `cli-plan` (`<delta.json> --out <tmp>/plano.json`), `cli-apply` (o plano da etapa anterior, numa cópia da base feita fora do tempo). Cada um via `execFile` de `<raiz>/scripts/archlens.mjs`, limite 10 min; código de saída diferente de 0 vira `{ erro }`.
  - `medirConcorrencia({ caminhoBase, raiz, alvos }) -> Promise<{ ampla: { ms } | { erro }, pedidos: Array<{ gesto, ms, orcamento, passou }> }>` — dispara `POST /view` da `paisagem` (com `title` novo, frio) e, sem esperar, uma sequência de `catalogo` (só o `GET /catalog`, orçamento de `abrir`), `buscar` e `unidade` (frio), repetida até a ampla terminar; cada `ms` contado do envio do pedido.

- [ ] **Step 1: Write the failing tests** (faixa `pequena`, `repeticoes: 1`):

```js
test('gestos da CLI: todos presentes e sem erro na faixa pequena', async () => {
  const g = await gestosCli({ caminhoBase, raiz: ROOT, repeticoes: 1 });
  assert.deepEqual(g.map((x) => x.gesto), ['cli-validate', 'cli-resolve', 'cli-render', 'cli-build', 'cli-plan', 'cli-apply']);
  for (const x of g) assert.ok(!x.frio.erro, `${x.gesto}: ${x.frio.erro}`);
});
test('comando que falha vira erro, não exceção', async () => { /* gestosCli com raiz apontando para uma pasta sem CLI: todos com erro */ });
test('concorrência devolve pedidos com orçamento e passou', async () => {
  const r = await medirConcorrencia({ caminhoBase, raiz: ROOT, alvos });
  assert.ok(r.pedidos.length >= 3);
  for (const p of r.pedidos) assert.equal(p.passou, p.ms <= p.orcamento);
});
```

- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify it passes.**
- [ ] **Step 5: Commit** — `feat(bench): gestos da CLI e pedidos concorrentes (P05)`

### Task 5: Nível 2, ponta a ponta no Chromium

**Files:**
- Create: `bench/navegador.mjs`
- Test: `apps/gui/e2e/bench.test.mjs` (roda com o e2e, que já faz o build e instala o Chromium no CI)

**Interfaces:**
- Consumes: `iniciarServidor`, `medir`, `ORCAMENTOS` (Task 3).
- Produces: `gestosNavegador({ caminhoBase, raiz, alvos, repeticoes = 3 }) -> Promise<{ pulado: string } | Array<{ gesto, frio, orcamento }>>`. Sem `playwright-core` ou sem Chromium, devolve `{ pulado: <motivo> }` sem lançar. O servidor precisa do front construído (`staticDir: <raiz>/apps/gui/dist`); sem `dist`, também `{ pulado }`.

Gestos: `abrir` (página nova, do `goto` até o primeiro `[data-node]` no iframe `iframe[title="Diagrama"]`, como `apps/gui/e2e/doc-perf.test.mjs`) e, para `visao-comum`, `visao-central`, `unidade`, `interseccao` e (fora de `grande`) `paisagem`: clicar no Explorador a visão salva pelo título e esperar, no iframe, o `[data-node="<id>"]` de um elemento que só aparece nela (o sistema-alvo nas de contexto, um sistema da unidade nas de unidade). **Frio:** um servidor novo por repetição. `buscar` e `editar-aplicar` ficam só no nível 1 e o relatório os marca "só servidor".

- [ ] **Step 1: Write the failing test** (faixa `pequena`, `repeticoes: 1`): sem Chromium, `t.skip` com o motivo; com Chromium, todos os gestos acima presentes e sem `erro`.
- [ ] **Step 2: Run to verify it fails** — `npm --prefix apps/gui run test:e2e` → FAIL no teste novo.
- [ ] **Step 3: Implement `bench/navegador.mjs`.**
- [ ] **Step 4: Run to verify it passes** — o e2e inteiro passa.
- [ ] **Step 5: Commit** — `feat(bench): gestos ponta a ponta no Chromium (P05)`

### Task 6: Executor, arquivo de resultado e `npm run bench`

**Files:**
- Create: `bench/run.mjs`
- Modify: `package.json` (script `bench`), `.gitignore` (`bench/resultados/`), `CONTRIBUTING.md` (seção curta "Medir desempenho"), `CHANGELOG.md` (`[Não lançado]` → `Adicionado`)
- Test: `tests/bench-run.test.mjs`

**Interfaces:**
- Consumes: tudo das Tasks 1–5.
- Produces:
  - CLI: `node bench/run.mjs [--faixa pequena|media|grande]… [--conector json|markdown]… [--nivel 1|2]… [--repeticoes N] [--raiz DIR] [--out arquivo.json] [--guardar-base DIR]`. Sem opções: as três faixas, os dois conectores, os dois níveis; `--out` padrão `bench/resultados/<data>-<commit curto>.json`.
  - `package.json`: `"bench": "node bench/run.mjs"`.
  - Formato do resultado: `{ versao: 1, commit, data, maquina: { cpu, memoriaGb, so }, node, raiz, execucoes: [{ faixa, conector, nivel, gestos: [{ gesto, frio, quente?, passos?, orcamento, passou: boolean|null }], concorrencia?, pulado? }] }`. `passou` é `null` quando o orçamento é `null` ou houve `erro`.
  - `executar(opcoes) -> Promise<resultado>` exportado, para o teste.

Ordem por faixa e conector: gravar a base (fora do tempo) → nível 1 (servidor, com `editar-aplicar` por último) → CLI → concorrência (só `grande`) → nível 2. `editar-aplicar` e `cli-apply` alteram a base: o nível 2 e a CLI usam uma cópia nova da base gerada. Uma `raiz` sem algum módulo ou rota resulta em gestos com `erro` e o executor segue (Review Focus 4). A tabela impressa no fim lista, por faixa e conector, cada gesto com mediana fria, orçamento e `ok`/`ESTOUROU`/`erro`/`só servidor`.

- [ ] **Step 1: Write the failing test:** `executar({ faixas: ['pequena'], conectores: ['json', 'markdown'], niveis: [1], repeticoes: 1, out: <tmp> })` grava um arquivo com `versao: 1`, duas execuções (uma por conector), cada uma com os gestos do servidor e da CLI; e `executar` com `raiz` numa pasta vazia termina com todos os gestos em `erro`, sem lançar.
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement** e acrescente o script, o `.gitignore`, a seção do `CONTRIBUTING.md` (o que o comando faz, as opções principais, onde fica o resultado, que a faixa `grande` leva minutos) e a linha do `CHANGELOG.md`.
- [ ] **Step 4: Run** — o teste passa; `node bench/run.mjs --faixa pequena --nivel 1 --repeticoes 1` imprime a tabela; `npm run check-docs` e `npm run lint` passam.
- [ ] **Step 5: Commit** — `feat(bench): npm run bench grava o resultado e imprime os estouros (P05)`

### Task 7: Comparação e job de regressão no CI

**Files:**
- Create: `bench/comparar.mjs`
- Modify: `.github/workflows/ci.yml` (job novo `desempenho`), `CONTRIBUTING.md` (seção "Verificação automática (CI)": uma linha sobre o job)
- Test: `tests/bench-comparar.test.mjs`

**Interfaces:**
- Consumes: o formato do resultado (Task 6).
- Produces:
  - `compararResultados(base, pr, { limite = 0.25, pisoMs = 50 } = {}) -> { regressoes: Array<{ faixa, conector, gesto, baseMs, prMs, variacao }>, ausentes: Array<{ faixa, conector, gesto, lado: 'base'|'pr' }>, comparados: number }` — compara a mediana **fria** de cada `(faixa, conector, nivel, gesto)` presente nos dois; gesto com `erro` num dos lados entra em `ausentes`; abaixo do piso nos dois lados não entra em `regressoes`.
  - CLI: `node bench/comparar.mjs base.json pr.json` imprime a comparação e sai com código 1 se houver regressão.

Job `desempenho` em `ci.yml`: `if: github.event_name == 'pull_request' && github.base_ref == 'develop-v2'`; Node 22; checkout do PR com `fetch-depth: 0`; `git worktree add ../base ${{ github.event.pull_request.base.sha }}`; `npm ci` e `npm --prefix apps/gui ci` nas duas pastas; `node bench/run.mjs --faixa pequena --faixa media --nivel 1 --raiz ../base --out base.json` e o mesmo com `--raiz .` e `--out pr.json`; `node bench/comparar.mjs base.json pr.json`; os dois JSON sobem como artefato (`actions/upload-artifact`, com a mesma fixação de versão por SHA que o resto do `ci.yml` usa).

- [ ] **Step 1: Write the failing tests:**

```js
const r = (gestos) => ({ versao: 1, execucoes: [{ faixa: 'pequena', conector: 'json', nivel: 1, gestos }] });
const g = (gesto, mediana) => ({ gesto, frio: { mediana, p95: mediana, n: 5, amostras: [] } });
test('piora acima de 25% é regressão', () => {
  assert.equal(compararResultados(r([g('unidade', 400)]), r([g('unidade', 520)])).regressoes.length, 1);
});
test('piora até 25% não é', () => {
  assert.equal(compararResultados(r([g('unidade', 400)]), r([g('unidade', 500)])).regressoes.length, 0);
});
test('abaixo do piso de 50 ms nos dois lados não conta', () => {
  assert.equal(compararResultados(r([g('buscar', 10)]), r([g('buscar', 40)])).regressoes.length, 0);
});
test('gesto ausente ou com erro num lado vai para ausentes', () => {
  const out = compararResultados(r([g('unidade', 400)]), r([{ gesto: 'unidade', frio: { erro: 'x' } }, g('novo', 100)]));
  assert.equal(out.regressoes.length, 0);
  assert.deepEqual(out.ausentes.map((a) => [a.gesto, a.lado]).sort(), [['novo', 'base'], ['unidade', 'pr']]);
});
```

- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement `bench/comparar.mjs`** e o job.
- [ ] **Step 4: Run** — testes passam; `npm run ci` passa. Valide o YAML localmente com `node -e "require('node:fs').readFileSync('.github/workflows/ci.yml','utf8')"` e, se houver `actionlint` instalado, rode-o.
- [ ] **Step 5: Commit** — `ci(bench): job de regressão de desempenho nos PRs para develop-v2 (P05)`

A prova de que o job falha numa regressão (critério de aceite do spec) é um PR de demonstração aberto depois do merge deste ciclo, não mesclado; fica registrada no relatório da Task 8 como pendente até ser feita.

### Task 8: Primeiro relatório e roadmap

**Files:**
- Create: `docs/desempenho/medicao-1.md`, `docs/desempenho/medicao-1.json` (o resultado bruto)
- Modify: `docs/superpowers/roadmap-produto/README.md` (linha de andamento da fase 0)

**Interfaces:**
- Consumes: `npm run bench` (Task 6).

- [ ] **Step 1: Rode** `npm run bench -- --out docs/desempenho/medicao-1.json` na máquina de quem executa, com o front construído (`npm --prefix apps/gui run build`) e o Chromium instalado. Se o Chromium não existir, o relatório diz que o nível 2 foi pulado.
- [ ] **Step 2: Escreva `docs/desempenho/medicao-1.md`:**
  - a máquina e a data;
  - o tamanho real de cada faixa (sistemas, elementos, relações);
  - por faixa, uma tabela com json e markdown lado a lado: gesto, mediana fria, mediana quente, orçamento, situação;
  - os passos de `editar-aplicar`;
  - a concorrência da faixa `grande`;
  - a CLI;
  - a lista do que estourou, em ordem de gravidade, como entrada do ciclo 2;
  - o PR de demonstração do job, como pendente.
- [ ] **Step 3: Atualize a linha de andamento da fase 0** no roadmap: o corte 1 do P19 feito (#45) e a medição do P05 feita, com link para o relatório.
- [ ] **Step 4: Run** `npm run check-docs` → passa.
- [ ] **Step 5: Commit** — `docs(bench): primeiro relatório de desempenho (P05)`
