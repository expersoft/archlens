# Identidade visual, corte 2 (o diagrama): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o diagrama ganha a lente em dois níveis com o âmbar só na seleção, a fonte da GUI embutida e um aviso para quem lê.

**Architecture:** a travessia de `client/trace.ts` continua igual e só passa a marcar com `far` o que não é vizinho; a
aparência fica no CSS. O anel é desenhado no cliente por um módulo novo, com máscara, para seguir qualquer forma e não
vazar por dentro de caixas translúcidas. A fonte entra como um bloco `<style>` próprio, lido uma vez dos `.woff2` do núcleo.

**Tech Stack:** TypeScript direto no Node (>= 22.18), SVG e CSS, esbuild só para `npm run client`, `node --test` com jsdom, Playwright no e2e.

**Spec:** `docs/superpowers/specs/2026-12-28-identidade-visual-corte-2-design.md`

## Global Constraints

- Um PR para a `next`. Nenhuma coordenada de caixa ou linha muda; as cores de camadas, tipos C4 e direções não mudam.
- Âmbar `#E8A33D` nos dois temas, só para foco. Meia força: `.45`, com texto cheio em `var(--ink)`.
- Anel: 5 px por fora da borda; halo: 13 px por fora, opacidade `.28`; âncora e foco da visão: 2,5 px em `var(--ink)`, sem halo.
- Fonte: Atkinson Hyperlegible Next 400 e 700, subconjunto latino, em `data:`. Nenhum recurso externo.
- CSP: só acrescenta `font-src data:` ao diagrama e `font-src 'self' data:` ao host. Nada de `allow-same-origin` nem `on*=`.
- Mudou `scripts/lib/render/client/`: rode `npm run client` antes de testar e inclua `client.gen.ts` no commit.
- Arquivo escrito à mão em `render/` tem até 400 linhas. Sem `@ts-ignore` e afins, sem rebaixar lint.
- Comentários do código em inglês; textos da tela e documentação em português.

## Review Focus

- **Selecionar duas vezes seguidas, ou trocar de visão com seleção:** sobra só um anel, nenhum `far` antigo. (Tarefa 4)
- **Forma que não é retângulo** (pessoa com duas partes, cilindro, caixa aninhada translúcida): o anel fica só por fora. (Tarefas 4 e 5)
- **Id com caractere especial ou visões repetidas na página:** o id da máscara não colide nem quebra o `url(#…)`. (Tarefa 4)
- **SVG e PNG exportados com seleção ativa:** saem com o anel, sem esmaecer e com a fonte. (Tarefas 2 e 4)
- **Animar logo depois de selecionar:** não sobra meia força nem anel âmbar durante a animação. (Tarefa 3)

---

### Task 1: archlens-ask com a âncora neutra

Vem primeiro porque solta o `gen-ask.mjs` do `--focus`, que muda na Tarefa 4.

**Files:**
- Modify: `scripts/gen-ask.mjs:114,120,131`, `portable/archlens-ask/RULES.md:234,286,348`, `portable/archlens-ask/EXAMPLES.md:124`
- Generated: `portable/archlens-ask/REFERENCE.md`
- Test: `tests/ask.test.mjs`

- [ ] **Step 1: testes que falham.** Em `REFERENCE lists every element…`, tire `'#f2b705'` da lista e acrescente:

