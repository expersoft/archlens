# Núcleo em TypeScript, plano 1 (P02): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a v1 exige Node 22.18, a GUI usa o núcleo só pela entrada pública, e o núcleo e a CLI rodam em `.ts`, sem mudar nenhuma saída.

**Architecture:** três PRs para a `next`, em sequência. O PR 1 sobe o mínimo do Node; o PR 2 cria `scripts/lib/index.mjs` e uma regra de lint
que o torna a única porta para a GUI; o PR 3 renomeia o núcleo e a CLI, com uma entrada fina que liga o cache de compilação e uma catraca
para os arquivos ainda sem tipos. Tipar é o plano 2.

**Tech Stack:** Node 22.18+ (remoção de tipos nativa), `node:test`, Biome 2.6.7, TypeScript 5.9.3 (só verificação), GitHub Actions.

**Spec:** [2026-12-26-nucleo-typescript-design.md](../specs/2026-12-26-nucleo-typescript-design.md). Leia antes: é a autoridade.

## Global Constraints

- Nenhuma mudança de comportamento: `npm run examples` e `npm run ask` não alteram arquivo versionado, em nenhum PR.
- Versões aceitas: 22.18 ou mais novo na linha 22, 23.6 ou mais novo na 23, e qualquer 24+. `engines.node`: `^22.18.0 || >=23.6.0`.
- Mensagens, iguais nos dois lançadores e na entrada da CLI:
  - `archlens: o archlens precisa do Node 22.18 ou mais novo (na linha 23, 23.6) (encontrado: <versão>, em <caminho>).`
  - `archlens: Node.js não encontrado. Instale o Node 22.18 ou mais novo (https://nodejs.org) ou aponte ARCHLENS_NODE para o executável.`
- Só dependências de desenvolvimento novas: `typescript` 5.9.3 e `@types/node` 22, na raiz, no PR 3. O plugin roda sem `node_modules`.
- Os testes não perdem casos; mudam caminhos de import e as mensagens de versão. Não rebaixar regra do lint nem pular teste.
- Comentários em inglês; mensagens ao usuário em pt-BR. `bin/archlens.cmd` em CRLF.
- Cada PR vai para a `next`, sai da `next` já com o anterior mergeado e só abre com a suíte da raiz, `gui:test` e o e2e verdes. Quem faz o merge é o dono.

## Review Focus

1. `node scripts/archlens.mjs` direto num Node antigo: mensagem clara, não um erro de extensão desconhecida (Tarefa 6).
2. Node 23.0 a 23.5, "mais novo" que 22.18 mas sem TypeScript ligado: recusa com a mensagem (Tarefa 1).
3. Pasta temporária sem permissão de escrita: a CLI roda igual, sem aviso (Tarefa 6).
4. Plugin instalado, sem `node_modules`: nenhum módulo do núcleo importa `typescript` ou outra dependência de desenvolvimento (Tarefa 8).
5. Um `.mjs` novo vindo da 0.x em `scripts/lib`: a suíte diz qual arquivo renomear (Tarefa 7).

---

## PR 1: Node 22.18

### Task 1: Lançadores e versão mínima

**Files:**
- Modify: `bin/archlens`, `bin/archlens.cmd`, `package.json`, `package-lock.json`
- Test: `tests/launcher.test.mjs`

**Interfaces:**
- Produces: a regra e as mensagens das Global Constraints, que a Tarefa 6 repete.

- [ ] **Step 1: Testes.** Atualize as mensagens nos testes existentes (`argumentos com aspas` passa a usar `fakeNode('22.18.0')`) e acrescente:

