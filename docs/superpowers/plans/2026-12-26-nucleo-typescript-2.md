# Núcleo em TypeScript, plano 2: tipos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** dar tipos verificados aos 67 arquivos do núcleo que ainda têm `// @ts-nocheck`, sem mudar o que eles fazem.

**Architecture:** sete PRs para a `next`, das folhas para a raiz. Os tipos dos formatos gravados são gerados dos JSON Schemas; os internos
são escritos ao lado do módulo que os produz. Em cada PR, um comando prova que o JavaScript que roda é o mesmo de antes.

**Tech Stack:** TypeScript 5.9.3 (`strict`, só verificação), `json-schema-to-typescript` 17.0.2 (só desenvolvimento), Biome 2.6.7, `node:test`.

**Spec:** [2026-12-26](../specs/2026-12-26-nucleo-typescript-design.md), seção 3. **Plano anterior:** [plano 1](2026-12-26-nucleo-typescript-1.md), PRs #62 a #64.

## Global Constraints

- **Nenhuma mudança de comportamento.** `npm run same-js` (Tarefa 1) sem diferença. Se o tipo exigir mudar código, a mudança vai num commit
  separado, com o motivo na descrição do PR.
- **Tipo que revela defeito:** não corrija aqui. Se ele existe também na 0.x, a correção nasce na `develop-v2`, em PR próprio, e chega por
  forward-merge; se só existe na v1, vai em PR próprio para a `next`. Registre-o no PR e siga.
- **`strict` inteiro,** sem desligar opção. Só sintaxe que se apaga. Tipo de outro módulo entra com `import type`.
- **`any`** só com `// biome-ignore lint/suspicious/noExplicitAny: <motivo>`. Os 36 `any` que o plano 1 deixou saem quando o arquivo
  deles for tipado. `@ts-ignore` e `@ts-expect-error` continuam proibidos.
- **Entrada externa** (JSON e YAML lidos, resposta do gbrain, saída do git) chega como `unknown` e ganha tipo na validação que já existe. Onde
  não há validação, a conversão (`as`) fica num ponto só, com um comentário dizendo quem garante a forma.
- **Erro com código:** `(e as CodedError).code`, com `CodedError` de `scripts/lib/coded-error.ts`; nada de variável nova no `catch`.
- **Um PR por tarefa a partir da 3** (a 1 e a 2 vão com a 3), cada um da `next` com o anterior mergeado e `forward-merge --check` verde.
- **Em todo PR:** `npm run ci`, `npm run gui:test`; `npm run examples` e `npm run ask` sem alterar arquivo versionado; "archlens-ask: sem
  impacto"; nenhum caso de teste a menos. Meça a semelhança com a 0.x
  (`git diff -M20% --name-status $(git merge-base origin/develop-v2 HEAD) HEAD -- scripts/lib`): abaixo de 30% o forward-merge não reconhece o arquivo. Tire o arquivo de `sem-tipos.json` e baixe `UNTYPED_MAX`.

## Review Focus

- **Tipo que mente sobre a entrada:** base escrita à mão com campo ausente, `null` ou de outro tipo. O tipo lido do disco tem de admitir isso; quem
  garante a forma é `validateModel` ou `normalizeModel`.
- **`null` contra `undefined`:** `group: null` numa delta apaga o grupo, a ausência o mantém. Os tipos não podem juntar os dois.
- **Arquivo já tipado que importa um ainda sem tipos** recebe `any` sem aviso. Ao tipar o segundo, erros podem surgir no primeiro.
- **Tipos gerados velhos:** schema mudado sem regenerar tem de reprovar `check-schemas`.
- **Correção da 0.x em linha que ganhou tipo:** conflito visível, resolvido à mão; nunca perdida.

## Tamanho

Erros do `tsc` estrito ao retirar os `// @ts-nocheck`, medidos na `next` em 625165d. O spec previa seis PRs de tipos; são sete, porque store e plano juntos
teriam mais de um terço do total. `doc` e `node-doc` vão com o store, que depende deles, e `preview` e `migrate` com o merge.

