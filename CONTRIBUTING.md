# Contribuindo com o archlens

Este arquivo é para quem muda o archlens: o fluxo de trabalho, as obrigações de cada PR, o CI e como sair uma versão.
Para usar o archlens, veja o [guia](docs/GUIA.md); para operar a GUI, [docs/GUI.md](docs/GUI.md).

## Fluxo de trabalho

Toda mudança que não é trivial passa por um ciclo de SDD (desenvolvimento guiado por especificação), registrado no
repositório:

1. **Brief**: o problema e o que se quer. Os planos do roadmap de produto já têm o seu em
   [`docs/superpowers/roadmap-produto/`](docs/superpowers/roadmap-produto/README.md).
2. **Spec**: as decisões, as abordagens consideradas e os critérios de aceite, em
   `docs/superpowers/specs/AAAA-MM-DD-<tema>-design.md`, aprovado antes de construir.
3. **Plano**: as tarefas, cada uma com o teste que a prova, em `docs/superpowers/plans/AAAA-MM-DD-<tema>.md`.
4. **Execução**: teste que falha primeiro, depois o código; um commit por passo que se sustenta sozinho.
5. **Revisão**: uma revisão do diff inteiro antes do PR.

Com o plugin [superpowers](https://github.com/obra/superpowers), as skills `brainstorming`, `writing-plans`,
`executing-plans` (ou `subagent-driven-development`) e `requesting-code-review` conduzem esse ciclo. Sem ele, o brief
serve de entrada do mesmo jeito.

**Branch e PR por plano.** Cada plano (ou correção) tem a sua branch, criada a partir da linha certa
(`develop-v2` para correção da 0.x, `next` para todo o resto), e entra por PR. O PR que entrega um plano atualiza o andamento em
[`docs/superpowers/roadmap.md`](docs/superpowers/roadmap.md).

## Levar uma correção da 0.x à v1

Toda mudança que entra na `develop-v2` tem de chegar à `next`. O CI da `next` falha enquanto faltar alguma (job `Correções
da 0.x incorporadas`). Para resolver, a partir de um checkout limpo:

```bash
npm run forward-merge
```

O comando cria a branch `chore/forward-merge-<commit>` a partir da `next`, mescla a `develop-v2`, resolve os arquivos em que
as linhas sempre divergem (versão, manifestos do plugin, archlens-ask e changelog), instala as dependências, roda
`npm run ci` e mostra como enviar. Abra o PR para a `next` e faça o merge com **merge commit**: com *squash* ou *rebase* a
trava continua vermelha. Um PR da `next` que já estava aberto passa com um *re-run* do job.

**Se houver conflito em código**, o comando para e lista os arquivos. É aqui que se refaz à mão uma correção num arquivo que
a v1 partiu ou reescreveu. Resolva, marque com `git add` e conclua (ou desista com `git merge --abort`):

```bash
npm run forward-merge -- --continue
```

A entrada em `## [Não lançado]` da 0.x não vai para o changelog da `next`; ela chega no forward-merge seguinte ao release.

**O núcleo da `next` é TypeScript; o da 0.x, `.mjs`.** O servidor da GUI (`apps/gui/server`) também. O git leva a correção de `scripts/lib/x.mjs` para `scripts/lib/x.ts` sozinho. Use
o comando, não `git merge`: ele aceita arquivos menos parecidos, porque os tipos mudaram muitas linhas. Três casos pedem a mão:

- **Correção numa linha que ganhou tipo:** conflita. Fique com a correção e reponha o tipo.
- **Conflito em `scripts/archlens.mjs`:** na `next` ele é só a entrada. Mantenha a entrada da `next`
  e leve a correção para o arquivo que a [tabela](#onde-foi-parar-cada-arquivo-da-0x) indica.
- **Arquivo novo em `scripts/lib/` ou `apps/gui/server/`:** chega como `.mjs`, e a suíte falha com o comando `git mv` a rodar. Renomeie, troque os imports e dê tipos a ele.

## Como o núcleo roda

`scripts/cli.ts` e `scripts/lib/` são TypeScript que o Node roda direto, sem etapa de compilação: ele só apaga os tipos. Por isso vale
apenas a sintaxe que se apaga (nada de `enum`, `namespace` ou propriedade no construtor; o `tsc` recusa), e o import leva a extensão
`.ts`. O núcleo não tem dependência de execução além do `playwright-core`, opcional.

- **Entrada:** `scripts/archlens.mjs` confere a versão do Node, liga os caches (`scripts/ts-cache.mjs`) e carrega a CLI. No Node 22 e 23
  o cache do código com os tipos já apagados é nosso: é um [débito registrado](docs/superpowers/specs/2026-12-26-node-24-tech-debt.md), que sai com o Node 24.
- **Worker que carrega o núcleo:** crie-o com `execArgv: CORE_WORKER_ARGV`, para ligar os mesmos caches.
- **Tipos em tudo:** `@ts-nocheck`, `@ts-ignore` e `@ts-expect-error` são proibidos no núcleo e no servidor da GUI, e o lint recusa `any` sem o motivo escrito
  (`// biome-ignore lint/suspicious/noExplicitAny: <motivo>`). Mudou só tipos? `npm run same-js` prova que o JavaScript continua o da `next`.
  Os testes dos dois continuam `.mjs`.
- **Só moveu código?** `npm run same-output` prova que as páginas, os layouts e a CLI continuam produzindo o mesmo que na `next` (cerca de um minuto;
  o que difere fica numa pasta temporária que ele informa). `--only views` ou `--only cli` compara uma parte; `--ignore-client` deixa de fora o texto do script do
  diagrama, mas não o que ele faz. É ferramenta de PR: não roda no CI, porque uma mudança de verdade também difere.
- **Tipos dos formatos:** `scripts/lib/formats.ts` é gerado, junto com `schemas/`, por `npm run schemas`. Não o edite.
- **CLI:** `scripts/cli.ts` lê os argumentos, abre a base do jeito que o comando pede e sai com o código dele. Comando novo é um arquivo em
  `scripts/lib/cli/commands/`, registrado no `index.ts` de lá e com a linha dele na ajuda (`scripts/lib/cli/help.ts`). Um erro é `fail(mensagem, código)`,
  que lança; `process.exit` fica só no `cli.ts` e no `serve`.

## Cliente do diagrama

O script que roda dentro da página do diagrama é escrito em módulos TypeScript, em `scripts/lib/render/client/`. `npm run client` os junta em
`scripts/lib/render/client.gen.ts`, um texto só, que vai para toda página. O arquivo gerado é versionado: quem instala não compila nada. Mudou um módulo? Rode
`npm run client`; o `npm run check-client`, também no CI, acusa o esquecimento.

- **Só `main.ts` roda ao carregar.** Os outros módulos exportam funções e um `initX()`; importar um deles não toca na página. De fora da pasta, só `import type`.
- **HTML com dado da base** sai de uma função que recebe a visão e devolve o texto (`cardHtml`, `nodeHtml`, `matrixHtml`...), com `escH` em cada valor, e tem um caso em
  `tests/client-html.test.mjs`, que ataca todos os campos.
- **Testes:** `tests/client-page.test.mjs` abre a página no `jsdom` e a usa. O que depende de tamanho na tela ou de arrastar fica no e2e da GUI.
- **Mensagens com a GUI:** os tipos estão em `scripts/lib/render/messages.ts`, e os dois lados os usam.

## Onde foi parar cada arquivo da 0.x

Para levar uma correção da 0.x à `next`, o que mudou de arquivo está na tabela. No forward-merge, o git avisa que o arquivo antigo "foi apagado"
em um lado e modificado no outro, e deixa o `.mjs` inteiro na pasta. Não o marque com `git add`. Veja a correção (aqui, do `render.mjs`) com
`git diff $(git merge-base origin/next origin/develop-v2) origin/develop-v2 -- scripts/lib/render.mjs`, refaça-a no arquivo novo, rode `git rm scripts/lib/render.mjs`
e só então `npm run forward-merge -- --continue`.

| Na `develop-v2` | Na `next` |
|---|---|
| `render.mjs`, a constante `JS` (o script da página) | `scripts/lib/render/client/`: o módulo com o nome da seção (`zoom`, `card`, `trace`, `drawer`, `matrix`, `play`, `export`, `keys`, `bridge`, `theme`, `views`); depois, `npm run client` |
| `render.mjs`, o resto | `scripts/lib/render/`: `svg.ts` (escape, pontas de linha, textos, marcas), `c4.ts`, `archimate.ts` (e as faixas, `band`, e a moldura dos agrupamentos), `edges.ts`, `legend.ts` (e o glossário e `viewPending`), `view-data.ts`, `styles.ts` (o CSS) e `page.ts` (`renderHtml`, `viewSvg`, `failedNotice` e a CSP). `render.ts` só reexporta |
| `layout.mjs`: `layoutView`, `legibility`, `AM_STYLES`, `AM_ENGINES`, `layoutArchimateStyled`, `layoutQuality` | `scripts/lib/layout.ts` |
| `layout.mjs`, o resto | `scripts/lib/layout/`: `text.ts` (fontes, medidas, quebra de linha e `edgeLabel`), `frames.ts` (`frameChipWidth`, `frameMin`, `frameMargin`), `elk.ts` (o motor), `c4.ts` (e `c4NodeBox`, que o mapa também usa), `map.ts` (o mapa resumido), `archimate-nodes.ts` (caixas, molduras e aninhamento, comuns aos estilos), `archimate-flow.ts`, `archimate-bands.ts`, `archimate-mix.ts` (o estilo `bands-flow`), `grid-router.ts` e `types.ts` |
| `archlens.mjs`, o `case` de um comando | `scripts/lib/cli/commands/<comando>.ts`; a troca de pastas do `migrate`, em `scripts/lib/migrate-base.ts` |
| `archlens.mjs`, a ajuda (`HELP`) | `scripts/lib/cli/help.ts`; depois, `npm run cli-doc` |
| `archlens.mjs`, `main` e a escolha do comando | `scripts/cli.ts` |
| `archlens.mjs`, o resto | `scripts/lib/cli/`: `args.ts`, `files.ts` (ler e gravar arquivos, `loadSpecs`, `openFile`), `base.ts` (abrir, conferir e o que ela mantém em dia), `report.ts` (o que se imprime), `preview.ts` (`--delta`, `--plan` e a seleção de visões), `delivery.ts` (HTML), `plan-flow.ts`, `apply-flow.ts`, `receipts.ts` (gbrain no modo mcp e `afterConvert`) |

Na CLI da `next`, `fail()` (em `scripts/lib/cli/errors.ts`) lança um `CliError` em vez de encerrar o processo. Dentro de um `catch`, troque `fail(e.message)` por `failFrom(e)`, que
repassa o `CliError` com o código dele.

## Obrigações de cada PR

As regras completas estão no [`AGENTS.md`](AGENTS.md). Em resumo:

- **archlens-ask:** avaliar se a mudança toca o que ele copia. Se tocar, `npm run ask` e atualizar à mão
  `INSTRUCTIONS.md`, `RULES.md`, `EXAMPLES.md` e, se for o caso, `eval/perguntas.json`. Se não tocar, escrever
  "archlens-ask: sem impacto" na descrição do PR.
- **GUI:** em mudanças de `render.ts`, `render/`, `query*.ts`, `view-build.ts` ou `store/`, avaliar o impacto e rodar
  `npm run gui:test`; mudou o cliente do diagrama ou o servidor, rodar também `npm --prefix apps/gui run test:e2e`.
  Prompts da GUI desatualizados: `npm --prefix apps/gui run prompt`.
  O código da GUI importa do núcleo só `scripts/lib/index.ts` (o servidor) e `scripts/lib/browser.ts` (a tela, só tipos); o lint recusa os outros módulos.
- **Exemplos são documentação viva:** testes de snapshot leem `tests/fixtures/`, nunca `examples/`. Quem edita um
  exemplo roda `npm run ask`.
- **Referência da CLI:** mudou o texto de ajuda em `scripts/lib/cli/help.ts`? `npm run cli-doc` regenera `docs/cli.md`.
- **Tipos do núcleo e do servidor da GUI:** `npm run typecheck`. Todo arquivo dos dois é verificado, sem exceção (seção acima).
- **Lint como catraca:** não rebaixe regra nova a aviso para um PR passar.
- **Changelog:** o que muda para quem usa entra em `## [Não lançado]` no [`CHANGELOG.md`](CHANGELOG.md), escrito à mão.

Antes de abrir o PR: `npm run ci` (lint, tipos, derivados, links e comandos da documentação e a suíte da raiz) e, se a mudança
toca a GUI, `npm run gui:test`.

## Verificação automática (CI)

Todo PR roda `.github/workflows/ci.yml`: lint (Biome), tipos do núcleo (`typecheck`), derivados em dia (`check-plugin`, `check-ask`, `check-schemas`,
`check-client`, `check-cli-doc`, `prompt:check`), links e comandos da documentação (`check-docs`), `npm audit`, a suíte da raiz e a
suíte e o build da GUI em Node 22.18, 24 e 26, os testes com Chromium (e2e da GUI e checagem visual, com relatório de
cobertura no resumo do job) e os lançadores no Windows.

Em PR para `develop-v2` ou `next`, o job `Regressão de desempenho (P05)` mede a base e o PR (faixas `pequena` e `media`, nível 1, os dois conectores,
3 repetições) com `bench/run.mjs`, compara com `bench/comparar.mjs` e falha se alguma mediana fria piorar mais de 25% (gestos
abaixo de 50 ms nas duas medições não contam). Ficam de fora os gestos que demorariam demais no CI (`paisagem`, `matriz-central`,
`editar-aplicar`, `cli-build` e `concorrencia`) e os de mapa (`paisagem-mapa`, `aplicacao-mapa` e `matriz-mapa`), que na
`pequena` quase só medem a espera fixa do servidor. O `cli-apply` roda só na `pequena`: uma regressão do
`apply` que só aparece em base maior não é pega pelo CI. Os JSON sobem como artefato. Como a medição no runner compartilhado tem ruído, uma regressão
na primeira comparação só falha o job se uma segunda medição (base e PR de novo, `--confirmar`) a confirmar. O job não é
check obrigatório da proteção de branch. O bench importa módulos internos da árvore medida (`scripts/lib/query.ts`,
`scripts/lib/model.ts`, `scripts/lib/store/index.ts`, `apps/gui/server/ask/scripted.ts`, `apps/gui/server/plan/draft.ts` e a assinatura de
`startServer`): um PR que os renomeia ou muda deve esperar gestos ausentes no lado da base do `desempenho`.

Na `next` rodam mais dois jobs: `Correções da 0.x incorporadas` (seção acima) e `Base compatível com a 0.x`, em que a CLI da
`develop-v2` lê uma base gravada pela v1, grava nela e não pode perder nada (`scripts/compat-v0.mjs`).

A integração com um gbrain real (`.github/workflows/gbrain.yml`) roda à mão e uma vez por semana; não bloqueia PR.

**Proteção de branch (Settings → Rules → Rulesets, uma regra por branch, sem exceção para administradores):**

- **Em `main`, `develop-v2` e `next`:** exigir PR; impedir apagar a branch e forçar push; exigir os checks
  `Lint e derivados`, `Núcleo e CLI (Node 22)`, `(Node 24)`, `GUI (Node 22)`, `(Node 24)`,
  `Testes com Chromium (e2e e checagem visual)` e `Lançadores no Windows`.
- **Mais uma versão do Node, conforme a linha:** `Núcleo e CLI (Node 20)` e `GUI (Node 20)` em `main` e `develop-v2`;
  `(Node 26)` dos dois na `next`. A `main` passa a seguir a `next` no dia da 1.0.0.
- **Só na `next`:** exigir também `Correções da 0.x incorporadas` e `Base compatível com a 0.x`.
- **Branch em dia com o destino:** exigir em `develop-v2` e `next`, **não na `main`**. Cada promoção cria na `main` um
  commit de merge que a `develop-v2` não tem; com a exigência, toda promoção ficaria bloqueada.
- **Tipo de merge:** `main` e `next` aceitam só *merge commit*; a `develop-v2` aceita qualquer um.

Renomeou um job do CI? Atualize também a regra: um check exigido que não existe mais bloqueia todos os PRs da branch.

## Medir desempenho

`npm run bench` gera bases sintéticas (faixas `pequena`, `media` e `grande`, de 50 a 1 000 sistemas, nos conectores
`json` e `markdown`), mede os gestos da GUI no servidor (nível 1), a CLI e, com o front construído
(`npm run gui:build`) e o Chromium, os gestos no navegador (nível 2). Grava o resultado em
`bench/resultados/<data>-<commit>.json` (fora do git) e imprime uma tabela com a mediana fria de cada gesto, o orçamento
e o que estourou. Opções principais:

- `--faixa`, `--conector` e `--nivel` (repetíveis) escolhem o que rodar; sem elas, roda tudo;
- `--repeticoes N` (padrão 5) e `--excluir gesto` ou `--excluir faixa:gesto`, só naquela faixa (repetível; nome desconhecido é recusado);
- os gestos `paisagem-mapa`, `aplicacao-mapa` e `matriz-mapa` medem a primeira resposta da visão (o mapa, a lista ou o próprio diagrama,
  o que vier antes; o resultado diz qual em `apareceu`), e `paisagem`, `aplicacao-unidade` e `matriz-central`, a visão completa: se ela não
  cabe, o gesto é erro e diz o que veio. No nível 2, `panorama` e `panorama-completo` fazem a mesma distinção. Numa raiz anterior ao mapa
  resumido, esses gestos saem como `naoMedido`;
- a concorrência mede pedidos leves (meta de 500 ms) enquanto "Desenhar tudo" calcula a paisagem, que leva até 5 min por conector.
  `memoriaMb` é o maior pico de memória do processo do servidor, workers incluídos, e `memoriaGesto` diz em que gesto; `memoriaSem` lista
  os que ficaram fora dele, mortos pelo limite ou com erro. Só contam os pedidos feitos com a paisagem ainda em cálculo;
- `--limite ms` (padrão 10 min): limite de cada rodada, não do gesto. Cada medição do servidor, da concorrência e do
  navegador roda num processo filho, morto com tudo o que abriu (Chromium incluído) quando uma rodada passa do limite,
  mesmo no meio de um render síncrono; cada comando da CLI também é morto. O gesto vira erro (`passou de N ms`) e a
  medição segue no próximo. A concorrência inteira conta como uma rodada com o dobro do limite. O nível 2 usa um limite
  fixo de 300 s por espera. Fora das rodadas (preparar e encerrar), cada trecho tem um limite fixo de 10 min;
- `--raiz DIR` mede outro checkout do archlens; `--out arquivo.json` muda o destino; `--guardar-base DIR` guarda as
  bases geradas para abrir com `archlens serve` (apaga e regrava as bases dentro dessa pasta).

A cada gesto concluído, o que já foi medido é gravado ao lado do resultado, em `<resultado>.parcial.json` (com
`"parcial": true`): se a máquina cair ou a medição for interrompida, ele fica. O arquivo de resultado só é escrito no fim,
quando o parcial é apagado; até lá, um resultado anterior com o mesmo nome continua intacto. O parcial deixado por uma
medição interrompida é guardado com outro nome quando a próxima começa. `bench/comparar.mjs` recusa um resultado parcial
(sai com 2).

Com `--excluir paisagem`, os gestos da CLI rodam numa base sem a paisagem salva e `cli-resolve` e `cli-render` usam a
visão `contexto-comum`; o resultado registra isso em `cli` (`base` e `visao`) de cada execução do nível 1, e as opções da rodada
em `opcoes`. Só compare gestos da CLI de rodadas com a mesma variante.

No nível 2, `abrir` vai do endereço até a página inicial utilizável (título, colunas e "Panorama da empresa" clicável),
com o servidor no ar; `panorama` e `panorama-completo` vão do clique até a primeira resposta e até o diagrama completo;
`arvore-abrir` abre a pasta "Sistemas" e `arvore-filtrar` vai da última tecla até a lista. O panorama da empresa numa base
real é a paisagem inteira; por isso não há `paisagem` à parte no nível 2 (o gesto `paisagem` e `--excluir paisagem` valem
para o nível 1 e a CLI). Numa raiz sem página inicial ou sem árvore, os gestos que dependem delas saem como `naoMedido`;
o `abrir` de lá vai até a primeira coisa útil e não se compara com o de agora.

Por exemplo, `node bench/run.mjs --faixa pequena --nivel 1 --repeticoes 1`. A faixa `pequena` leva minutos; a `grande` é a
mais longa.

## Publicar uma versão

A versão do plugin e a do chart do Helm vêm do `package.json`; nunca as edite à mão em `.claude-plugin/*.json` nem no `Chart.yaml` (o `npm version` regrava os três
arquivos, e um teste recusa os que estiverem fora de sincronia). O Claude Code guarda o plugin instalado por versão: só chega
a quem usa o que sai numa versão nova.

1. **Escreva o changelog.** A seção `## [Não lançado]` do `CHANGELOG.md` precisa dizer o que muda; vazia, o release é
   recusado.
2. **Prepare a versão.** No GitHub, Actions → **Preparar versão** → *Run workflow*: escolha o tipo (`patch`, `minor`,
   `major`) e a branch (`develop-v2`). O workflow sobe a versão, regrava os manifestos do plugin, regenera o
   archlens-ask, fecha a seção do changelog com a data, roda `npm run ci` e abre o PR `chore/release-<versão>`, disparando
   o CI nele.
3. **Revise e faça o merge** do PR de release em `develop-v2`. Antes, se tiver o Claude Code à mão, `claude plugin validate .`
   no checkout da branch do release confere a estrutura do plugin (o CI só confere a sincronia das versões).
4. **Promova para a `main`** com um PR `develop-v2` → `main`. É esse passo que entrega a versão a quem instala pelo
   marketplace. No merge, o workflow **Tag e release** cria a tag `v<versão>` e o release do GitHub com as notas do
   changelog. Em seguida ele envia a imagem do servidor a `ghcr.io/expersoft/archlens`, com a versão e, se for estável, `latest`.
   Por fim, põe no release o `archlens-compose.tar.gz` e envia o chart do Helm a `oci://ghcr.io/expersoft/charts/archlens`, com a mesma versão. Se só um desses envios falhar, "Re-run failed jobs" o refaz sem mexer no
   resto. Não refaça o envio de uma versão antiga: ele devolveria `latest` a ela.

**Na primeira versão, uma vez só:** os pacotes da imagem (`archlens`) e do chart (`charts/archlens`) nascem privados. Quem administra a organização abre
Packages, escolhe cada um e, em Package settings → Change visibility, o torna público.

Recusas, todas antes de mexer em qualquer arquivo: árvore suja, versão atual ainda sem tag (promova-a antes de preparar
outra), tag da nova versão já existente e changelog vazio. Pré-versões (`premajor`, `preminor`, `prerelease`, com
`--preid alpha`) saem só da linha v1, nunca de `develop-v2`.

**Pré-versões da v1.** Rode "Preparar versão" com a branch `next` e o tipo `prerelease` (a primeira é `premajor`). No merge do PR
na `next`, a tag e o pré-lançamento do GitHub saem sozinhos, sem passar pela `main`: quem instala pelo marketplace continua na
0.x. Para experimentar a pré-versão:

```bash
claude plugin marketplace add expersoft/archlens@next
```

**Sem o Actions (plano B).** O mesmo trabalho roda na sua máquina, a partir de um checkout limpo:

```bash
npm run release -- minor          # ou patch / major; imprime a versão nova (os manifestos do plugin ficam staged)
npm run ci
claude plugin validate .
```

Depois crie a branch com a versão impressa, comite tudo e abra o PR para `develop-v2`:

```bash
git switch -c chore/release-<versão>
git add -A && git commit -m "chore(release): versão <versão>"
```

Em seguida, os passos 3 e 4 acima. `npm run test:gbrain` (integração com um gbrain real; precisa do
bun e de rede) é opcional.

**Configuração do repositório que o fluxo precisa.** "Allow GitHub Actions to create and approve pull requests" ligado em
Settings → Actions → General. Se as checagens do CI não aparecerem no PR aberto pelo workflow, crie um token próprio
(segredo `RELEASE_TOKEN`) e use-o no push e no `gh pr create` do `release.yml`. Se o workflow abrir o PR mas não conseguir disparar o CI, ele
termina com um aviso no resumo do job; rode o CI à mão na branch do release (`gh workflow run ci.yml --ref
chore/release-<versão> -f destino=<develop-v2 ou next>` ou Actions → CI → Run workflow). Rodar "Preparar versão" de novo não resolve: ele recusa a branch
que já existe.
