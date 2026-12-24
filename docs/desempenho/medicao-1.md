# Medição de desempenho 1 (P05, ciclo 1)

## Resumo

| Faixa | O que funciona | O que falha | O que é lento |
|---|---|---|---|
| **Pequena** (50 sistemas) | Tudo termina. Busca, uma unidade, intersecção e contexto de um sistema comum em menos de 1 s | Nada | Abrir a GUI: 56,8 s (json) e 78,1 s (markdown). Editar e aplicar: 73,0 s (json) e 91,6 s (markdown). Matriz de impacto: cerca de 2 min. Contexto de um sistema central, pouco acima de 2 s |
| **Média** (200 sistemas) | Busca, uma unidade, intersecção e contexto de um sistema comum em menos de 1 s | Panorama (e com ele a abertura da GUI), matriz de impacto e os diagramas depois de aplicar uma edição | Aplicar pela CLI: 110,3 s (json) e 126,9 s (markdown). Contexto de um sistema central: 7,54 s (json) e 8,21 s (markdown) |
| **Grande** (1 000 sistemas) | Busca. Com json, também a intersecção e o contexto de um sistema comum, perto do limite de 2 s | O mesmo da média, mais o contexto de um sistema central e o próprio aplicar, que não chegou ao fim. A matriz esgota a memória e matou o processo do benchmark que hospedava o servidor | Uma unidade: 3,23 s (json) e 10,2 s (markdown). Visão ArchiMate de uma unidade: 10,3 s (json) e 22,4 s (markdown). Com markdown, toda visão que funciona leva mais de 5 s no navegador |

- **O pior problema é o panorama** (a paisagem inteira). A GUI abre nele: nas faixas média e grande a primeira tela
  não chega a mostrar um diagrama.
- **Os recortes C4 seguram bem até a faixa média.** Olhar uma unidade ou a intersecção de duas, o uso real numa empresa
  grande, cabe no orçamento de 2 s nas faixas pequena e média. A visão ArchiMate de uma unidade já passa dele na média.
- **Na faixa grande esse uso já não cabe.** Uma unidade leva 3,23 s (json) e 10,2 s (markdown). A intersecção
  cabe com json (1,82 s), mas leva 5,18 s com markdown.
- **Aplicar uma edição na faixa média grava a base, mas não atualiza os diagramas** (item 2 da entrada do ciclo 2).

## Como ler

- **Orçamento:** o tempo máximo aceito para o gesto. Vale para o nível 2 quando ele mediu o gesto.
- **Nível 1:** o servidor, sem navegador. **Nível 2:** da ação na GUI até o diagrama aparecer no Chromium.
- **¹** O orçamento desse gesto é julgado no nível 2; a situação do nível 1 é só informativa e
  não entra na contagem de estouros abaixo.
- `aplicacao-unidade`, `buscar`, `editar-aplicar`, `matriz-central` e `paisagem` só existem no nível 1. O `abrir` do nível 2 inclui a
  visão inicial da GUI, que é a paisagem inteira; o do nível 1 é só o servidor e o catálogo.
- **Frio** é o primeiro cálculo da visão; **quente**, a mesma visão já no cache. Os valores são medianas. O nível 2
  só mede o frio, e gestos sem cache de visão não têm quente ("—").
- **Falhou é pior que estourou.** Um estouro entrega o resultado tarde; uma falha não entrega. A contagem de estouros que
  o benchmark imprime **não inclui as falhas**, por isso a média parece melhor que a pequena se só ela for lida:

| Faixa | Estouros de orçamento | Falhas (gestos, CLI e concorrência) |
|---|---|---|
| Pequena | 8 | 0 |
| Média | 4 | 12 |
| Grande | 8 | 20 |

A contagem soma os dois conectores e os dois níveis.

## Máquina, data e método

- **Máquina:** Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz, 15,5 GB de memória, Linux 6.18.58.1-microsoft-standard-WSL2, Node v22.23.2.
- **Repetições:** 3 medidas, mais 1 de aquecimento no nível 1 e na CLI. Com 3 amostras, o p95 dos JSON é o maior valor.
- **Limites:** 10 min por rodada; no nível 2, 300 s fixos por espera; na concorrência, 20 min para o teste todo.
- **Bases:** sintéticas, com semente fixa. Os dois conectores guardam o mesmo modelo, mas o devolvem **em ordem
  diferente**: json na ordem em que foi gravado, markdown em ordem alfabética de id (conferido à parte na pequena). A
  diferença entre as colunas json e markdown pode vir da leitura ou dessa ordem.