| Tarefa | PR | Arquivos | Erros |
|---|---|---|---|
| 1 a 3 | 4: formatos e modelo | `registry` `model` `validate` `canonical` `canonical-legacy` `sources` `raw-tree` `match` `query-where` `query-util` | 257 |
| 4 | 5: consulta | `query` `query-c4` `query-archimate` `query-groups` `query-md` `view-build` `view-size` `view-summary` `suggest` `explain` | 341 |
| 5 | 6: store | `store/*` (16) `doc` `node-doc` | 808 |
| 6 | 7: plano | `merge` `merge-report` `plan-report` `api` `apply-flow` `migrate` `preview` | 471 |
| 7 | 8: scan | `scan/*` (15) | 286 |
| 8 | 9: desenho | `layout` `render` `sketch` `icons` `build` `deliver` | 603 |
| 9 | 10: CLI e fechamento | `cli.ts` | 321 |

Dois terços são parâmetro sem tipo (`TS7006`, 1.984 de 3.087). O P04 pode começar depois do PR 6.

---

### Task 1: Provar que o JavaScript não mudou

**Files:**
- Create: `scripts/same-js.mjs`, `tests/same-js.test.mjs`
- Modify: `package.json`, `CONTRIBUTING.md`

**Interfaces:**
- Produces: `sameJs(a: string, b: string): boolean`; `npm run same-js [-- <ref>]` (padrão `origin/next`), que compara `scripts/cli.ts` e
  `scripts/lib/**/*.ts` da árvore com os da referência, lista os que diferem e sai com 1 se houver algum. Arquivo novo ou apagado é listado à parte.

- [x] **Step 1: Testes** de `sameJs`:
  - iguais: parâmetro, retorno e variável com tipo; `as`, `!`, `satisfies`, `as const`; `import type` a mais; comentário e quebra de linha.
  - diferentes: `if (a)` contra `if (a != null)`; `'a  b'` contra `'a b'`; `?.` a mais; ordem de imports trocada; texto de template mudado.
- [x] **Step 2:** `node --test tests/same-js.test.mjs`. Expected: FAIL, módulo inexistente.
- [x] **Step 3: Implementar.** `ts.transpileModule` nos dois lados (`target` e `module` `ESNext`, `removeComments`, `verbatimModuleSyntax`). Depois, compare
  as árvores de `ts.createSourceFile` em pré-ordem: espécie do nó e, nas folhas, o texto. Atravesse `ParenthesizedExpression` sem emitir nó e ignore o
  `export {}` que o compilador acrescenta. Comparar texto com espaços juntados não serve: esconde mudança dentro de string.
- [x] **Step 4:** mesmo comando, e `npm run same-js`. Expected: PASS; nenhum arquivo difere.
- [x] **Step 5: Commit** `test: same-js prova que dar tipos não muda o que roda`.

### Task 2: Tipos gerados dos schemas

**Files:**
- Create: `scripts/lib/formats.ts` (gerado), `scripts/lib/coded-error.ts`
- Modify: `scripts/gen-schemas.mjs`, `package.json`, `package-lock.json`, `tests/model.test.mjs`

**Interfaces:**
- Produces: em `formats.ts`, só tipos: `RawModel`, `RawElement`, `RawRelationship`, `RawSource`, `RawChangelogEntry`, `ViewSpec`, `Delta`, `DeltaElement`,
  `DeltaRelationship`, `MergePlan`. Em `coded-error.ts`: `type CodedError = Error & { code?: string; hint?: string }`.

- [x] **Step 1: Teste** `formats.ts está em dia com os schemas`: `buildFormats()` de `gen-schemas.mjs` devolve o texto do arquivo versionado, e ele tem os dez nomes.
- [x] **Step 2:** `node --test tests/model.test.mjs`. Expected: FAIL.
- [x] **Step 3: Gerar** com um documento só, que junta os quatro schemas em `$defs` com os nomes acima e reescreve cada `$ref`. Um arquivo por schema repetiria
  `Element` e `Source` com tipos diferentes. Cabeçalho: gerado, não editar, `npm run schemas`. `gen-schemas.mjs` importa o gerador só quando roda.
- [x] **Step 4: `check-schemas`** confere `schemas/` e `scripts/lib/formats.ts`. Prove: mude um enum em `gen-schemas.mjs` e rode. Expected: FAIL. Desfaça.
- [x] **Step 5: Commit** `build: tipos dos formatos gerados dos schemas`.

### Task 3: Formatos e modelo (PR 4)

**Files:** os dez da tabela; `scripts/lib/index.ts`; `tests/typescript.test.mjs`; `tests/fixtures/sem-tipos.json`

