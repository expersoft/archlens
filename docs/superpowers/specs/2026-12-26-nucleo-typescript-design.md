# P02: núcleo em TypeScript com fronteira pública

**Data:** 2026-12-26 · **Brief:** [P02](../roadmap-produto/P02-nucleo-typescript-e-fronteira.md) · **Linha:** v1 (`next`) ·
**Situação:** aprovado pelo dono em 2026-12-26

## Por que

Os próximos projetos (store assíncrono, API remota, SaaS) mexem nos formatos e nas funções centrais. Hoje um campo com
nome errado só aparece ao rodar, e a GUI depende de 30 módulos internos do núcleo, então qualquer arrumação nele quebra
a GUI. Com tipos verificados e uma entrada pública, o erro aparece antes, e o núcleo pode mudar por dentro.

## Decidido pelo dono

- Migrar o núcleo para TypeScript (entrevista do roadmap).
- O mínimo da v1 passa a ser o **Node 22.18** (2026-12-26).
- **Fronteira primeiro, renomeação única, tipos por partes** (2026-12-26).

## O que foi verificado

Medido numa cópia descartável, com o Node 22.24:

| Pergunta | Resultado |
|---|---|
| O Node roda `.ts` sem compilar? | sim, sem aviso, desde o 22.18 ([documentação](https://nodejs.org/docs/latest-v22.x/api/typescript.html)); só sintaxe que se apaga (sem `enum`, `namespace` com código nem propriedade de parâmetro) |
| Dentro de `node_modules`? | não: `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. O plugin instalado fica fora de `node_modules`, então não é afetado |
| A saída muda? | não: `query --view landscape` da telemedicina deu o mesmo resultado, byte a byte |
| Quanto a CLI perde? | mediana de ~197 para ~287 ms por comando; com o cache de compilação ligado, 221 a 230 ms |
| O forward-merge aguenta? | sim: 66 de 66 arquivos reconhecidos como renomeados (semelhança mínima de 91%), e uma correção feita no `.mjs` chegou ao `.ts` |
| Quanto há para tipar? | 385 erros no modo tolerante, 2.779 no estrito, nos 66 arquivos |

## Abordagens consideradas

| Caminho | A favor | Contra |
|---|---|---|
| **A. Fronteira, renomeação única, tipos por partes (escolhida)** | os caminhos mudam uma vez; o forward-merge passa por uma troca só | um PR grande, embora mecânico; parte do núcleo fica em `.ts` sem verificação até o fim |
| B. Renomear e tipar pasta por pasta | PRs equilibrados | ~100 arquivos que citam caminhos são retocados a cada etapa; duas extensões misturadas |
| C. Pacote `packages/core` já agora | é a estrutura que o SaaS usará | importar por nome exige `node_modules`, que o plugin não tem; mover pastas atrapalha as correções da 0.x |

Para rodar, foram descartados: versionar uma cópia compilada (fica desatualizada e conflita a cada forward-merge) e
JSDoc com `checkJs` (não é a migração pedida, e o Node 22.18 a torna desnecessária).

## Objetivos

- `tsc --noEmit` estrito no núcleo, na CLI e no servidor da GUI, no CI.
- O código da GUI importa do núcleo só a entrada pública.
- O plugin instalado funciona sem passo novo, com o `node` do usuário.

**Fora do escopo:** mudar comportamento; quebrar `render` e a CLI (P03); store assíncrono (P04); mover pastas ou criar
pacote (depois do fim da 0.x); publicar o núcleo no npm.

**Seria um fracasso:** uma correção da 0.x sumir no caminho; tipos escritos com `any` só para o verificador calar; a
CLI ficar perceptivelmente mais lenta.

## Desenho

### 1. Fronteira pública

`scripts/lib/index` reexporta, por nome, o que o código de produção de `apps/gui/server` usa hoje (63 funções
e constantes de 30 módulos), agrupado por assunto: base e store, modelo, consulta e visões, desenho, plano, scan,
documentação. Nada de `export *`: acrescentar um nome é uma decisão visível no diff.

- O lint (`noRestrictedImports`) proíbe `apps/gui/**` de importar outro caminho de `scripts/`. Exceções: testes
  (`*.test.*`, `e2e/`, `test-bases`) e `eval/`, que usa também o `gen-ask`.
- Os testes do front que leem o texto de `registry` e `render` passam a importar o valor pela fronteira, onde ele já é
  exportado, ou leem o caminho novo.
- A CLI continua importando os módulos direto: ela é do núcleo, e carregar só o necessário importa para o tempo dela.
- A fronteira é o ponto de partida da API v1 (P17), não a própria API: ainda pode mudar entre versões alfa.

### 2. Como roda

- **Arquivos:** `scripts/lib/**/*.mjs` viram `.ts`. `scripts/package.json` com `{ "type": "module" }` diz ao Node que são
  módulos ES; sem ele, o Node avisa e relê cada arquivo. `scripts/vendor/package.json` declara `"type": "commonjs"`,
  porque o ELK é CommonJS.
- **CLI:** o conteúdo de `scripts/archlens.mjs` vai para `scripts/cli.ts`. `scripts/archlens.mjs` continua existindo, com
  poucas linhas: liga o cache de compilação (`module.enableCompileCache()`) e importa a CLI. Os lançadores, os testes e a
  documentação seguem chamando o mesmo arquivo. Quem o chama direto num Node antigo recebe a mesma mensagem do lançador.
- **Cache:** fica na pasta temporária padrão do Node; `NODE_DISABLE_COMPILE_CACHE=1` desliga. Se não puder gravar, o
  comando roda igual, só mais devagar.
- **Ferramentas do repositório** (`scripts/*.mjs` como `release` e `forward-merge`) continuam `.mjs`.

### 3. Tipos

- **Formatos gravados** (modelo, delta, plano, visão): a fonte continua sendo `scripts/gen-schemas.mjs`, que gera os JSON
  Schemas a partir do registro. Os tipos são gerados dos schemas com `json-schema-to-typescript` (só desenvolvimento),
  num arquivo versionado. `npm run check-schemas` passa a conferir os dois.
- **Formatos internos** (modelo normalizado, resultado de `buildView` e `viewData`, contexto da visão, operações e
  contrato do store): escritos à mão, perto do módulo que os produz, e exportados pela fronteira.
- **Vocabulário** (tipos de elemento, de relação, status): derivado das constantes do registro (`as const`).
- **`tsconfig.json` na raiz:** estrito, `noEmit`, `module: nodenext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`,
  `allowImportingTsExtensions`. `typescript` e `@types/node` entram como dependências de desenvolvimento da raiz.
- **Catraca:** no PR da renomeação, cada arquivo ainda sem tipos recebe `// @ts-nocheck`. Um teste guarda a lista desses
  arquivos, que só pode diminuir. No fim ela está vazia, e o teste passa a proibir o comentário.
- **`any`** só com um comentário que diga por quê. Entrada externa (JSON lido, resposta do gbrain) chega como `unknown` e
  ganha tipo na validação que já existe.
- O `tsc` roda no job `Lint e derivados`, para não criar um check obrigatório novo.

### 4. Node 22.18

- `engines`, os dois lançadores e as mensagens passam a exigir 22.18. O lançador precisa comparar também a versão
  menor: hoje só olha a maior. No Node 23, só serve do 23.6 em diante, porque antes disso ele não roda `.ts` sozinho.
- O CI da `next` testa **22.18 (exato, com o rótulo "Node 22"), 24 e 26**. O 20 sai, porque o archlens deixa de rodar
  nele; o 26 entra por ser a versão com suporte ativo.
- **O dono ajusta a regra da `next` antes do merge desse PR:** troca os dois checks `(Node 20)` por `(Node 26)`. Sem isso,
  todo PR da `next` espera para sempre por um check que não existe. As regras de `main` e `develop-v2` ficam como estão até a 1.0.0.

- **Cache próprio nas linhas 22 e 23** (acrescentado na execução, em 2026-12-26): elas não guardam o código sem tipos, e a CLI
  ficaria duas a três vezes mais lenta. `scripts/ts-cache.mjs` cobre a falta; é débito registrado, a pagar com a
  [migração para o Node 24](2026-12-26-node-24-tech-debt.md).

### 5. Convivência com a 0.x

- Antes do PR da renomeação, a `next` recebe o forward-merge do que estiver pendente.
- A renomeação e a troca dos caminhos de import vão num commit sem mudança de lógica; tipos vêm em PRs seguintes.
- **Arquivo novo criado na 0.x** chega como `.mjs`. Um teste recusa `.mjs` em `scripts/lib`, e o `npm run ci` do
  forward-merge mostra o que renomear.
- **Correção em `scripts/archlens.mjs`** é o ponto fraco: como o arquivo continua existindo, o git não a leva para
  `cli.ts` e acusa conflito. É visível, nunca silencioso, e se porta à mão. `CONTRIBUTING.md` explica como.
- Quanto mais tipos, mais conflitos em linhas alteradas nos dois lados. É aceitável porque a 0.x só recebe correções. Os
  módulos que ela mais altera (`render`, `layout`) ficam entre os últimos.

### 6. O que mais quebra com a troca de extensão

- **Benchmark:** o do PR mede também a versão base, que ainda tem `.mjs`. `bench/` procura o `.ts` e, se não houver, o
  `.mjs`.
- **Geradores e verificações** (`gen-ask`, `gen-schemas`, `gen-cli-doc`, `compat-v0`) e a documentação que cita caminhos.
- **`vendor-markdown-it`, `vendor-elk`:** sem mudança.

## Entregas

Um PR para a `next` por linha, cada um com a suíte verde:

| # | PR | Conteúdo |
|---|---|---|
| 1 | Node 22.18 | lançadores, `engines`, CI, documentação; o dono ajusta a regra da `next` |
| 2 | Fronteira | `scripts/lib/index`, GUI migrada, regra de lint |
| 3 | Renomeação | `.mjs` para `.ts`, entrada fina da CLI, `tsconfig`, catraca |
| 4 | Tipos: formatos e modelo | tipos gerados, `registry`, `model`, `validate`, `canonical*`, `sources`, `raw-tree`, `migrate`, `match` |
| 5 | Tipos: consulta | `query*`, `view-*`, `suggest`, `explain` |
| 6 | Tipos: store e plano | `store/`, `merge*`, `api`, `apply-flow`, `plan-report` |
| 7 | Tipos: scan | `scan/` |
| 8 | Tipos: desenho | `render`, `layout`, `sketch`, `icons`, `build`, `preview`, `doc`, `node-doc`, `deliver` |
| 9 | Tipos: CLI | `cli.ts` |
| 10 | Servidor da GUI | renomear e tipar `apps/gui/server` (33 arquivos, ~4.300 linhas) |

Os PRs 1 a 3 formam o primeiro plano de implementação. Os tipos (4 a 9) formam o segundo, e o servidor da GUI (10), o
terceiro, escritos quando chegar a vez deles. O P04 pode começar depois do PR 6.

## Critérios de aceite

- `tsc --noEmit` estrito passa no núcleo, na CLI e no servidor da GUI, no CI, sem nenhum `@ts-nocheck`.
- Um import profundo de `scripts/lib/` no código de produção da GUI reprova o lint.
- `npm run examples` e `npm run ask` não alteram arquivos versionados, em todos os PRs.
- Os testes não perdem casos; só mudam caminhos de import.
- Os gestos da CLI no benchmark ficam dentro do limite atual (25%) no PR da renomeação.
- No PR 3 e no fim: `claude plugin install` numa configuração descartável, seguido de uma consulta de verdade pelo
  `bin/archlens` instalado, no Node 22.18.
- Com Node 20 ou 22.17, o lançador recusa e diz qual versão instalar.
- Um forward-merge de ensaio, com uma correção num módulo renomeado, chega ao `.ts` sem trabalho manual.

## Consequência para o SaaS (D6)

O pacote privado não poderá instalar o núcleo em `.ts` a partir do npm, porque o Node recusa. Quando houver publicação,
o pacote sai compilado para JavaScript com os `.d.ts`; o repositório e o plugin continuam rodando o fonte. A fronteira
deste projeto é o que esse pacote exportará.

## archlens-ask e GUI

archlens-ask: nenhuma mudança de conteúdo; `npm run check-ask` tem de passar sem regenerar nada. GUI: muda de onde ela
importa, não o que mostra; `npm run gui:test` e `prompt:check` em todos os PRs, e o e2e nos PRs 2, 3, 8 e 10.

## Deixado para quem implementar

A divisão exata dos grupos de tipos, os nomes dos tipos, onde fica o arquivo gerado e a ordem interna dos commits,
desde que a renomeação fique separada de mudança de lógica.