| Faixa | Sistemas | Elementos | Relações | Medida em (UTC) | Commit | Dados |
|---|---|---|---|---|---|---|
| Pequena | 50 | 746 | 921 | 2026-12-11 | `d081849` | [medicao-1-pequena.json](medicao-1-pequena.json) |
| Média | 200 | 2 848 | 3 504 | 2026-12-15 | `0cd43fd` | [medicao-1-media.json](medicao-1-media.json) |
| Grande | 1 000 | 14 053 | 17 499 | 2026-12-15 | `74eccb3` | [medicao-1-grande.json](medicao-1-grande.json) |

Os sistemas são os da faixa; a base tem mais 3, os centrais compartilhados.

**A pequena foi medida com uma versão anterior do benchmark**, antes de cada gesto rodar num processo próprio. A média e a
grande usam a versão nova (`74eccb3` e `0cd43fd` só diferem em documentação). O produto medido é o mesmo nos três.
A repetição da pequena com a versão nova foi cortada por um desligamento da máquina. No que ela cobriu (todo o json e o
nível 1 do markdown até a paisagem), os gestos acima de 2 s variaram no máximo 9,4%; os abaixo de 1 s, até
116 ms. **Os tempos da pequena abaixo de 1 s não são estritamente comparáveis** com os das outras faixas.

**Conferências à parte.** Em 2026-12-23, na mesma máquina e com o mesmo código do produto, foram feitas execuções curtas para
explicar resultados. Não estão nos JSON, não seguem o método acima e aparecem marcadas com "à parte".

## Faixa pequena

### Nível 1: servidor

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | 43 ms | — | ok ¹ | 200 ms | — | ok ¹ |
| `buscar` | 300 ms | 11 ms | — | ok | 10 ms | — | ok |
| `visao-comum` | 2,00 s | 59 ms | 5 ms | ok ¹ | 28 ms | 5 ms | ok ¹ |
| `visao-central` | 2,00 s | 1,98 s | 8 ms | ok ¹ | 2,02 s | 8 ms | **estourou** ¹ |
| `unidade` | 2,00 s | 223 ms | 8 ms | ok ¹ | 155 ms | 7 ms | ok ¹ |
| `aplicacao-unidade` | 2,00 s | 729 ms | 21 ms | ok | 703 ms | 16 ms | ok |
| `interseccao` | 2,00 s | 100 ms | 5 ms | ok ¹ | 55 ms | 5 ms | ok ¹ |
| `paisagem` | 2,00 s | 53,7 s | 16 ms | **estourou** | 74,9 s | 20 ms | **estourou** |
| `matriz-central` | — | 123,6 s | 38 ms | sem orçamento | 136,9 s | 41 ms | sem orçamento |
| `editar-aplicar` | 2,00 s | 73,0 s | — | **estourou** | 91,6 s | — | **estourou** |

### Nível 2: navegador

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | 56,8 s | — | **estourou** | 78,1 s | — | **estourou** |
| `visao-comum` | 2,00 s | 202 ms | — | ok | 197 ms | — | ok |
| `visao-central` | 2,00 s | 2,36 s | — | **estourou** | 2,26 s | — | **estourou** |
| `unidade` | 2,00 s | 397 ms | — | ok | 381 ms | — | ok |
| `interseccao` | 2,00 s | 226 ms | — | ok | 207 ms | — | ok |

## Faixa média

### Nível 1: servidor

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | 139 ms | — | ok | 730 ms | — | ok |
| `buscar` | 300 ms | 31 ms | — | ok | 34 ms | — | ok |
| `visao-comum` | 2,00 s | 68 ms | 6 ms | ok ¹ | 77 ms | 6 ms | ok ¹ |
| `visao-central` | 2,00 s | 7,04 s | 13 ms | **estourou** ¹ | 7,83 s | 13 ms | **estourou** ¹ |
| `unidade` | 2,00 s | 425 ms | 10 ms | ok ¹ | 472 ms | 10 ms | ok ¹ |
| `aplicacao-unidade` | 2,00 s | 2,24 s | 33 ms | **estourou** | 2,90 s | 31 ms | **estourou** |
| `interseccao` | 2,00 s | 112 ms | 5 ms | ok ¹ | 106 ms | 5 ms | ok ¹ |
| `paisagem` | 2,00 s | — | — | **FALHOU:** HTTP 500 | — | — | **FALHOU:** HTTP 500 |
| `matriz-central` | — | — | — | **FALHOU:** mais de 10 min | — | — | **FALHOU:** mais de 10 min |
| `editar-aplicar` | 2,00 s | — | — | **FALHOU:** diagramas não regenerados | — | — | **FALHOU:** diagramas não regenerados |