```js
  assert.match(md, /\| foco \/ âncora \| — \| `#18202c` \|/);
  assert.match(md, /classDef anchor stroke:#18202c,stroke-width:4px/);
  assert.match(md, /UpdateElementStyle\(<id da âncora>, \$borderColor="#18202c"\)/);
```

E um teste novo:

```js
test('os textos escritos à mão só usam cores que a REFERENCE tem', () => {
  const colors = text => new Set((text.match(/#[0-9a-f]{6}\b/gi) ?? []).map(c => c.toLowerCase()));
  const known = colors(buildReference());
  for (const f of ['INSTRUCTIONS', 'RULES', 'EXAMPLES']) {
    const used = colors(readFileSync(new URL(`../portable/archlens-ask/${f}.md`, import.meta.url), 'utf8'));
    assert.deepEqual([...used].filter(c => !known.has(c)), [], f);
  }
});
```

- [ ] **Step 2:** `node --test tests/ask.test.mjs`. Expected: falha o teste da REFERENCE.
- [ ] **Step 3:** no `gen-ask.mjs`, troque `colors.focus` por `colors.ink` nas três linhas e rode `npm run ask`.
- [ ] **Step 4:** `node --test tests/ask.test.mjs`. Expected: falha só o teste novo, com `#f2b705` em `RULES` (e em `EXAMPLES` depois).
- [ ] **Step 5:** troque `#f2b705` por `#18202c` em `RULES.md` e `EXAMPLES.md`. O `eval/ensaio-2026-10-25.md` é registro de uma sessão e fica.
- [ ] **Step 6:** `node --test tests/ask.test.mjs && npm run check-ask`. Expected: tudo passa.
- [ ] **Step 7:** commit `archlens-ask: âncora na cor neutra`.

---

### Task 2: a fonte dentro da página

**Files:**
- Create: `scripts/lib/render/fonts/atkinson-hyperlegible-next-latin-400-normal.woff2`, `…-700-normal.woff2` (cópias de `apps/gui/node_modules/@fontsource/atkinson-hyperlegible-next/files/`), `scripts/lib/render/fonts/OFL.txt`, `scripts/lib/render/font.ts`
- Modify: `scripts/lib/render/page.ts`, `scripts/lib/render/styles.ts` (regra `html,body`), `scripts/lib/render/client/export.ts`, `scripts/lib/deliver.ts`, `apps/gui/server/headers.ts`, `docs/modelo-de-ameacas.md`, `package.json` (script `vendor-font`)
- Test: `tests/render-font.test.mjs` (novo), `tests/render-csp.test.mjs`, `tests/render.test.mjs`, `apps/gui/server/app.test.mjs`, `apps/gui/e2e/standalone.test.mjs`, `apps/gui/e2e/home.test.mjs`

**Interfaces:**
- Produces: `export const FONT_CSS: string` em `font.ts` (dois `@font-face`, pesos `400` e `700`).

- [ ] **Step 1: testes que falham.** `tests/render-font.test.mjs`:

```js
test('a página leva a Atkinson 400 e 700 em data:, com a página inteira e a GUI usando a mesma família', async () => {
  const html = renderHtml({ title: 't', views: [await view()] });
  const faces = [...html.matchAll(/@font-face\{font-family:"Atkinson Hyperlegible Next";font-weight:(\d+);src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\("woff2"\)\}/g)];
  assert.deepEqual(faces.map(f => f[1]), ['400', '700']);
  for (const [, weight, data] of faces) assert.deepEqual(Buffer.from(data, 'base64'), readFileSync(new URL(`${FONTS}atkinson-hyperlegible-next-latin-${weight}-normal.woff2`, import.meta.url)));
  assert.match(html, /html,body\{[^}]*font:15px\/1\.4 "Atkinson Hyperlegible Next",system-ui/);
  assert.equal(html.split('@font-face').length - 1, 2, 'uma vez por página, não por visão');
});
test('a licença acompanha a fonte', () => assert.match(readFileSync(new URL(`${FONTS}OFL.txt`, import.meta.url), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/));
```

  Em `render-csp.test.mjs`, `POLICY` ganha `font-src data:; ` depois de `img-src data: blob: https:; `; em `app.test.mjs`, a
  `HOST_CSP` esperada ganha `font-src 'self' data:; ` depois de `img-src …; `. Num teste da GUI (`apps/gui/server/app.test.mjs`),
  confira que os dois `.woff2` do núcleo são byte a byte os de `@fontsource` (é onde o pacote está instalado).
- [ ] **Step 2:** `node --test tests/render-font.test.mjs tests/render-csp.test.mjs`. Expected: FAIL.
- [ ] **Step 3: implemente.** `font.ts` lê os dois arquivos ao carregar (`new URL('./fonts/…', import.meta.url)`). `page.ts` põe
  `<style>${FONT_CSS}</style>` numa linha própria antes do `<style>` de `CSS`. A pilha do `CSS` começa por `"Atkinson
  Hyperlegible Next"`; a de `export.ts` também (o `@font-face` já vai junto, porque o arquivo copia todas as folhas da página).
  `vendor-font` copia os `.woff2` como o `vendor-elk` faz.
- [ ] **Step 4:** em `render.test.mjs`, a comparação com `fixtures/render-page.html` passa a ignorar o bloco da fonte e o
  `font-src` (acrescente ao `noJs`, com o motivo no comentário). A fixture só muda na linha da família em `CSS`.
- [ ] **Step 5:** `deliver.ts`: antes da primeira medida de cada página, `await page.evaluate(() => document.fonts.ready.then(() => undefined))`, com `fonts` no `declare const document`.
- [ ] **Step 6: e2e.** Em `standalone.test.mjs` e no iframe do `home.test.mjs`:

```js
const faces = await p.evaluate(async () => { await document.fonts.ready; return [...document.fonts].map((f) => [f.weight, f.status]); });
assert.deepEqual(faces, [['400', 'loaded'], ['700', 'loaded']]);
```

  Em "exportar SVG e PNG", selecione um nó antes e confira que o SVG tem os dois `@font-face` e não tem `class="diagram … dimming"`.
  Para o PNG: desenhe na página o SVG baixado sem os `@font-face`, no mesmo tamanho, e exija que os pixels sejam diferentes dos do PNG
  baixado (a fonte foi aplicada na imagem). Os testes de CSP que já existem provam que nada foi barrado.
- [ ] **Step 7:** `npm run client`; `node --test tests/render-font.test.mjs tests/render-csp.test.mjs tests/render.test.mjs tests/client-page.test.mjs`;
  em paralelo, `node --test apps/gui/server/app.test.mjs`; depois, build da GUI e `node --test apps/gui/e2e/standalone.test.mjs apps/gui/e2e/home.test.mjs`. Expected: PASS.
- [ ] **Step 8:** `docs/modelo-de-ameacas.md`: a linha da CSP do diagrama diz que a fonte vem embutida (`font-src data:`) e que a do host a repete.
- [ ] **Step 9:** commit `Diagrama: a fonte da GUI, embutida em cada página`.

---

### Task 3: a lente em dois níveis

**Files:**
- Modify: `scripts/lib/render/client/trace.ts`, `scripts/lib/render/styles.ts`
- Generated: `scripts/lib/render/client.gen.ts`
- Test: `tests/client-page.test.mjs`, `tests/render-lens.test.mjs` (novo)

**Interfaces:**
- Produces: classe `far` em `.node` e `.edge`, sempre junto de `lit` (nó) ou de `up`/`down` (linha). `lit` continua sendo todo o conjunto aceso.
  `export function neighbours(v: ViewData, id: string): Set<string>` em `trace.ts`: o próprio, as pontas das linhas que o tocam,
  os nós com `nestedIn === id` e o `nestedIn` dele.

- [ ] **Step 1: testes que falham** em `client-page.test.mjs`:

```js
test('lente: vizinhos cheios, resto da cadeia em meia força', async t => {
  const p = await page(t, model(['a', 'b', 'c', 'd', 'e'].map(id => system(id)), [uses('a', 'b'), uses('b', 'c'), uses('c', 'd')]), [LANDSCAPE]);
  p.archlens.trace('a');
  assert.deepEqual([p.withClass('lit'), p.withClass('far')], [['a', 'b', 'c', 'd'], ['b>c', 'c', 'c>d', 'd']]);
  p.archlens.trace('c');
  assert.deepEqual(p.withClass('far'), ['a', 'a>b'], 'a seleção anterior não deixa resto');
});
test('lente: a linha entre dois vizinhos é da cadeia', async t => {
  const p = await page(t, model(['a', 'b', 'c'].map(id => system(id)), [uses('a', 'b'), uses('a', 'c'), uses('b', 'c')]), [LANDSCAPE]);
  p.archlens.trace('a');
  assert.deepEqual(p.withClass('far'), ['b>c']);
});
test('lente: limpar devolve o desenho ao estado inicial', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  const before = p.svg().outerHTML;
  p.archlens.trace('a'); p.key('Escape');
  assert.equal(p.svg().outerHTML, before);
});
test('lente: Animar logo depois de selecionar não deixa meia força', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  p.archlens.trace('a'); p.archlens.play();
  assert.deepEqual([p.withClass('far'), p.withClass('sel')], [[], []]);
  p.archlens.stop();
});
```

  Mais dois: (a) numa visão `{ ...LAYERED, nesting: 'nested' }` (um componente `pai` composto de `filho`, `filho` composto de `neto`, e `outro` solto),
  `trace('pai')` tem `lit` com `pai` e `filho` e sem `neto`; `trace('filho')` tem `pai`, `filho` e `neto`; `far` vazio nos dois;
  (b) na `aplicacao` da loja-online (por `examples/`, só leitura, em `tests/examples.test.mjs`), o critério de aceite 1 do spec, pelos nomes.
  O teste do mapa resumido ganha `assert.equal(p.document.querySelectorAll('.far').length, 0)`.
- [ ] **Step 2:** `node --test tests/client-page.test.mjs`. Expected: FAIL nos novos.
- [ ] **Step 3:** implemente em `trace.ts`. `clearTrace` tira `far` de nós e linhas; se um `class`, `marker-start` ou `marker-end` ficar diferente
  do inicial, corrija ali (é o que o teste do `outerHTML` cobra). Vizinho por aninhamento recebe `lit` mesmo fora da travessia. `npm run client`.
- [ ] **Step 4: teste do contraste que falha,** em `tests/render-lens.test.mjs`. Lê do `CSS` as cores dos dois temas (o escuro herda do claro o que não
  redefine) e a opacidade da regra `.dimming .node.far .shape`:

```js
test('o texto em meia força passa de 4,5:1 em todo tipo C4 e toda camada, nos dois temas', () => {
  const half = Number(/\.dimming \.node\.far \.shape[^{]*\{opacity:([\d.]+)\}/.exec(CSS)[1]);
  assert.equal(half, 0.45);
  for (const [name, t] of Object.entries(THEMES)) for (const [fill, under] of FILLS) {
    const got = contrast(t.ink, mix(t[fill], t[under], half));
    assert.ok(got >= 4.5, `${name} ${fill}: ${got.toFixed(2)}`);
  }
});
```

  `FILLS`: `c4-person`, `c4-system`, `c4-container`, `c4-component`, `c4-external` sobre `bg`; `biz`, `app`, `tech`, `mot`, `str`, `impl`, `oth` sobre `band-*`.
- [ ] **Step 5: CSS,** logo depois das regras `.dimming` de hoje:

```css
.dimming .node.far .shape,.dimming .node.far .icon,.dimming .node.far .rim,.dimming .node.far .sk-fill,.dimming .node.far .sk-line,.dimming .edge.far .line,.dimming .edge.far .sk-edge{opacity:.45}
.dimming .node.far>text{fill:var(--ink);opacity:1}
.dimming .edge.far .flow{opacity:.4}
```

  O `>` deixa de fora o texto das marcas de mudança, que mantém a cor delas.
- [ ] **Step 6:** `node --test tests/client-page.test.mjs tests/render-lens.test.mjs tests/examples.test.mjs tests/client-gen.test.mjs`. Expected: PASS.
- [ ] **Step 7:** commit `Diagrama: a lente, com vizinhos cheios e a cadeia em meia força`.

---

### Task 4: o anel âmbar e o anel neutro

**Files:**
- Create: `scripts/lib/render/client/ring.ts`
- Modify: `scripts/lib/render/client/trace.ts`, `scripts/lib/render/client/main.ts`, `scripts/lib/render/styles.ts` (`--focus` nos dois temas; linhas 58, 77 e 131; `SUMMARY_CSS`)
- Generated: `scripts/lib/render/client.gen.ts`
- Test: `tests/client-page.test.mjs`, `tests/render.test.mjs:194`

**Interfaces:**
- Produces, em `ring.ts`: `export function drawRing(node: SVGElement, kind: 'lens' | 'anchor'): void` (sem efeito se o nó já tem um desse tipo) e
  `export function clearRing(svg: SVGElement): void` (tira só os `lens`); `export function initRings(): void` (âncora e foco de todas as visões).

- [ ] **Step 1: testes que falham:**

```js
const rings = (p, kind) => [...p.svg().querySelectorAll(`.ring.${kind}`)].map(r => r.closest('.node').dataset.node);
test('anel: o âmbar acompanha a seleção, um por vez, e some ao limpar', async t => {
  const p = await page(t, chain(), [LANDSCAPE, { ...LANDSCAPE, key: 'q' }]);
  assert.deepEqual(rings(p, 'lens'), []);
  p.archlens.trace('a'); p.archlens.trace('b');
  assert.deepEqual(rings(p, 'lens'), ['b']);
  p.archlens.show(1);
  assert.equal(p.document.querySelectorAll('.ring.lens').length, 0);
});
test('anel: segue cada parte da forma e aponta para a própria máscara', async t => {
  const person = { id: 'x"y', type: 'business-actor', name: 'Pessoa', c4: { kind: 'person' } };
  const p = await page(t, model([person, system('a')], [uses('x"y', 'a')]), [LANDSCAPE]);
  p.archlens.trace('x"y');
  const ring = p.svg().querySelector('.ring.lens'), mask = ring.querySelector('mask');
  assert.equal(ring.querySelectorAll('.ring-line').length, 2, 'cabeça e corpo');
  assert.equal(ring.getAttribute('mask') ?? ring.querySelector('[mask]').getAttribute('mask'), `url(#${mask.id})`);
  assert.match(mask.id, /^[\w-]+$/);
  assert.equal(ring.querySelectorAll('.shape').length, 0, 'as cópias não herdam a cor da camada');
  assert.equal(ring, ring.parentNode.firstElementChild, 'atrás da forma');
});
```

  Mais dois: numa visão de impacto com âncora, `rings(p,'anchor')` é `[âncora]` ao abrir, continua ao selecionar outro nó, e o anel neutro da âncora
  selecionada fica oculto pela regra de CSS (confira a regra no texto de `CSS`); numa página com duas visões ancoradas, os ids de máscara são únicos.
  Em `render.test.mjs:194`, troque a checagem da borda amarela por `assert.doesNotMatch(html, /\.(focus|anchor|sel) \.shape\{stroke:var\(--focus\)/)`.
- [ ] **Step 2:** `node --test tests/client-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: `ring.ts`.** Um `<g class="ring lens">` como primeiro filho do nó, `aria-hidden`, com cópias de cada `.shape` (sem a classe `shape`,
  sem `style`), assim:
  - `<mask maskUnits="userSpaceOnUse">` do tamanho da visão mais 40 de cada lado: retângulo branco e, por cima, as cópias com `fill` e `stroke` pretos e
    `stroke-width` 2 (a borda do elemento). Só o que está por fora aparece, então a caixa aninhada translúcida não mostra o anel por dentro.
  - Dentro do grupo mascarado: `.ring-halo` (só no `lens`) e `.ring-line`.
  - Id: `v<índice da visão>-ring-<tipo>-<posição do nó na visão>`.
- [ ] **Step 4: CSS.** `--focus:#E8A33D` nos dois temas. Saem as regras de borda das linhas 58, 77 e 131. Entram:

```css
.ring{pointer-events:none}
.ring .ring-line,.ring .ring-halo{fill:none;stroke:var(--focus);stroke-width:12}
.ring .ring-halo{stroke-width:28;opacity:.28}
.ring.anchor .ring-line{stroke:var(--ink);stroke-width:7}
.node.sel .ring.anchor{display:none}
.dimming .node:not(.lit) .ring{opacity:.18}
.dimming .node.far .ring{opacity:.45}
```

  As larguras são o dobro do que fica de fora, mais a borda. Em `SUMMARY_CSS`, a nota do mapa troca a barra `var(--focus)` por `var(--muted)`: ela não
  marca foco.
- [ ] **Step 5:** `trace()` chama `drawRing(sel, 'lens')`; `clearTrace()` chama `clearRing(s)`; `main.ts` chama `initRings()` depois de `initState()`. `npm run client`.
- [ ] **Step 6:** `node --test tests/client-page.test.mjs tests/render.test.mjs tests/client-gen.test.mjs tests/render-parts.test.mjs && npm run check-ask`.
  Expected: PASS (o `check-ask` prova que a Tarefa 1 soltou o archlens-ask do `--focus`).
- [ ] **Step 7:** commit `Diagrama: anel âmbar na seleção e neutro na âncora`.

---

### Task 5: o aviso, as provas e a documentação

**Files:**
- Modify: `scripts/lib/render/client/zoom.ts:72`, `CHANGELOG.md`, `docs/superpowers/roadmap.md`, `docs/superpowers/roadmap-produto/P19-identidade-visual-da-gui.md`
- Generated: `client.gen.ts`, `examples/**/diagrams/*.html`
- Test: `tests/client-page.test.mjs`, `apps/gui/e2e/standalone.test.mjs`

- [ ] **Step 1: teste que falha** (no jsdom tudo mede zero, então o aviso aparece; se `fit()` animar ali, abra a página com movimento reduzido):

```js
test('aviso de texto pequeno: fala com quem lê, sem opção da spec', async t => {
  const p = await page(t, chain(), [LANDSCAPE]);
  p.archlens.fit();
  assert.equal(p.$('.legibility').textContent, 'O texto está com cerca de 0,0 px nesta tela; o confortável é 14 px. Use a roda do mouse para aproximar, ou selecione um elemento e tecle F.');
});
```

- [ ] **Step 2:** rode, veja falhar, troque o texto, `npm run client`, rode de novo. A mensagem da CLI (`layout.ts`, `deliver.ts`) não muda.
- [ ] **Step 3: o anel no navegador.** Em `standalone.test.mjs`, numa caixa aninhada da `aplicacao-aninhada` (renderize a loja-online) selecionada, a cor do
  pixel a 3 px para fora da borda é próxima do âmbar e a 4 px para dentro é a mesma de antes de selecionar.
- [ ] **Step 4: nada mudou além do previsto.** `npm run same-output -- --ignore-client`. Expected: diferem só itens `html/…`, `client/…` e os de `cli/…` que
  gravam HTML; **nenhum item `layout/…`**. Em seguida, um script no scratchpad compara os `html/…` das duas árvores sem os `<style>`, a CSP e o
  `<script>`: iguais. Se `layout/…` ou essa comparação diferir, pare e ache a causa.
- [ ] **Step 5:** `npm run examples`; confira que nos HTML dos exemplos só mudam estilos, CSP e script.
- [ ] **Step 6: olhar o resultado.** Capturas de `aplicacao`, `containers`, `impacto-api-pedidos` (âncora) e `aplicacao-aninhada`, com seleção, nos dois temas,
  na página e na GUI. Compare com o que o dono aprovou.
- [ ] **Step 7:** `CHANGELOG.md` com o que muda para quem usa; no roadmap, o corte 2 do P19 passa a feito.
- [ ] **Step 8:** `npm run ci`; em paralelo, `npm run gui:test`; depois, `npm --prefix apps/gui run test:e2e`. Expected: tudo passa (neste contêiner, só o e2e
  "12. foco visível" falha, como na `next`).
- [ ] **Step 9:** commit `Diagrama: aviso para quem lê, exemplos e roadmap`.
