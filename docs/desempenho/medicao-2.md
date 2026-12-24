# Medição de desempenho 2 (P05, ciclo 2)

## Resumo

**O que mudou para quem usa**

- **A GUI abre em qualquer tamanho de empresa.** Antes, nas faixas média e grande, a primeira tela nunca mostrava um diagrama.
  Agora aparece um mapa resumido, com uma caixa por unidade: em 1,01 s na média e 2,19 s na grande (json).
- **Na pequena, o panorama completo sai em 6,77 s**, contra 56,8 s antes (json); em markdown,
  7,69 s contra 78,1 s. O mapa ocupa a tela enquanto isso.
- **Aplicar uma edição termina e atualiza os diagramas nas três faixas.** Na pequena caiu de 73,0 s para
  16,3 s (json). Na média, onde os diagramas falhavam, leva 27,7 s. Na grande, onde o teste não chegava ao fim, leva
  223,1 s (json) e 309,7 s (markdown).
- **Nenhuma visão derrubou nem travou o servidor.** Na medição 1, a matriz de impacto da grande matava o processo. Agora o que é grande demais vira mapa, e um
  cálculo pesado não prende os outros pedidos.
- **Olhar uma unidade na grande com markdown** caiu de 10,2 s para 3,54 s, e a intersecção de duas, de
  5,18 s para 2,07 s.

**O que ficou fora da meta**

- **Gravar uma edição em markdown** leva 2,17 s na pequena, 4,84 s na média e **28,2 s na
  grande**, para uma meta de 2 s. Em json só a grande passa: 3,34 s.
- **Abrir recortes na grande, no navegador:** uma unidade leva 3,74 s (json) e 3,54 s (markdown), e a
  intersecção, 2,13 s e 2,07 s. A meta é 2 s. Com json os dois gestos ficaram mais lentos que no ciclo 1.