### Nível 2: navegador

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | — | — | **FALHOU:** sem diagrama em 300 s | — | — | **FALHOU:** sem diagrama em 300 s |
| `visao-comum` | 2,00 s | 321 ms | — | ok | 368 ms | — | ok |
| `visao-central` | 2,00 s | 7,54 s | — | **estourou** | 8,21 s | — | **estourou** |
| `unidade` | 2,00 s | 766 ms | — | ok | 856 ms | — | ok |
| `interseccao` | 2,00 s | 398 ms | — | ok | 369 ms | — | ok |

## Faixa grande

### Nível 1: servidor

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | 1,16 s | — | **estourou** | 5,26 s | — | **estourou** |
| `buscar` | 300 ms | 135 ms | — | ok | 148 ms | — | ok |
| `visao-comum` | 2,00 s | 100 ms | 6 ms | ok ¹ | 127 ms | 6 ms | ok ¹ |
| `visao-central` | 2,00 s | — | — | **FALHOU:** HTTP 500 | — | — | **FALHOU:** HTTP 500 |
| `unidade` | 2,00 s | 1,07 s | 18 ms | ok ¹ | 1,16 s | 18 ms | ok ¹ |
| `aplicacao-unidade` | 2,00 s | 10,3 s | 75 ms | **estourou** | 22,4 s | 85 ms | **estourou** |
| `interseccao` | 2,00 s | 133 ms | 6 ms | ok ¹ | 162 ms | 6 ms | ok ¹ |
| `paisagem` | — | — | — | **FALHOU:** mais de 10 min | — | — | **FALHOU:** mais de 10 min |
| `matriz-central` | — | — | — | **FALHOU:** memória esgotada | — | — | **FALHOU:** memória esgotada |
| `editar-aplicar` | 2,00 s | — | — | **FALHOU:** conexão encerrada | — | — | **FALHOU:** mais de 10 min |

### Nível 2: navegador

| Gesto | Orçamento | json frio | json quente | json situação | markdown frio | markdown quente | markdown situação |
|---|---|---|---|---|---|---|---|
| `abrir` | 1,00 s | — | — | **FALHOU:** sem diagrama em 300 s | — | — | **FALHOU:** sem diagrama em 300 s |
| `visao-comum` | 2,00 s | 1,95 s | — | ok | 5,29 s | — | **estourou** |
| `visao-central` | 2,00 s | — | — | **FALHOU:** sem diagrama em 300 s | — | — | **FALHOU:** sem diagrama em 300 s |
| `unidade` | 2,00 s | 3,23 s | — | **estourou** | 10,2 s | — | **estourou** |
| `interseccao` | 2,00 s | 1,82 s | — | ok | 5,18 s | — | **estourou** |

Na grande, `paisagem` e `matriz-central` não têm orçamento: precisavam só terminar sem erro. Nenhuma das duas terminou.

## Passos de editar e aplicar

Só a faixa pequena terminou. Medianas do nível 1:

| Conector | Conferir | Gravar | Regenerar diagramas | Total |
|---|---|---|---|---|
| json | 80 ms | 103 ms | 40,4 s | 73,0 s |
| markdown | 396 ms | 945 ms | 61,4 s | 91,6 s |

**Os passos não somam o total, e a coluna dos diagramas está subestimada.** O cliente do teste roda no mesmo processo do
servidor e só vê o início do passo quando o servidor para de calcular. Com o servidor noutro processo (à parte, json), os
diagramas levaram 71,1 s de um total de 74,2 s, e gerar o `ARCHITECTURE.md`, que o benchmark não separa, 2,5 s.

Na faixa média, à parte e com json, a mesma edição levou 231 s:

| Etapa | Duração | Resultado |
|---|---|---|
| Replanejar, conferir e gravar | 1,4 s | base gravada |
| Gerar o `ARCHITECTURE.md` | 99,4 s | gerado |
| Regenerar os diagramas | 129,8 s | falhou: "os diagramas não foram regenerados (erro inesperado); a base foi gravada" |

## Concorrência (só na grande)

**A latência sob carga não foi medida.** O teste pede a paisagem inteira e, enquanto ela é calculada, pedidos leves. Nos
dois conectores ele foi morto no limite de 20 min, e os tempos por pedido se perderam com o processo. Não há número a
tirar daqui, nem a favor nem contra.

## CLI

Sem orçamento neste ciclo. `resolve` e `render` usam a paisagem; `build` gera todas as visões salvas.