```js
for (const [version, ok] of [['20.19.0', false], ['22.17.1', false], ['22.18.0', true], ['23.5.0', false], ['23.6.0', true], ['24.0.0', true], ['26.1.0', true]])
  test(`Node ${version}: ${ok ? 'aceito' : 'recusado'}`, POSIX, () => {
    const r = run(BIN, ['help'], { ARCHLENS_NODE: fakeNode(version) });
    assert.equal(r.status, ok ? 0 : 1, r.stderr);
    if (!ok) assert.match(r.stderr, new RegExp(`precisa do Node 22\\.18 ou mais novo \\(na linha 23, 23\\.6\\) \\(encontrado: ${version}`));
  });

test('engines diz a mesma versão mínima dos lançadores', () => {
  assert.equal(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).engines.node, '^22.18.0 || >=23.6.0');
});
```

  No teste do `archlens.cmd`, a lista de mensagens troca a de versão, e entra: o texto contém `22`, `18`, `23` e `6` na comparação da versão menor.
- [ ] **Step 2:** `node --test tests/launcher.test.mjs`. Expected: FAIL nas versões 20.19, 22.17.1 e 23.5.0, em `engines` e nas mensagens.
- [ ] **Step 3: Implementar.** Em `bin/archlens`, separe maior e menor e valide que os dois são números antes de comparar. Em `bin/archlens.cmd`, leia
  `tokens=1,2`. Mude `engines` e rode `npm install --package-lock-only`.
- [ ] **Step 4:** mesmo comando. Expected: PASS. O `.cmd` só roda de verdade no job `Lançadores no Windows`.
- [ ] **Step 5: Commit** `feat!: a v1 exige Node 22.18`.

### Task 2: CI, documentação e PR 1

**Files:**
- Modify: `.github/workflows/ci.yml`, `CONTRIBUTING.md`, `AGENTS.md`, `README.md`, `docs/GUI.md`, `docs/GUIA.md`, `CHANGELOG.md`
- Test: `tests/workflows.test.mjs`

- [ ] **Step 1: Teste** em `tests/workflows.test.mjs`: nos jobs `nucleo` e `gui`, a matriz é `22` com a versão `22.18.0`, `24` e `26`; o nome usa o rótulo
  (`Núcleo e CLI (Node 22)`, não `22.18.0`); nenhum job usa Node 20.
- [ ] **Step 2:** `node --test tests/workflows.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implementar** com `matrix.include` de pares `{ rotulo, versao }`. Tire o comentário sobre o Node 18.
- [ ] **Step 4:** mesmo comando. Expected: PASS.
- [ ] **Step 5: Documentação.** Procure `Node 18`, `Node 20` e "20, 22 e 24" fora de `docs/superpowers`. No `CONTRIBUTING.md`, a lista de checks obrigatórios
  separa `main` e `develop-v2` (20, 22, 24) da `next` (22, 24, 26). No `CHANGELOG.md`, em "Não lançado": o que muda e como atualizar o Node.
- [ ] **Step 6: Verificar.** `npm run ci`, `npm run gui:test`. Expected: 0 falhas.
- [ ] **Step 7: Commit** `ci: a next testa Node 22.18, 24 e 26` **e PR 1** para a `next`. A descrição pede ao dono, antes do merge, trocar na regra "Proteção da next"
  `Núcleo e CLI (Node 20)` e `GUI (Node 20)` por `(Node 26)`. Confira a regra pela API antes de dizer que o PR está pronto.

## PR 2: Fronteira

### Task 3: Entrada pública e regra de lint

**Files:**
- Create: `scripts/lib/index.mjs`, `tests/core-boundary.test.mjs`
- Modify: `biome.json`, os 19 arquivos de `apps/gui/server` que importam `scripts/lib` (sem os testes e o `test-bases.mjs`), `CONTRIBUTING.md`, `AGENTS.md`

**Interfaces:**
- Produces: `scripts/lib/index.mjs`, só com `export { … } from`, sem `export *`. Os 63 nomes, por assunto:
  - base e store: `MANIFEST openStore resolveBase readJson contentVersion subgraphOf docsUnsupported`
  - modelo: `normalizeModel c4KindOf ELEMENT_TYPES C4_LABELS LAYER_LABELS supportDirection similarity`
  - consulta: `query filterByStatus resolveView nestingSpec visualParents groupOf emptyViewMessage whereEmptyNote viewAnswer formatViewAnswer suggestViews explainEdge`
  - visão e desenho: `layoutView renderHtml viewData CLIENT_SCRIPT_HASH buildView drawSummary drawWhole resolveFilled sizeAlerts viewAlertInfo fitsView isHeavy summarizeView tooLargeNote buildDiagrams`
  - plano: `plan preview show answersOf isFinal applyAndDocument writeNotes openQuestions relationshipIds resolutionKind validResolution describeItem annotateView previewSummary`
  - scan: `scanDir normalizeRepoUrl summarize formatSummary toDelta`
  - documentação: `checkDocText lineDiff plainWikilinks`

- [ ] **Step 1: Testes** em `tests/core-boundary.test.mjs`:
  - `a fronteira exporta exatamente o que a GUI usa`: `Object.keys(await import('../scripts/lib/index.mjs')).sort()` é igual à lista acima, escrita no teste e ordenada.
  - `todo nome da fronteira é usado pela GUI`: cada nome aparece num import de `scripts/lib/index.mjs` no código de produção de `apps/gui/server`.
  - `import profundo reprova o lint`: numa pasta temporária com o `biome.json` do repositório, `biome lint --vcs-enabled=false .` acusa `noRestrictedImports` em
    `apps/gui/server/` para `scripts/lib/model.mjs` estático, dinâmico e reexportado, e em `apps/gui/web/src/a.ts`; não acusa a entrada pública nem um `x.test.mjs`.
- [ ] **Step 2:** `node --test tests/core-boundary.test.mjs`. Expected: FAIL, módulo inexistente e nenhuma acusação do lint.
- [ ] **Step 3: Regra** em `biome.json` (formato já testado com o Biome 2.6.7):

```json
"overrides": [{
  "includes": ["apps/gui/**", "!apps/gui/**/*.test.*", "!apps/gui/e2e/**", "!apps/gui/eval/**", "!apps/gui/server/test-bases.mjs"],
  "linter": { "rules": { "style": { "noRestrictedImports": { "level": "error", "options": { "patterns": [{
    "group": ["**/scripts/**", "!**/scripts/lib/index.mjs"],
    "message": "A GUI importa do núcleo só scripts/lib/index.mjs. Falta um nome? Exporte-o lá."
  }] } } } } }
}]
```

- [ ] **Step 4: Migrar a GUI.** Um import só por arquivo, mantendo os apelidos (`plan as planDelta`, `preview as previewOf`).
- [ ] **Step 5:** `node --test tests/core-boundary.test.mjs` e `npm run lint`. Expected: PASS, nenhum erro novo.
- [ ] **Step 6: Workers.** Compare, antes e depois, `node bench/run.mjs --faixa pequena --nivel 1 --repeticoes 3 --out <arquivo>` com `node bench/comparar.mjs`.
  Expected: sem regressão. Se `bases-worker`, `repo-worker` ou `apply-worker` ficar mais lento por carregar o núcleo todo, registre o número no PR.
- [ ] **Step 7: Documentação.** `CONTRIBUTING.md` e a seção da GUI no `AGENTS.md`: a regra e como acrescentar um nome.
- [ ] **Step 8: Verificar.** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e -- --trace off`. Expected: 0 falhas.
- [ ] **Step 9: Commit** `refactor(gui): o núcleo entra só por scripts/lib/index` **e PR 2** para a `next`.

## PR 3: Renomeação

Antes de começar: `node scripts/forward-merge.mjs --check` na `next` tem de estar verde. Se não, faça o forward-merge primeiro.

### Task 4: Benchmark lê as duas extensões

**Files:**
- Create: `bench/modulo.mjs`
- Modify: `bench/base.mjs`, `bench/concorrencia.mjs`, `bench/navegador.mjs`, `bench/servidor.mjs`
- Test: `tests/bench-base.test.mjs`

**Interfaces:**
- Produces: `importarNucleo(raiz: string, modulo: string): Promise<object>`; `importarNucleo(raiz, 'store/index')` importa `scripts/lib/store/index.ts` se existir
  em `raiz` e, se não, o `.mjs`. Substitui todo import dinâmico de `scripts/lib` no `bench/`.

- [ ] **Step 1: Teste** `importarNucleo`: raiz temporária só com `.mjs` devolve o módulo; com os dois, devolve o `.ts`; sem nenhum, rejeita citando o módulo e a raiz.
- [ ] **Step 2:** `node --test tests/bench-base.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implementar e trocar as chamadas.**
- [ ] **Step 4:** `node --test tests/bench-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `test(bench): o benchmark lê o núcleo em .ts ou .mjs`.

### Task 5: Renomear

**Files:**
- Rename: `scripts/lib/**/*.mjs` → `.ts`; `scripts/archlens.mjs` → `scripts/cli.ts`
- Create: `scripts/package.json` (`{ "type": "module" }`), `scripts/vendor/package.json` (`{ "type": "commonjs" }`), `scripts/archlens.mjs`
- Modify: todo arquivo que cita os caminhos antigos

**Interfaces:**
- Produces: a entrada pública passa a ser `scripts/lib/index.ts`; `scripts/cli.ts` executa a CLI ao ser importado, como o arquivo de hoje.

- [ ] **Step 1: Fotografar a saída.** Guarde fora do repositório a saída de `query --view landscape`, `query --element tele.api` e `validate` sobre `examples/telemedicina`, e de `help`.
- [ ] **Step 2: Renomear com `git mv`** e trocar só os caminhos: imports estáticos e dinâmicos, `readFileSync` de fonte (`tests/cli.test.mjs`, `layer-colors.test.ts`,
  `labels.test.ts`, `tree.test.ts`), caminhos montados em texto (`apps/gui/e2e/standalone.test.mjs`), a regra do `biome.json` e `tests/core-boundary.test.mjs`.
  `scripts/archlens.mjs` fica, neste passo, com o shebang e `import './cli.ts';`.
- [ ] **Step 3: Conferir o diff.** `git diff --cached -M` mostra só linhas de caminho nos arquivos renomeados. Expected: `git show --stat -M` acusa todos os módulos como
  renomeação, com semelhança de 90% ou mais.
- [ ] **Step 4: Suíte.** `npm run ci`, `npm run gui:test` e o e2e, em paralelo. Expected: 0 falhas, mesmo número de casos de antes.
- [ ] **Step 5: Comparar a saída** com a do Step 1 e rodar `npm run examples` e `npm run ask`. Expected: idêntica, `git status` limpo.
- [ ] **Step 6: Commit** `refactor: núcleo e CLI de .mjs para .ts, sem mudar conteúdo`.

### Task 6: Entrada da CLI com cache de compilação

**Files:**
- Modify: `scripts/archlens.mjs`, `.github/workflows/ci.yml`
- Test: `tests/entry.test.mjs`

**Interfaces:**
- Consumes: regra e mensagem de versão da Tarefa 1; `scripts/cli.ts` da Tarefa 5.
- Produces: `scripts/node-version.mjs` com `supported(version: string): boolean`, sem importar nada, escrito em sintaxe que o Node 18 lê.

- [ ] **Step 1: Testes** em `tests/entry.test.mjs`:
  - `supported` responde como a tabela da Tarefa 1.
  - `Node antigo chamando scripts/archlens.mjs direto`: com um `--import` que redefine `process.versions.node` para `20.19.0`, sai com 1 e a mensagem das Global Constraints.
  - `o cache é ligado`: com `NODE_COMPILE_CACHE` numa pasta temporária vazia, `help` deixa arquivos nela.
  - `pasta de cache sem escrita`: com `NODE_COMPILE_CACHE` apontando para um caminho dentro de um arquivo comum, `help` sai com 0 e stderr vazio.
  - `NODE_DISABLE_COMPILE_CACHE=1`: mesma saída.
- [ ] **Step 2:** `node --test tests/entry.test.mjs`. Expected: FAIL em `supported` e na mensagem de versão.
- [ ] **Step 3: Implementar.** A entrada confere a versão, chama `enableCompileCache()` e só então faz `await import('./cli.ts')`; import estático carregaria a CLI antes.
- [ ] **Step 4:** mesmo comando. Expected: PASS.
- [ ] **Step 5: Cobertura.** No job `navegador`, o passo com cobertura roda com `NODE_DISABLE_COMPILE_CACHE=1`: o cache torna a cobertura imprecisa.
- [ ] **Step 6: Tempo.** `bench/run.mjs` nos gestos da CLI, contra um worktree da `next`. Expected: `bench/comparar.mjs` sem regressão (limite de 25%).
- [ ] **Step 7: Commit** `perf(cli): cache de compilação do Node na entrada`.

### Task 7: Verificador e catraca

**Files:**
- Create: `tsconfig.json`, `tests/typescript.test.mjs`, `tests/fixtures/sem-tipos.json`
- Modify: `package.json`, `package-lock.json`, `.github/workflows/ci.yml`, `scripts/lib/**/*.ts`, `scripts/cli.ts`

**Interfaces:**
- Produces: `npm run typecheck` (`tsc --noEmit`), dentro do `npm run ci`; `tests/fixtures/sem-tipos.json`, lista ordenada dos arquivos com `// @ts-nocheck`, que o plano 2 esvazia.

- [ ] **Step 1: Testes** em `tests/typescript.test.mjs`:
  - `não há .mjs em scripts/lib`; a mensagem lista os arquivos e diz `git mv <arquivo>.mjs <arquivo>.ts`.
  - `a lista de arquivos sem tipos é a real`: os `.ts` com `// @ts-nocheck` na primeira linha (na `cli.ts`, depois do shebang, se houver) são os de `sem-tipos.json`.
    A mensagem diz que a lista só diminui e que arquivo novo nasce com tipos.
  - `o núcleo só importa node:, caminhos relativos e playwright-core`.
- [ ] **Step 2:** `node --test tests/typescript.test.mjs`. Expected: FAIL, lista inexistente.
- [ ] **Step 3: `tsconfig.json`:** `strict`, `noEmit`, `target` e `lib` `ES2023`, `module` `nodenext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`,
  `allowImportingTsExtensions`, `skipLibCheck`, `types: ["node"]`; inclui `scripts/lib/**/*.ts` e `scripts/cli.ts`.
- [ ] **Step 4: `// @ts-nocheck`** em todos os `.ts` menos `scripts/lib/index.ts`; gere a lista. Rode `npm run typecheck`. Expected: 0 erros.
- [ ] **Step 5: Provar que verifica.** Tire o comentário de um módulo e rode `npm run typecheck`. Expected: FAIL. Desfaça.
- [ ] **Step 6: CI.** `npm run typecheck` como passo de `Lint e derivados`, sem job novo; acrescente-o ao teste de `ci.yml`.
- [ ] **Step 7:** `npm run ci`. Expected: 0 falhas.
- [ ] **Step 8: Commit** `build: tsc no CI, com catraca para arquivos sem tipos`.

### Task 8: Documentação, instalação de verdade e PR 3

**Files:**
- Modify: `CONTRIBUTING.md`, `AGENTS.md`, `CHANGELOG.md`, `references/views.md`, `docs/modelo-de-ameacas.md`, `docs/superpowers/roadmap.md`

- [ ] **Step 1: Documentação.** `CONTRIBUTING.md`: como o núcleo roda, a catraca, e o que fazer quando um forward-merge traz um `.mjs` novo ou conflita em
  `scripts/archlens.mjs` (portar a correção para `scripts/cli.ts` e manter a entrada da `next`). `AGENTS.md`: `typecheck` na lista do CI. Caminhos novos nos demais.
- [ ] **Step 2: Derivados.** `npm run check-docs`, `npm run check-ask`, `npm --prefix apps/gui run prompt:check`. Expected: PASS; se `references/views.md` mudar o prompt, rode `prompt`.
- [ ] **Step 3: Ensaio de forward-merge** num clone temporário: na `develop-v2` do clone, uma linha mudada em `scripts/lib/merge.mjs`; `npm run forward-merge` a leva para
  `merge.ts` sem conflito. Um `scripts/lib/novo.mjs` criado lá faz a suíte falhar citando o arquivo.
- [ ] **Step 4: Instalação de verdade.** Numa configuração descartável (`HOME` e `CLAUDE_CONFIG_DIR` temporários), instale o plugin a partir de um clone da branch. Com o
  Node 22.18.0 baixado de nodejs.org, rode `bin/archlens query` da cópia instalada sobre `examples/telemedicina`. Expected: a saída do Step 1 da Tarefa 5, sem aviso.
- [ ] **Step 5: Verificar tudo.** `npm run ci`, `npm run gui:test`, e2e. Expected: 0 falhas.
- [ ] **Step 6: Commit** `docs: núcleo em TypeScript` **e PR 3** para a `next`, com os números de tempo e o resultado da instalação.
- [ ] **Step 7: Depois do merge,** atualize o roadmap (P02: plano 1 feito) e escreva o plano 2 (tipos).