**Interfaces:**
- Consumes: `formats.ts`, `coded-error.ts`.
- Produces:
  - `registry.ts`: `ElementType`, `RelationshipType`, `Layer`, `Aspect`, `Status`, `C4Kind`, derivados das constantes (`as const satisfies …`).
  - `model.ts`: `ModelElement`, `ModelRelationship`, `ModelIssue` e `Model` (`elements: Map<string, ModelElement>`); `normalizeModel(raw: UncheckedModel | null | undefined): Model`,
    com a base como alguém pode tê-la escrito (`scripts/lib/unchecked.ts`).
  - `query-where.ts`: `Where`, o filtro já conferido.

- [x] **Step 1: Teste** em `tests/typescript.test.mjs`, `any só com motivo`: arquivo fora de `sem-tipos.json` não tem `noExplicitAny` do Biome sem justificativa
  (rode o Biome com `--only=suspicious/noExplicitAny` nesses arquivos). Prove com um `any` temporário em `index.ts`.
- [x] **Step 2: Uma verificação só de tipos** em `registry.ts`: `ElementType` e o `type` de `RawElement` se atribuem nos dois sentidos. Divergiu, o `tsc` reprova.
- [x] **Step 3: Tipar,** um commit por arquivo ou dupla, na ordem: `registry`, `query-util`, `sources`, `match`, `raw-tree`, `canonical`, `canonical-legacy`, `model`,
  `query-where`, `validate`. Depois de cada um: `npm run typecheck`, `npm run same-js` e os testes do módulo. Expected: 0 erros, nenhuma diferença, PASS.
- [x] **Step 4: Exportar** os tipos pela fronteira com `export type { … }`. O teste dos nomes não muda: tipo não existe em execução.
- [x] **Step 5: Verificar** (Global Constraints), revisão independente **e PR 4**.

### Task 4: Consulta (PR 5)

**Files:** os dez da tabela

**Interfaces:**
- Produces também `view-ir.ts`, só de tipos: o que as duas notações, o mapa resumido e a prévia têm em comum.
- Consumes: `Model`, `ModelElement`, `ViewSpec`, `Where`.
- Produces: em `query.ts`, `type View = C4View | ArchimateView`, unidos por `notation`; em `query-c4.ts` e `query-archimate.ts`, o tipo da visão e os do nó e da aresta de cada
  uma; `resolveView(model: Model, spec: SpecInput, opts?): View`. Em `view-build.ts`, `BuiltView` e `ViewAlert`. Em `view-summary.ts`, `ViewSummary`, unido por `kind`
  (`'map' | 'list'`).

- [x] **Step 1: Tipar** na ordem `query-groups`, `query-c4`, `query-archimate`, `query`, `explain`, `suggest`, `view-size`, `view-summary`, `query-md`, `view-build`, com as três
  verificações da Tarefa 3, Step 3.
- [x] **Step 2: Ponte com a GUI.** Compare `View` e `ViewSummary` com os tipos escritos à mão em `apps/gui/web/src`. Diferença de campo ou opcionalidade vai para o PR
  como achado; não mude a GUI aqui.
- [x] **Step 3: Verificar,** revisão independente **e PR 5**.

### Task 5: Store (PR 6)

**Files:** `scripts/lib/store/*.ts`, `scripts/lib/doc.ts`, `scripts/lib/node-doc.ts`

**Interfaces:**
- Produces:
  - `store/ops.ts`: `StoreOp`, união pelos dez valores de `OPS`; `Snapshot` (o que se lê e se grava de uma vez).
  - `store/contract.ts`: `ConnectorKind`, `Versioning`, `Locator`, `ObjectConflict` e `Connector`, com um método por nome de `CONNECTOR_METHODS`. O P04 parte desta interface.
  - `store/errors.ts`: `StoreErrorCode`, com os códigos que o módulo usa.

- [x] **Step 1: Verificação de tipos** em `ops.ts` e `contract.ts`: `StoreOp['op']` é igual a `(typeof OPS)[number]`, e todo nome de `CONNECTOR_METHODS` é método de `Connector`.
- [x] **Step 2: Tipar** na ordem `node-doc`, `doc`, `errors`, `ops`, `versions`, `atomic`, `contract`, `config`, `folder`, `legacy`, `markdown-page`, `markdown`, `gbrain-pack`, `gbrain-layout`,
  `gbrain-git`, `gbrain-mcp`, `convert`, `index`, com as mesmas três verificações.