| Comando | Pequena json | Pequena markdown | Média json | Média markdown | Grande json | Grande markdown |
|---|---|---|---|---|---|---|
| `validate` | 336 ms | 629 ms | 406 ms | 1,23 s | 671 ms | 4,17 s |
| `resolve` | 361 ms | 633 ms | 404 ms | 1,25 s | 801 ms | 4,56 s |
| `render` | 51,6 s | 68,8 s | **FALHOU:** saída 1 (pilha do ELK) | **FALHOU:** saída 1 (pilha do ELK) | **FALHOU:** mais de 10 min | **FALHOU:** mais de 10 min |
| `build` | 64,9 s | 84,8 s | **FALHOU:** saída 1 (pilha do ELK) | **FALHOU:** saída 1 (pilha do ELK) | **FALHOU:** mais de 10 min | **FALHOU:** mais de 10 min |
| `plan` | 505 ms | 903 ms | 849 ms | 2,04 s | 2,78 s | 8,96 s |
| `apply` | 2,74 s | 5,14 s | 110,3 s | 126,9 s | **FALHOU:** mais de 10 min | **FALHOU:** mais de 10 min |

## Entrada do ciclo 2

Falhas primeiro, depois estouros. Entre as falhas pesam a menor faixa em que ocorrem e o quanto o gesto é comum.
**Confirmada** = vista no log, no código ou numa conferência à parte. **Hipótese** = coerente com os dados, não provada.

### Falhas

1. **Panorama e abertura da GUI (média e grande).**
   - *Evidência:* na média a rota responde HTTP 500; na grande passa de 10 min. No nível 2, `abrir` não mostra diagrama
     em 300 s em nenhuma das duas. `render` e `build` da CLI falham igual. Na pequena funciona, mas `abrir` leva 56,8 s (json) e 78,1 s (markdown) contra 1 s.
   - *Causa na média, confirmada:* o layout (ELK) estoura a pilha, com `RangeError: Maximum call stack size exceeded` em
     `scripts/vendor/elk.bundled.js`. A GUI abre na primeira paisagem salva (`apps/gui/web/src/pick.ts`).
   - *Causa na grande, hipótese:* o mesmo layout, que não chegou ao fim. O log não mostra onde parou.
2. **Editar e aplicar (média e grande; estouro na pequena).**
   - *Média, confirmada nos dois conectores:* a base é gravada e só os diagramas falham. O benchmark recebeu o resultado
     final e o fim da gravação; faltou só o fim da etapa dos diagramas, que o servidor omite quando a geração falha
     (`apps/gui/server/plan/routes.mjs`). A mensagem exata, acima, só foi vista com json. Uma exceção no
     layout de uma visão derruba a página inteira (`renderViews`, em `scripts/lib/build.mjs`), então nenhum diagrama
     salvo é atualizado.
   - *Média, hipótese forte:* a exceção é a do item 1. O servidor não registra o erro original; `build` da CLI, na
     mesma base, falha com ela.
   - *Grande com json:* a conexão caiu ("terminated"). Hipótese: o limite de 300 s sem dados do cliente HTTP do Node, não
     o servidor. Pela mensagem, a resposta já tinha começado, o que só ocorre depois de conferir o plano. Não se
     sabe se a base foi gravada.
   - *Grande com markdown:* passou de 10 min; também não se sabe em que etapa.
   - *Grande, hipótese:* nos dois conectores, o aplicar fica preso em gerar o `ARCHITECTURE.md`, como no item 5. A GUI
     usa a mesma função que a CLI, antes dos diagramas.
   - *Pequena:* 73,0 s (json) e 91,6 s (markdown) contra 2 s, quase tudo em regenerar os diagramas salvos.
3. **Matriz de impacto de um sistema central (média e grande).**
   - *Evidência:* 123,6 s (json) e 136,9 s (markdown) na pequena; mais de 10 min na média; na grande, o Node esgota
     o limite de ~4 GB e morre. O processo que morreu foi o do benchmark, que hospedava o servidor. A GUI também calcula
     as visões no processo do servidor, então o mesmo pedido deve derrubá-la para todos (inferido).
   - *Causa, hipótese:* o layout ou o desenho, não a consulta. À parte, com json, resolver a visão levou 0,1 s na média (1 271 nós)
     e 3,8 s na grande (6 423 nós).
4. **Contexto de um sistema central (grande; estouro nas outras).**
   - *Evidência:* HTTP 500 na grande e nenhum diagrama em 300 s no navegador. No nível 2, 7,54 s (json) e 8,21 s (markdown) na média e 2,36 s (json) e 2,26 s (markdown) na pequena, contra 2 s.
   - *Causa na grande, confirmada:* o mesmo estouro de pilha do ELK, no log.