- **O contexto de um sistema central na grande não é desenhado:** aparece o mapa.
- **Carregar o catálogo da grande** enquanto algo pesado é calculado leva cerca de 1,6 s, para uma meta de 500 ms. Corrigido depois desta medição:
  [103 ms com json](#2-catálogo-da-grande).
- **O resto passou por menos de 1 s**; em quatro casos, por menos de 20 ms, por causa de uma espera fixa. A lista completa está em
  [O que passou da meta](#o-que-passou-da-meta).

As metas são as aprovadas no design deste ciclo, algumas diferentes das do ciclo 1. Nenhuma foi afrouxada depois de medir.

## Como ler

- **Antes** é a [medição 1](medicao-1.md); **agora**, esta. Mesma máquina, mesmas bases e o mesmo gesto, salvo onde está dito.
- **Nível 1:** o tempo do servidor, sem navegador. **Nível 2:** da ação na GUI até o resultado aparecer no Chromium.
- Os tempos são medianas de 3 medidas do primeiro cálculo (frio). Repetir uma visão já calculada leva menos de 80 ms no servidor, em todas as faixas.
- **Negrito** nas tabelas: passou da meta.
- **"falhou"** (antes): deu erro, não terminou no limite ou não mostrou diagrama; o motivo está na medição 1. Sem tempo de antes, não há ganho a calcular.
- **"não cabe: mapa"**: a visão completa não é tentada, e a GUI mostra o mapa. É o comportamento combinado, não um defeito. O JSON
  registra esses casos como erro, porque o gesto pedia o diagrama completo.
- **"—"** em "antes": o gesto não existia.
- **Os gestos com `-mapa`** medem a primeira coisa que aparece: o mapa, a lista de sistemas ou o próprio diagrama.
- **`abrir` no navegador mudou de sentido:** hoje vai até a primeira coisa útil. O de antes ia até o diagrama completo, e por isso é
  comparado com `abrir-completo`.
- **`editar-gravar`** vai da confirmação até a base gravada; `editar-aplicar` segue até o documento e os diagramas ficarem prontos.

## Faixa pequena (50 sistemas)

### Nível 1: servidor

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 1,00 s | 43 ms | 40 ms | 200 ms | 216 ms |
| `buscar` | 300 ms | 11 ms | 16 ms | 10 ms | 13 ms |
| `visao-comum` | 2,00 s | 59 ms | 63 ms | 28 ms | 55 ms |
| `visao-central` | 2,00 s | 1,98 s | **2,08 s** | 2,02 s | 1,96 s |
| `unidade` | 2,00 s | 223 ms | 269 ms | 155 ms | 217 ms |
| `aplicacao-mapa` | — | — | 838 ms (diagrama) | — | 808 ms (diagrama) |
| `aplicacao-unidade` | 2,00 s | 729 ms | 957 ms | 703 ms | 821 ms |
| `interseccao` | 2,00 s | 100 ms | 141 ms | 55 ms | 106 ms |
| `paisagem-mapa` | 2,00 s | — | **2,01 s (mapa)** | — | **2,01 s (mapa)** |
| `paisagem` | 10,0 s | 53,7 s | 5,66 s | 74,9 s | 4,61 s |
| `matriz-mapa` | 2,00 s | — | **2,02 s (mapa)** | — | **2,02 s (mapa)** |
| `matriz-central` | 20,0 s | 123,6 s | 13,3 s | 136,9 s | 15,9 s |
| `editar-aplicar` | 60,0 s | 73,0 s | 16,3 s | 91,6 s | 20,9 s |
| `editar-gravar` | 2,00 s | — | 334 ms | — | **2,17 s** |

### Nível 2: navegador

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 2,00 s | — | **2,49 s (mapa)** | — | **2,66 s (mapa)** |
| `abrir-completo` | 10,0 s | 56,8 s | 6,77 s | 78,1 s | 7,69 s |
| `visao-comum` | 2,00 s | 202 ms | 275 ms | 197 ms | 287 ms |
| `visao-central` | 2,00 s | 2,36 s | **2,64 s** | 2,26 s | **2,81 s** |
| `unidade` | 2,00 s | 397 ms | 471 ms | 381 ms | 614 ms |
| `interseccao` | 2,00 s | 226 ms | 309 ms | 207 ms | 330 ms |

Uma das três medidas de `abrir-completo` com markdown levou 18,9 s, acima da meta de 10 s; as outras duas, menos de 8 s. A causa não foi apurada.

Os gestos leves ficaram um pouco mais lentos: `unidade` no navegador foi de 397 ms para 471 ms (json) e de
381 ms para 614 ms (markdown). Causa provável: o cálculo agora roda numa thread à parte, com o custo de levar a visão até ela e trazê-la de volta. É o preço de
o servidor não travar.

## Faixa média (200 sistemas)

### Nível 1: servidor

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 1,00 s | 139 ms | 134 ms | 730 ms | 750 ms |
| `buscar` | 300 ms | 31 ms | 29 ms | 34 ms | 33 ms |
| `visao-comum` | 2,00 s | 68 ms | 70 ms | 77 ms | 75 ms |
| `visao-central` | 5,00 s | 7,04 s | 1,67 s | 7,83 s | 1,89 s |
| `unidade` | 2,00 s | 425 ms | 397 ms | 472 ms | 453 ms |
| `aplicacao-mapa` | — | — | 2,01 s (lista) | — | 2,01 s (lista ou diagrama) |
| `aplicacao-unidade` | 2,00 s | 2,24 s | **2,17 s** | 2,90 s | **2,13 s** |
| `interseccao` | 2,00 s | 112 ms | 106 ms | 106 ms | 107 ms |
| `paisagem-mapa` | 2,00 s | — | 43 ms (mapa) | — | 40 ms (mapa) |
| `paisagem` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `matriz-mapa` | 5,00 s | — | 152 ms (mapa) | — | 146 ms (mapa) |
| `matriz-central` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `editar-aplicar` | — | falhou | 27,7 s (1 mapa) | falhou | 39,1 s (1 mapa) |
| `editar-gravar` | 2,00 s | — | 817 ms | — | **4,84 s** |

### Nível 2: navegador

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 2,00 s | — | 1,01 s (mapa) | — | 1,01 s (mapa) |
| `abrir-completo` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `visao-comum` | 2,00 s | 321 ms | 345 ms | 368 ms | 350 ms |
| `visao-central` | 5,00 s | 7,54 s | 2,73 s | 8,21 s | 3,05 s |
| `unidade` | 2,00 s | 766 ms | 886 ms | 856 ms | 1,12 s |
| `interseccao` | 2,00 s | 398 ms | 353 ms | 369 ms | 474 ms |

`aplicacao-mapa` ora traz a lista, ora o diagrama, porque o diagrama completo fica pronto quase junto com o fim da espera de 2 s.

## Faixa grande (1 000 sistemas)

### Nível 1: servidor

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 1,00 s | 1,16 s | **1,20 s** | 5,26 s | **5,49 s** |
| `buscar` | 300 ms | 135 ms | 132 ms | 148 ms | 152 ms |
| `visao-comum` | 2,00 s | 100 ms | 125 ms | 127 ms | 100 ms |
| `visao-central` | 2,00 s | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `unidade` | 2,00 s | 1,07 s | 1,06 s | 1,16 s | 1,05 s |
| `aplicacao-mapa` | 5,00 s | — | 2,01 s (lista) | — | 2,01 s (lista) |
| `aplicacao-unidade` | 15,0 s | 10,3 s | 9,90 s | 22,4 s | 9,47 s |
| `interseccao` | 2,00 s | 133 ms | 155 ms | 162 ms | 137 ms |
| `paisagem-mapa` | 5,00 s | — | 175 ms (mapa) | — | 167 ms (mapa) |
| `paisagem` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `matriz-mapa` | 10,0 s | — | 1,30 s (mapa) | — | 1,62 s (mapa) |
| `matriz-central` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `editar-aplicar` | — | falhou | 223,1 s (2 mapas) | falhou | 309,7 s (2 mapas) |
| `editar-gravar` | 2,00 s | — | **3,34 s** | — | **28,2 s** |

### Nível 2: navegador

| Gesto | Meta | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|---|
| `abrir` | 5,00 s | — | 2,19 s (mapa) | — | 2,58 s (mapa) |
| `abrir-completo` | — | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `visao-comum` | 2,00 s | 1,95 s | 2,00 s | 5,29 s | **2,14 s** |
| `visao-central` | 2,00 s | falhou | não cabe: mapa | falhou | não cabe: mapa |
| `unidade` | 2,00 s | 3,23 s | **3,74 s** | 10,2 s | **3,54 s** |
| `interseccao` | 2,00 s | 1,82 s | **2,13 s** | 5,18 s | **2,07 s** |

## Editar e aplicar, por etapa

| Faixa | Conector | Conferir | Gravar | Diagramas | Resto (documento e releitura) | Total |
|---|---|---|---|---|---|---|
| pequena | json | 223 ms | 111 ms | 14,9 s | 1,03 s | 16,3 s |
| pequena | markdown | 1,18 s | 993 ms | 16,1 s | 2,69 s | 20,9 s |
| média | json | 484 ms | 340 ms | 22,0 s | 4,84 s | 27,7 s |
| média | markdown | 1,93 s | 2,89 s | 23,1 s | 11,1 s | 39,1 s |
| grande | json | 1,82 s | 1,55 s | 124,3 s | 95,4 s | 223,1 s |
| grande | markdown | 13,1 s | 15,1 s | 121,5 s | 160,1 s | 309,7 s |

São medianas de cada etapa; o resto é a diferença até o total. Antes, só a pequena terminava.
Na grande, a base fica gravada bem antes do fim: o que demora é gerar o `ARCHITECTURE.md` e os diagramas.

## Linha de comando

| Comando | Conector | Pequena antes | Pequena agora | Média antes | Média agora | Grande antes | Grande agora |
|---|---|---|---|---|---|---|---|
| `validate` | json | 336 ms | 360 ms | 406 ms | 401 ms | 671 ms | 613 ms |
| `validate` | markdown | 629 ms | 708 ms | 1,23 s | 1,22 s | 4,17 s | 4,26 s |
| `resolve` | json | 361 ms | 368 ms | 404 ms | 432 ms | 801 ms | 708 ms |
| `resolve` | markdown | 633 ms | 785 ms | 1,25 s | 1,21 s | 4,56 s | 4,32 s |
| `render` | json | 51,6 s | 5,72 s | falhou | 524 ms (1 mapa) | falhou | 1,02 s (1 mapa) |
| `render` | markdown | 68,8 s | 9,54 s | falhou | 1,34 s (1 mapa) | falhou | 4,79 s (1 mapa) |
| `build` | json | 64,9 s | 18,5 s | falhou | 29,1 s (1 mapa) | falhou | 229,7 s (2 mapas) |
| `build` | markdown | 84,8 s | 20,6 s | falhou | 30,7 s (1 mapa) | falhou | 311,5 s (2 mapas) |
| `plan` | json | 505 ms | 514 ms | 849 ms | 869 ms | 2,78 s | 2,62 s |
| `plan` | markdown | 903 ms | 1,40 s | 2,04 s | 2,13 s | 8,96 s | 9,17 s |
| `apply` | json | 2,74 s | 892 ms | 110,3 s | 4,47 s | falhou | 90,5 s |
| `apply` | markdown | 5,14 s | 3,08 s | 126,9 s | 9,76 s | falhou | 168,2 s |

- **"Antes" e "agora" não são o mesmo resultado onde há mapa.** O `render` da média e da grande desenha o mapa do panorama, não o panorama; o `build` traz
  todas as visões salvas, com as que não cabem em forma de mapa.
- Só o `apply` da média tem meta, 15 s, e coube: 4,47 s (json) e 9,76 s (markdown).
- `validate`, `resolve` e `plan` não eram alvo do ciclo. O `plan` da pequena com markdown aparece mais lento (903 ms → 1,40 s), sem causa apurada.

## Pedidos enquanto algo pesado é calculado

O teste pede "Desenhar tudo" no panorama e, enquanto ele é calculado, faz pedidos leves. Na medição 1 só foi tentado na grande e não terminou: não há "antes".
Cada célula traz a mediana e o pior caso.

| Pedido | Meta | pequena json | pequena markdown | média json | média markdown | grande json | grande markdown |
|---|---|---|---|---|---|---|---|
| `catalogo` | 500 ms | 10 ms / 74 ms | 12 ms / 88 ms | 71 ms / 138 ms | 78 ms / 150 ms | **1,60 s / 1,91 s** | **1,53 s / 2,20 s** |
| `buscar` | 500 ms | 11 ms / 32 ms | 12 ms / 67 ms | 31 ms / 72 ms | 32 ms / 73 ms | 141 ms / 198 ms | 156 ms / 199 ms |
| `visao-comum` | 500 ms | 34 ms / 575 ms | 40 ms / 739 ms | 37 ms / 657 ms | 42 ms / 634 ms | 68 ms / 946 ms | 74 ms / 829 ms |
| `unidade` | 2,00 s | 227 ms / 445 ms | 242 ms / 551 ms | 315 ms / 789 ms | 349 ms / 772 ms | 995 ms / 1,97 s | 963 ms / 1,80 s |

- **O servidor continua respondendo.** Só o catálogo da grande passa da meta de 500 ms, e passa em todos os 103 pedidos com json e
  105 com markdown. Ele já é lento sem carga (ver [Próximos cortes possíveis](#próximos-cortes-possíveis)).
- **`visao-comum` passou de 500 ms uma vez em cada rodada.** Causa provável: a preparação da thread de cálculo no primeiro pedido.
- **"Desenhar tudo" no panorama:** na pequena saiu em 6,39 s (json) e 7,70 s (markdown). Na média saiu, mas em 282,8 s e
  250,2 s, perto do limite de 5 min. Na grande não saiu: aos 5 min voltou o mapa, com o aviso de tempo.

## Memória

Maior pico do processo do servidor, com as threads de cálculo e o cliente do teste, que roda junto. Entre parênteses, o gesto em que ocorreu. Não foi medida no ciclo 1.

| Faixa | Servidor, json | Servidor, markdown | Navegador, json | Navegador, markdown |
|---|---|---|---|---|
| Pequena | 582 MB (`matriz-mapa`) | 625 MB (`editar-aplicar`) | 376 MB (`abrir-completo`) | 393 MB (`abrir-completo`) |
| Média | 1 536 MB (`concorrencia`) | 1 521 MB (`concorrencia`) | 403 MB (`visao-central`) | 414 MB (`visao-central`) |
| Grande | 2 627 MB (`concorrencia`) | 3 376 MB (`editar-aplicar`) | 545 MB (`visao-comum`) | 1 110 MB (`interseccao`) |

## O que passou da meta

O benchmark conta 21 estouros, pelas medianas. Quando os dois níveis medem o mesmo gesto, vale o navegador.

| Gesto | Onde | Agora | Meta | Causa |
|---|---|---|---|---|
| `editar-gravar` | pequena, markdown | 2,17 s | 2 s | a base inteira é lida cinco vezes (confirmada na grande) |
| | média, markdown | 4,84 s | 2 s | a mesma |
| | grande, markdown | 28,2 s | 2 s | a mesma |
| | grande, json | 3,34 s | 2 s | provável: o mesmo percurso, com leitura bem mais barata |
| `unidade`, navegador | grande, json / markdown | 3,74 s / 3,54 s | 2 s | provável: a interface; o servidor responde em 1,06 s / 1,05 s |
| `interseccao`, navegador | grande, json / markdown | 2,13 s / 2,07 s | 2 s | provável: a interface; o servidor responde em 155 ms / 137 ms |
| `visao-comum`, navegador | grande, markdown | 2,14 s | 2 s | provável: a interface; o servidor responde em 100 ms |
| `visao-central`, navegador | pequena, json / markdown | 2,64 s / 2,81 s | 2 s | o layout: a visão é pequena e mantém, por decisão, o método de desenho antigo |
| `abrir`, navegador | pequena, json / markdown | 2,49 s / 2,66 s | 2 s | a espera de 2 s antes do mapa, mais o tempo de abrir a página |
| `aplicacao-unidade` | média, json / markdown | 2,17 s / 2,13 s | 2 s | provável: o layout, que testa mais de um estilo |
| `paisagem-mapa` | pequena, json / markdown | 2,01 s / 2,01 s | 2 s | a espera de 2 s |
| `matriz-mapa` | pequena, json / markdown | 2,02 s / 2,02 s | 2 s | a espera de 2 s |
| `catalogo` sob carga | grande, json / markdown | 1,60 s / 1,53 s | 500 ms | uma busca repetida na lista inteira de elementos (confirmada) |

**A espera de 2 s.** Quando a visão cabe, o servidor espera até 2 s pelo diagrama completo e só então manda o mapa. Como a meta também é 2 s, o mapa da pequena passa
sempre por alguns milissegundos: 8 ms e 7 ms no panorama, 17 ms e 18 ms na matriz. São quatro
dos 21. Esperar menos resolveria esses quatro e aproximaria `abrir` da meta, ao custo de mostrar o mapa em mais visões que ficariam prontas logo depois.

**Fora da contagem:**

- **`visao-central` na grande** tem meta de 2 s e não foi desenhada, em nenhum conector nem nível: a visão não cabe e veio o mapa.
- **Outras visões que não cabem**, sem meta para o diagrama completo: o panorama e a matriz de impacto na média e na grande.
- **`abrir` no servidor, na grande,** passa da meta antiga de 1 s: 1,20 s (json) e 5,49 s (markdown), quase o mesmo de antes. Pelo navegador, que é o que vale, coube.

## Próximos cortes possíveis

Conferências à parte, em 2026-12-24, na mesma máquina e no commit medido, com perfil de CPU. Uma medida por caso; não estão nos JSON. Nada foi mudado no código durante
as conferências; o corte 2 entrou depois.

### 1. Gravar uma edição em markdown

**Causa confirmada: a base inteira é lida e interpretada cinco vezes para gravar uma edição.** Cada elemento é um arquivo com um cabeçalho em YAML; na grande são
14 053. Interpretar esse YAML é o que custa. O disco quase não pesa: 0,55 s dos 14,7 s da gravação.

| Etapa (grande, markdown) | Tempo | O que acontece |
|---|---|---|
| Conferir | 13,5 s | o servidor relê a base (4,5 s) e refaz o plano (5,0 s, dos quais 3,0 s relendo tudo). O resto, cerca de 4 s, é provavelmente a espera por uma releitura periódica já em curso |
| Gravar | 14,7 s | três leituras completas (8,9 s) e a montagem do texto de todas as páginas (2,5 s) só para descobrir quais mudaram |

- **Onde:** `parsePage` (`scripts/lib/store/markdown-page.mjs:74`), chamada por `readVaultFiles` (`markdown.mjs:41`). As leituras partem de `plan` e `apply`
  (`scripts/lib/api.mjs:49` e `:167`), do `apply` do conector e da conferência antes da troca dos arquivos (`contract.mjs:97` e `:123`) e de `registry.reload` (`apps/gui/server/bases.mjs`).
- **Por que json não sofre:** faz as mesmas cinco leituras, mas cada uma leva cerca de 0,09 s, contra 3,7 s.
- **Já era assim** antes do ciclo (`be88432`): 27,8 s, contra 28,3 s agora, na mesma conferência.
- **Efeito vizinho, não medido no benchmark:** refazer o plano roda na thread que atende os pedidos e a prende por até 5 s. Isso vale também para cada edição feita na tela: a primeira levou 9,4 s.
- **Correção provável:** guardar cada página já interpretada e só interpretar de novo a que mudou de texto. São umas 20 a 40 linhas. Num protótipo descartado, com as páginas já guardadas, gravar caiu
  de 14,5 s para 5,0 s e refazer o plano, de 5,0 s para 1,7 s, com os mesmos arquivos no fim. Na GUI o ganho seria menor, porque a gravação roda numa thread que começa sem nada
  guardado: estimo cerca de 15 s no total, não medidos.
- **Para chegar a 2 s** é preciso ler e montar só o que a edição toca, que é o assunto do P04.
- **Risco: médio.** É o caminho que grava a base. A conferência antes da troca, que protege contra outra pessoa gravando ao mesmo tempo, tem de continuar olhando o conteúdo dos arquivos.

### 2. Catálogo da grande

**Feito depois da medição, no mesmo ciclo.** `suggestViews` monta a lista de filhos uma vez, com o mesmo resultado nas três faixas e nos exemplos. Com json, enquanto
"Desenhar tudo" é calculado, o catálogo caiu de 1,60 s (pior caso 1,91 s) para **103 ms (pior caso 273 ms)**, dentro da meta de 500 ms em todos os 212 pedidos. Foi uma rodada só, em
2026-12-24, na mesma máquina, com `bench/run.mjs` e só o gesto `concorrencia`. Com markdown não foi medido de novo. As tabelas e os JSON desta página continuam os da medição;
o texto abaixo é o da conferência que achou a causa.

**Causa confirmada:** ao sugerir visões, `suggestViews` (`scripts/lib/suggest.mjs:15`) procura os filhos de cada sistema e de cada container percorrendo os 14 053 elementos toda vez
(`childrenOf`, `scripts/lib/model.mjs:246`). São 0,62 s dos 0,64 s do cálculo.

- **Sem carga,** o pedido leva cerca de 0,65 s com json e 1,0 s com markdown; os 1,5 a 1,6 s medidos são com "Desenhar tudo" ao lado, provavelmente pela disputa da máquina.
- **Já era assim** em `be88432`, com os mesmos tempos.
- **Correção provável:** montar uma vez a lista de filhos de cada elemento, umas 5 linhas. Num protótipo descartado, a sugestão caiu de 0,80 s para 0,15 s com o mesmo resultado. Risco baixo. Deve pôr o gesto na meta, o que falta medir.

### 3. `ARCHITECTURE.md` da grande

O documento da grande tem 246 MB, porque quase toda aplicação lista centenas de dependentes. Gerá-lo é a maior parte dos 90,5 s (json) do `apply` da CLI. Este ciclo já
tirou boa parte do trabalho repetido; baixar muito mais, e ter um arquivo que abra, pede resumir essa tabela. É uma decisão de formato, do dono, e alcança o archlens-ask.

### 4. Molduras empilhadas numa coluna só

Unidades sem ligação entre si saem uma embaixo da outra. A visão de negócio de três unidades da grande tem 846 × 74 136: é calculada em 6,1 s, mas é ruim de ler. O defeito é do layout e já existia.
Os números são da [calibração dos limites](calibracao-limites.md).

## O que não foi medido

- **Editar, aplicar, matriz e aplicação de uma unidade no navegador.** Só há o tempo do servidor.
- **Cada edição na tela antes de aplicar** (`plan/edit`), fora a conferência à parte acima.
- **"Desenhar tudo" no navegador,** e o `--full` da CLI.
- **O tempo do que não cabe.** Não é tentado; só o panorama foi forçado, no teste de carga.
- **De onde vem a espera do navegador na grande.** "A interface" é hipótese, pela diferença entre os dois níveis.
- **Memória antes do ciclo**, outras máquinas, outros sistemas, bases reais e o conector gbrain.

## Máquina, data e método

- **Máquina:** Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz, 15,5 GB de memória, Linux 6.18.58.1-microsoft-standard-WSL2, Node v22.23.2: a mesma do ciclo 1, sem mais nada rodando.
- **Commit:** `335310a`, em 2026-12-24. Todas as faixas com a mesma versão do benchmark.
- **Repetições:** 3 medidas, mais 1 de aquecimento no nível 1 e na CLI. Limite de 10 min por rodada, 20 min na grande.
- **Bases:** as mesmas do ciclo 1, geradas com a mesma semente.
- **A pequena de antes** foi medida com uma versão anterior do benchmark: diferenças abaixo de 1 s nela não são estritamente comparáveis.

| Faixa | json | markdown |
|---|---|---|
| Pequena | [medicao-2-pequena-json.json](medicao-2-pequena-json.json) | [medicao-2-pequena-markdown.json](medicao-2-pequena-markdown.json) |
| Média | [medicao-2-media-json.json](medicao-2-media-json.json) | [medicao-2-media-markdown.json](medicao-2-media-markdown.json) |
| Grande | [medicao-2-grande-json.json](medicao-2-grande-json.json) | [medicao-2-grande-markdown.json](medicao-2-grande-markdown.json) |

## Releitura da base

*Conferência feita durante o ciclo, antes de os limites de tamanho serem recalibrados e antes da medição acima. A unidade usada
aqui não cabia no limite da época e abria como lista; hoje ela cabe e abre como diagrama.*

**Causa confirmada e corrigida.** O servidor relia a base inteira a cada 5 s na thread que atende os pedidos. Na base
grande em markdown cada leitura leva cerca de 4,2 s: um clique que caía dentro dela esperava a leitura acabar. Agora o
servidor confere os arquivos e só relê quando algo mudou, fora dessa thread.

### O que foi medido

Base sintética grande em markdown (14 053 elementos, 14 mil arquivos), a mesma base leve do nível 2 da
[medição 1](medicao-1.md), na mesma máquina. Servidor em processo próprio, com perfil de CPU, e Chromium real. Cada série
tem 5 aberturas da unidade `bu-1` pelo Explorador, cada uma com servidor e página novos. O clique vem 0, 1, 2, 3 e 4 s
depois de a página ficar pronta, para cair em pontos diferentes do ciclo de 5 s. As séries com e sem releitura
(`pollMs` muito alto) foram intercaladas. Os valores são medianas, com a faixa entre parênteses.

**O gesto não é o da medição 1.** A unidade tem 200 caixas e 264 ligações e, na época, passava do limite do desenho: a GUI
respondia com a lista de sistemas, e o diagrama só vinha com "Desenhar tudo mesmo assim". Os 10,2 s da medição 1 iam até o
diagrama; as duas etapas aparecem separadas aqui.

| Etapa | Antes, com releitura | Antes, sem releitura | Depois, com conferência | Depois, sem conferência |
|---|---|---|---|---|
| Do clique até a lista | 2,13 s (0,42–3,89) | 0,36 s (0,33–0,43) | 0,40 s (0,37–0,44) | 0,42 s (0,36–0,47) |
| "Desenhar tudo mesmo assim" até o diagrama | 5,80 s (5,57–10,3) | 3,73 s (3,49–4,03) | 3,76 s (3,72–4,20) | 3,78 s (3,70–3,91) |

A lista já cabia no orçamento de 5 s antes da correção. O que a releitura custava era 1,77 s dos 2,13 s (83%) na mediana
e até 3,5 s no pior caso; no desenho completo, 2,07 s.

### Para onde ia a espera até a lista (antes)

| Parcela | Tempo | Como foi obtida |
|---|---|---|
| Releitura da base | 1,65 s (0–3,18) | perfil de CPU: tempo da leitura na thread que atende, entre o clique e a lista |
| Interface e clique | 0,24 s (0,20–0,27) | do clique até o pedido sair do navegador; inclui o custo da automação |
| Catálogo | 0 | não é pedido de novo ao trocar de visão |
| Transferência | menos de 10 ms | resposta de 14 kB |

As parcelas são medianas de cada coluna e não somam exatamente o total. O perfil mostra ainda 0,33 s (0,01–0,54) de outros
trabalhos nessa thread, que sem a releitura caem para 9 ms.

### O que mudou

- **A cada 5 s o servidor confere** caminho, datas e tamanho dos arquivos da base, sem abri-los. Nada mudou: não lê.
- **Mudou: lê numa thread à parte**, e o modelo antigo segue respondendo até o novo ficar pronto.
- **A conferência é síncrona, em fatias de 5 ms**, dando a vez aos pedidos entre elas. O `stat` assíncrono, a escolha
  óbvia, ocupou a thread muito mais:

| Conferir 14 058 arquivos | Thread ocupada |
|---|---|
| `fs.promises.stat`, todos juntos ou de 8 em 8 | 0,72 a 0,78 s |
| `statSync` | 0,04 s |
| A conferência inteira, como ficou (pastas e resumo incluídos) | 0,12 s, com no máximo cerca de 20 ms sem atender |

- **Uma edição aparece em cerca de 4,4 s** depois da conferência que a encontra. Trocar o modelo ocupa a thread que atende
  por 0,34 a 0,41 s, com no máximo 0,16 s seguidos.

### O que continua igual

- **A primeira carga** ainda é síncrona: o servidor leva cerca de 4,2 s para começar a atender essa base.
- **A documentação de um elemento** ainda lê a base inteira na thread que atende (`readDoc` do conector markdown). Isso foi
  visto no código, não medido.