- [x] **Step 3: Respostas do gbrain** (`gbrain-mcp`) entram como `unknown`. Liste no PR cada `as` sobre elas e quem garante a forma.
- [x] **Step 4: Verificar,** com `node scripts/compat-v0.mjs` contra um worktree da `develop-v2`, revisão independente **e PR 6**.

### Task 6: Plano e aplicação (PR 7)

**Files:** os sete da tabela

**Interfaces:**
- Consumes: `Delta`, `MergePlan`, `StoreOp`, `Connector`, `Snapshot`.
- Produces: em `merge.ts`, `PlanItem`, união por `class` (`new`, `unchanged`, `enrich`, `conflict`, `possible-duplicate`, `op`), e `Plan`, que é `MergePlan` com
  `items: PlanItem[]`; em `preview.ts`, `Preview` (o `{ raw, changes, relChanges, … }` de `diffModels`); em `api.ts`, assinaturas completas das funções exportadas.

- [ ] **Step 1: Tipar** na ordem `merge`, `merge-report`, `plan-report`, `preview`, `migrate`, `apply-flow`, `api`, com as mesmas três verificações.
- [ ] **Step 2: Resolução de item.** `validResolution` e `resolutionKind` aceitam plano editado à mão: `resolution` é `unknown` na entrada.
- [ ] **Step 3: Verificar,** revisão independente **e PR 7**.

### Task 7: Scan (PR 8)

**Files:** `scripts/lib/scan/*.ts`

**Interfaces:**
- Produces: em `scan/index.ts`, `Inventory`; `Fact`, união por `kind`, com os valores que os leitores emitem hoje; `toDelta(inv: Inventory, opts?): Delta`.

- [ ] **Step 1: Tipar** na ordem `yaml`, `git`, `walk`, os leitores (`build` `compose` `asyncapi` `openapi` `terraform` `helm` `k8s` `infra` `graphify`), `summary`, `index`, `to-delta`, com as mesmas
  três verificações. Documento YAML lido é `unknown`: repositório de terceiros é entrada hostil.
- [ ] **Step 2: Verificar,** revisão independente **e PR 8**.

### Task 8: Desenho (PR 9)

**Files:** os seis da tabela

**Interfaces:**
- Consumes: `View`, `BuiltView`, `Preview`.
- Produces: em `layout.ts`, `LaidView` (nós com caixa, arestas com pontos, quadros) e `layoutView(view: View): Promise<LaidView>`; em `render.ts`, `ViewData`, a forma que a GUI recebe.

- [ ] **Step 1: ELK.** O pacote `elkjs`, já dependência de desenvolvimento, traz os tipos: use-os com `import type`, e o arquivo de `vendor/` continua sendo o que roda.
- [ ] **Step 2: Tipar** na ordem `icons`, `sketch`, `layout`, `render`, `deliver`, `build`, com as mesmas três verificações. O script do cliente dentro de `render.ts` é
  texto: não muda, e `CLIENT_SCRIPT_HASH` tem de ficar igual.
- [ ] **Step 3: Verificar,** com `npm --prefix apps/gui run test:e2e`, revisão independente **e PR 9**.

### Task 9: CLI e fechamento (PR 10)

**Files:** `scripts/cli.ts`, `tests/typescript.test.mjs`, `biome.json`, `CONTRIBUTING.md`, `AGENTS.md`, `docs/superpowers/roadmap.md`; Delete: `tests/fixtures/sem-tipos.json`

- [ ] **Step 1: Tipar `cli.ts`:** `Args`, o que a leitura dos argumentos devolve (`_: string[]`, e opção `string | true | undefined`), e as três verificações.
- [ ] **Step 2: Fechar a catraca.** O teste passa a proibir `@ts-nocheck` em todo o núcleo. Prove acrescentando um. `UNTYPED_MAX` e a lista somem.
- [ ] **Step 3: `noExplicitAny` vira erro** em `scripts/cli.ts` e `scripts/lib/**`, por `overrides` do `biome.json`, e substitui o teste da Tarefa 3, Step 1.
- [ ] **Step 4: Instalação de verdade,** como na Tarefa 8 do plano 1: plugin instalado numa configuração descartável, Node 22.18.0, saída idêntica.
- [ ] **Step 5: Tempo.** `validate` e abertura de worker contra a `next`, no Node 22.18 e no 24. Expected: dentro de 25%.
- [ ] **Step 6: Documentação, verificar,** revisão independente **e PR 10**. Depois do merge, escreva o plano 3 (servidor da GUI).