5. **Aplicar pela CLI (grande; lento na média).**
   - *Evidência:* mais de 10 min na grande; 110,3 s (json) e 126,9 s (markdown) na média. Esse comando não gera diagramas.
   - *Causa na média, confirmada (perfil à parte, json):* gerar o `ARCHITECTURE.md`. O documento resolve uma visão por aplicação
     (`scripts/lib/doc.mjs`), e cada uma ordena os nós com `indexOf` na lista inteira de elementos
     (`scripts/lib/query-archimate.mjs`): 95 s dos cerca de 108 s. O item 2 paga o mesmo custo.
   - *Causa na grande, hipótese:* a mesma.
6. **Concorrência na grande.** O teste não terminou; ver acima. *Hipótese:* o layout prende o servidor
   enquanto calcula; o atraso visto nos passos de editar e aplicar aponta para isso.

### Estouros

7. **Aplicação de uma unidade (média e grande).** 10,3 s (json) e 22,4 s (markdown) na grande; 2,24 s (json) e 2,90 s (markdown) na
   média, contra 2 s. *Hipótese:* o layout, que testa mais de um estilo por visão (`scripts/lib/layout.mjs`).
   O markdown leva mais que o dobro do json na grande, sem causa provada. *Hipóteses:* a ordem dos elementos, que
   mudaria o trabalho do layout (item 10), e a releitura da base durante o cálculo (item 8).
8. **Visões recortadas no navegador (grande).** A maior parte da espera está fora do cálculo da visão:

| Gesto | json: servidor | json: navegador | json: diferença | markdown: servidor | markdown: navegador | markdown: diferença |
|---|---|---|---|---|---|---|
| `visao-comum` | 100 ms | 1,95 s | 1,85 s | 127 ms | 5,29 s | 5,17 s |
| `unidade` | 1,07 s | 3,23 s | 2,16 s | 1,16 s | 10,2 s | 9,07 s |
| `interseccao` | 133 ms | 1,82 s | 1,69 s | 162 ms | 5,18 s | 5,02 s |

   - *Hipótese para o markdown:* a releitura da base. O servidor a relê inteira a cada 5 s na thread que atende os pedidos
     (`apps/gui/server/bases.mjs`, confirmado no código); à parte, cada leitura levou cerca de 4,2 s com markdown e 0,4 s com json.
     Apoia a hipótese uma das três amostras de `unidade` no nível 1 com markdown: 4 720 ms, contra 1 060 e 1 163 ms
     nas outras.
   - *Hipótese para o json:* a própria interface, que lista 14 mil elementos. A releitura é curta demais para explicar a diferença.
9. **Abrir a base no servidor (grande).** 1,16 s (json) e 5,26 s (markdown) contra 1 s, sem contar o diagrama. *Hipótese:* a
   leitura da base domina no markdown (os 4,2 s acima).
10. **Panorama mais lento com markdown (pequena).** A `paisagem` leva 40% a mais que com json, e o `render` da CLI, 33%. A
    leitura não explica: a CLI lê a base uma vez, e `resolve`, que também lê e não desenha, só leva 272 ms a mais.
    *Hipótese:* a ordem dos elementos muda o trabalho do layout. O panorama tem os mesmos nós e relações nos dois
    conectores, em ordem diferente (à parte).

## O que não foi medido

- **Latência sob carga** na faixa grande, e concorrência nas outras.
- **Quanto demoraria o que foi cortado.** "Mais de 10 min" é um piso, não uma estimativa.
- **O que a GUI mostra quando o panorama falha.** O teste só viu que o diagrama não apareceu.
- **Editar, aplicar, matriz e aplicação de uma unidade no navegador.** Só há o tempo do servidor.
- **Outras máquinas, sistemas e bases reais.** É uma máquina só, com bases sintéticas; gbrain ficou fora do ciclo.
- **A pequena com a versão atual do benchmark**, por inteiro.

## Prova do job de CI

O PR de demonstração [expersoft/archlens#47](https://github.com/expersoft/archlens/pull/47), fechado sem merge, deixou
cada busca 150 ms mais lenta de propósito. O job `Regressão de desempenho (P05)` acusou `buscar` nas faixas pequena e
média, com json e markdown (de 8 a 24 ms para 157 a 167 ms), confirmou na segunda medição e falhou. Nenhum outro gesto foi
acusado, e o job levou 8 min.
