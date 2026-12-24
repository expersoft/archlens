# Quando uma visão cabe: calibração dos limites (P05, ciclo 2)

Antes de desenhar, `fitsView` (`scripts/lib/view-size.mjs`) olha o tamanho da visão resolvida e responde se o desenho deve sair
em até 20 s. O que não cabe aparece como mapa resumido. Os limites iniciais vinham de poucas sondas e escondiam desenhos
rápidos: uma unidade da faixa grande, que sai em 1,8 s, virava lista. Estes saem de 294 visões medidas.

## A regra

| Visão | Caixas | Linhas | Condição a mais |
|---|---|---|---|
| C4 sem molduras | até 1 000 | até 700 | linhas ≤ 200 + caixas |
| C4 com molduras de unidade | até 1 000 | até 900 | linhas ≤ 500 + caixas; até 250 entre molduras |
| ArchiMate de uma camada, sem molduras | até 900 | — | linhas ≤ 150 + 0,6 × caixas |
| | de 901 a 2 100 | — | linhas ≤ 0,15 × caixas |
| ArchiMate de duas ou mais camadas, sem molduras | até 400 | — | linhas ≤ 130 + 0,4 × caixas, sem contar as do elemento mais ligado |
| ArchiMate com molduras | até 900 | até 1 200 | linhas ≤ 400 + caixas; até 250 entre molduras |
| | de 901 a 2 100 | — | linhas ≤ 0,75 × caixas; até 250 entre molduras |

- **As molduras mudam o que pesa.** Sem elas, o tempo cresce com as linhas por caixa. Com elas, cresce com as linhas que
  saem de uma moldura: 600 caixas e 822 linhas, 25 delas entre três unidades, saem em 5,4 s; 406 e 868, com 328 entre molduras, em 25,8 s.
- **Uma estrela é barata.** A matriz de impacto tem centenas de linhas no mesmo elemento. Contá-las reprovaria a matriz da
  pequena (340 / 435, 13,6 s) ou deixaria passar uma `layered` de 238 / 333, que passa de 60 s.
- **Muitas caixas com poucas linhas saem rápido.** A `technology` da grande, 2 006 caixas soltas, sai em 4,4 s, e a `business` de três
  unidades com molduras, 1 200 / 900, em 6,1 s. Por isso, acima de 900 caixas a regra olha a proporção: a `layered` de 882 / 1 343 leva 29,8 s.
- **Muitas linhas em poucas caixas saem devagar mesmo dentro de uma moldura:** 60 / 800 leva 23,8 s em C4, e 200 / 900 leva 24,3 s em
  ArchiMate. Daí o limite de linhas por caixa também com molduras. Nenhuma visão real das bases chega perto dele.
- **Aninhar não muda a regra.** As visões aninhadas seguem as outras da mesma linha da tabela.
- **C4 de até 60 caixas e 120 linhas sempre cabe**, com ou sem molduras.

## O que a regra acerta e erra

- **O uso principal cabe com folga.** Uma unidade, duas unidades e a intersecção cabem em C4 nas três faixas; a mais lenta, duas
  unidades da grande, leva 3,5 s.
- **O pior caso medido que passa leva 27,6 s** sozinho: uma sorteada em camadas, com uma moldura e 200 / 600. Entre as geradas como uma
  arquitetura real, o pior é o `impact` de um sistema comum numa base de 30 sistemas, 288 / 343, com 25,6 s. Outras cinco passam entre 20 e
  25 s. Na GUI todas ficam abaixo do limite de 30 s; com outro cálculo ao lado podem passar dele, e aí aparece o mapa. A CLI não tem
  limite de tempo e espera o desenho.
- **Nove visões que saem sozinhas em menos de 20 s não cabem**: levam de 9,5 a 19,3 s, e só três têm forma de arquitetura real (15,2,
  17,4 e 18,9 s). Outras três nessa situação só foram medidas em paralelo.
- **Fora do que foi medido não há garantia.** Uma visão com outra forma pode passar e demorar mais; por isso existe o limite de 30 s.

## O teto de 2 100 caixas

Uma visão tem de abrir e responder, não só ser calculada. Medido no Chromium sem placa de vídeo, com a página gerada pela CLI:

| Visão | Caixas / linhas | HTML | Abrir | Maior pausa ao destacar uma caixa | Zoom e arrasto depois |
|---|---|---|---|---|---|
| `business`, duas unidades (já cabia) | 800 / 600 | 1,6 MB | 2,2 s | 1,2 s | 0,1 s |
| `technology`, cinco unidades | 1000 / 0 | 1,2 MB | 2,0 s | 1,7 s | 0,1 s |
| `technology`, oito unidades | 1600 / 0 | 1,9 MB | 4,5 s | 5,3 s | 0,1 a 0,2 s |
| `technology` | 2006 / 0 | 2,3 MB | 5,8 s | 5,0 s | 0,1 a 0,3 s |
| `business`, cinco unidades, com molduras | 2000 / 1500 | 3,9 MB | 4,8 s | 3,0 s | 0,1 a 0,5 s |

- Em ~2 000 caixas a página é utilizável: o primeiro destaque a prende por até 5 s, e depois ela responde. Se o zoom vem logo depois do destaque,
  as pausas se somam: até 12,5 s em 2 006 caixas. Acima disso nada foi aberto no navegador, e o teto fica aí.
- Para ler os nomes é preciso dar zoom: em 2 006 caixas, o texto do ajuste à tela tem ~2 px.
- **Com molduras e sem ligação entre elas, o desenho é uma coluna:** a `business` de três unidades tem 846 × 74 136. Isso já acontece com 812 caixas, não
  depende do limite e é um defeito do layout, não corrigido aqui.

## Como foi medido

- Só o layout (`layoutView`), cada caso num processo, encerrado aos 60 s (45 s em algumas ArchiMate).
- **Em paralelo:** uma medida por visão, de 5 a 6 processos ao mesmo tempo, em 12 núcleos lógicos. Serviu para achar a forma da regra.
- **Sozinha:** as visões reais principais e as que ficam perto dos limites foram medidas de novo, uma por vez, numa worker thread
  como a da GUI. Uma medida cada. É ela que decide o limite. Em paralelo o mesmo desenho leva de 1,1 a 2 vezes mais.
- **Visões reais:** as bases do benchmark (`bench/gerar.mjs`) nas três faixas, e o mesmo gerador com outros números de sistemas.
- **Sorteadas, C4:** "malha" liga sistemas ao acaso, 85% dentro da unidade; "com 3 polos" tira metade das linhas de três sistemas centrais.
- **Sorteadas, ArchiMate:** ligações ao acaso entre os elementos; "uma moldura" e "duas molduras" só têm linhas dentro delas. É pior que uma arquitetura real, que tem estrutura.
- Máquina: a mesma de [medicao-1.md](medicao-1.md), Node v22.23.2.

As tabelas trazem as visões reais e as que ficam perto dos limites.

## C4 sem molduras

| Visão | Caixas / linhas | Linhas permitidas | Sozinha | Em paralelo | Cabe |
|---|---|---|---|---|---|
| uma unidade (pequena) | 34 / 44 | 234 | — | 0,9 s | sim |
| uma unidade (média) | 80 / 101 | 280 | — | 1,8 s | sim |
| duas unidades (pequena) | 68 / 97 | 268 | — | 2,1 s | sim |
| contexto do sistema central (pequena) | 34 / 72 | 234 | — | 3,4 s | sim |
| contexto do sistema central (média) | 96 / 164 | 296 | — | 3,8 s | sim |
| duas unidades (média) | 160 / 218 | 360 | — | 4,2 s | sim |
| uma unidade (grande) | 200 / 264 | 400 | — | 5,0 s | sim |
| panorama (pequena) | 106 / 232 | 306 | 5,5 s | 7,4 s | sim |
| malha | 200 / 400 | 400 | 8,7 s | 15,7 s | sim |
| malha | 400 / 600 | 600 | 10,4 s | 17,4 s | sim |
| malha | 800 / 400 | 700 | 14,3 s | 26,0 s | sim |
| com 3 polos | 200 / 400 | 400 | 14,4 s | 18,2 s | sim |
| com 3 polos | 900 / 690 | 700 | 15,1 s | 20,8 s | sim |
| malha | 100 / 300 | 300 | 15,2 s | 28,0 s | sim |
| malha | 60 / 240 | 260 | 15,8 s | 22,9 s | sim |
| com 3 polos | 600 / 600 | 700 | 16,1 s | 24,2 s | sim |
| com 3 polos | 100 / 300 | 300 | 16,5 s | 22,3 s | sim |
| com 3 polos | 1000 / 700 | 700 | 17,0 s | 25,2 s | sim |
| malha, uma moldura | 20 / 120 | 220 | 17,4 s | 35,7 s | sim |
| duas unidades (grande) | 400 / 545 | 600 | — | 18,5 s | sim |
| com 3 polos | 400 / 600 | 600 | 19,9 s | 29,2 s | sim |
| malha | 1000 / 800 | 700 | — | 14,9 s | não |
| malha | 1000 / 1000 | 700 | — | 21,0 s | não |
| malha, uma moldura | 30 / 250 | 230 | — | 22,6 s | não |
| com 3 polos | 50 / 300 | 250 | — | 26,6 s | não |
| malha | 300 / 600 | 500 | 27,1 s | 42,8 s | não |
| malha | 200 / 500 | 400 | 28,1 s | 45,5 s | não |
| com 3 polos | 200 / 500 | 400 | — | 28,2 s | não |
| com 3 polos | 1000 / 800 | 700 | 32,3 s | 36,2 s | não |
| contexto do sistema central (grande) | 503 / 976 | 700 | — | passou de 60 s | não |
| panorama (média) | 406 / 865 | 606 | passou de 60 s | passou de 60 s | não |

## C4 com molduras

| Visão | Caixas / linhas | Linhas entre molduras | Sozinha | Em paralelo | Cabe |
|---|---|---|---|---|---|
| `interseccao` (média) | 13 / 7 | 7 | 0,3 s | 0,4 s | sim |
| `interseccao` (grande) | 16 / 8 | 8 | 0,3 s | 0,5 s | sim |
| `interseccao` (pequena) | 12 / 8 | 8 | 0,3 s | 0,5 s | sim |
| uma unidade (pequena) | 34 / 44 | 0 | 0,6 s | 0,9 s | sim |
| duas unidades (pequena) | 68 / 97 | 8 | 0,8 s | 1,1 s | sim |
| uma unidade (média) | 80 / 101 | 0 | 0,8 s | 1,3 s | sim |
| uma unidade e a plataforma (pequena) | 40 / 75 | 28 | — | 1,2 s | sim |
| duas unidades (média) | 160 / 218 | 7 | 1,2 s | 2,1 s | sim |
| três unidades (pequena) | 100 / 144 | 13 | — | 1,4 s | sim |
| uma unidade (grande) | 200 / 264 | 0 | 1,8 s | 3,1 s | sim |
| duas unidades e a plataforma (pequena) | 74 / 156 | 64 | — | 1,9 s | sim |
| três unidades (média) | 240 / 335 | 21 | — | 2,9 s | sim |
| duas unidades (grande) | 400 / 545 | 8 | 3,5 s | 6,3 s | sim |
| uma unidade e a plataforma (média) | 86 / 154 | 50 | — | 3,6 s | sim |
| três unidades (grande) | 600 / 822 | 25 | 5,4 s | 9,2 s | sim |
| uma unidade e a plataforma (grande) | 206 / 432 | 165 | 8,1 s | 14,5 s | sim |
| duas unidades e a plataforma (média) | 166 / 325 | 111 | — | 8,5 s | sim |
| malha, uma moldura | 60 / 460 | 0 | 9,2 s | — | sim |
| malha | 1000 / 800 | 123 | 10,7 s | 19,7 s | sim |
| malha, uma moldura | 200 / 700 | 0 | 11,1 s | — | sim |
| malha, uma moldura | 100 / 500 | 0 | 11,2 s | — | sim |
| com 3 polos | 200 / 500 | 196 | 13,7 s | 21,5 s | sim |
| malha, uma moldura | 60 / 560 | 0 | 13,9 s | — | sim |
| malha, 32% entre unidades | 600 / 850 | 170 | 14,7 s | 23,1 s | sim |
| malha, uma moldura | 300 / 700 | 0 | 15,5 s | — | sim |
| malha, uma moldura | 200 / 600 | 0 | 16,9 s | 28,6 s | sim |
| malha, uma moldura | 400 / 800 | 0 | 18,7 s | — | sim |
| malha, 30% entre unidades | 900 / 880 | 220 | 18,9 s | 29,1 s | sim |
| com 3 polos | 300 / 600 | 253 | 15,8 s | 25,1 s | não |
| malha | 1500 / 1000 | 152 | — | 18,1 s | não |
| malha, uma moldura | 200 / 900 | 0 | 19,3 s | — | não |
| com 3 polos | 600 / 600 | 309 | 21,5 s | 33,3 s | não |
| malha | 400 / 1200 | 83 | — | 22,7 s | não |
| malha, uma moldura | 400 / 1000 | 0 | 23,4 s | 38,0 s | não |
| malha, uma moldura | 60 / 800 | 0 | 23,8 s | — | não |
| duas unidades e a plataforma (grande) | 406 / 868 | 328 | 25,8 s | 43,4 s | não |
| malha | 1000 / 1000 | 107 | — | 26,3 s | não |
| malha, uma moldura | 100 / 900 | 0 | 26,6 s | — | não |
| com 3 polos | 400 / 600 | 270 | — | 27,9 s | não |

## ArchiMate de uma camada, sem molduras

| Visão | Caixas / linhas | Linhas permitidas | Sozinha | Em paralelo | Cabe |
|---|---|---|---|---|---|
| `technology` (pequena) | 106 / 0 | 213 | — | 0,8 s | sim |
| `technology` (média) | 406 / 0 | 393 | — | 1,8 s | sim |
| `business` (pequena) | 212 / 159 | 277 | — | 1,9 s | sim |
| `technology`, cinco unidades (grande) | 1000 / 0 | 150 | 2,6 s | — | sim |
| `technology`, dez unidades (grande) | 2000 / 0 | 300 | 4,3 s | — | sim |
| `technology` (grande) | 2006 / 0 | 300 | 4,4 s | — | sim |
| `application`, uma unidade (pequena) | 136 / 197 | 231 | 10,6 s | 16,0 s | sim |
| `business`, duas unidades (grande) | 800 / 600 | 630 | 10,9 s | — | sim |
| `business` (média) | 812 / 609 | 637 | 12,7 s | 20,8 s | sim |
| sorteada | 2000 / 300 | 300 | 16,8 s | — | sim |
| sorteada | 60 / 180 | 186 | 23,6 s | 33,1 s | sim |
| `application`, base de 20 sistemas | 184 / 307 | 260 | 15,2 s | 22,4 s | não |
| sorteada | 1200 / 650 | 180 | 28,5 s | — | não |
| `application`, base de 30 sistemas | 264 / 434 | 308 | 41,3 s | 45,7 s | não |
| `business`, três unidades (grande) | 1200 / 900 | 180 | 41,9 s | — | não |
| sorteada | 2000 / 650 | 300 | 52,2 s | — | não |
| `application`, uma unidade (média) | 320 / 461 | 342 | passou de 60 s | passou de 60 s | não |
| `application` (pequena) | 424 / 709 | 404 | — | passou de 60 s | não |
| `business`, cinco unidades (grande) | 2000 / 1500 | 300 | passou de 60 s | — | não |
| `business` (grande) | 4012 / 3009 | 601 | passou de 60 s | — | não |

## ArchiMate de duas ou mais camadas, sem molduras

| Visão | Caixas / linhas | Linhas fora do mais ligado | Sozinha | Em paralelo | Cabe |
|---|---|---|---|---|---|
| `layered` aninhada, base de 6 sistemas | 126 / 144 | 136 de 180 | 8,7 s | 14,7 s | sim |
| `impact` de um sistema comum, base de 20 sistemas | 211 / 251 | 141 de 214 | 11,3 s | 16,3 s | sim |
| `impact` do sistema central (pequena) | 340 / 435 | 242 de 266 | 13,6 s | 20,9 s | sim |
| `layered`, base de 6 sistemas | 126 / 180 | 169 de 180 | 17,8 s | 28,7 s | sim |
| sorteada | 20 / 150 | 132 de 138 | 20,6 s | 26,2 s | sim |
| `impact` de um sistema comum, base de 30 sistemas | 288 / 343 | 188 de 245 | 25,6 s | 29,5 s | sim |
| sorteada | 100 / 200 | 191 de 170 | — | 12,9 s | não |
| `layered` aninhada, base de 12 sistemas | 210 / 247 | 235 de 214 | 18,9 s | 30,4 s | não |
| `layered` aninhada, uma unidade (pequena) | 238 / 265 | 257 de 225 | — | 38,3 s | não |
| `layered` aninhada, uma unidade (média) | 560 / 621 | 613 de 354 | — | passou de 60 s | não |
| `layered`, uma unidade (média) | 560 / 781 | 770 de 354 | — | passou de 60 s | não |
| `impact` de um sistema comum (pequena) | 489 / 584 | 329 de 325 | passou de 60 s | passou de 60 s | não |
| `layered`, uma unidade (pequena) | 238 / 333 | 322 de 225 | — | passou de 60 s | não |
| `layered` (pequena) | 742 / 1133 | 1096 de 426 | — | passou de 60 s | não |

## ArchiMate com molduras

| Visão | Caixas / linhas | Linhas entre molduras | Sozinha | Em paralelo | Cabe |
|---|---|---|---|---|---|
| `business`, uma unidade (pequena) | 68 / 51 | 0 | — | 0,6 s | sim |
| `application`, uma unidade (pequena) | 136 / 197 | 0 | 1,4 s | 1,8 s | sim |
| `technology`, cinco unidades (grande) | 1000 / 0 | 0 | 1,5 s | — | sim |
| `business`, uma unidade (média) | 160 / 120 | 0 | — | 1,6 s | sim |
| `technology` (grande) | 2006 / 0 | 0 | 2,3 s | — | sim |
| `technology`, dez unidades (grande) | 2000 / 0 | 0 | 2,4 s | — | sim |
| `impact` de um sistema comum, uma unidade (pequena) | 155 / 184 | 0 | — | 2,4 s | sim |
| `layered`, uma unidade (pequena) | 238 / 333 | 0 | 2,7 s | 4,0 s | sim |
| `application`, uma unidade (média) | 320 / 461 | 0 | 2,8 s | 5,6 s | sim |
| `business`, uma unidade (grande) | 400 / 300 | 0 | — | 3,2 s | sim |
| `business`, duas unidades (grande) | 800 / 600 | 0 | 3,7 s | — | sim |
| `application`, duas unidades (pequena) | 272 / 403 | 8 | — | 4,0 s | sim |
| `layered` aninhada, uma unidade (pequena) | 238 / 265 | 0 | — | 4,1 s | sim |
| `impact` de um sistema comum, uma unidade (média) | 246 / 314 | 0 | — | 4,6 s | sim |
| `business`, três unidades (grande) | 1200 / 900 | 0 | 6,1 s | — | sim |
| `impact` do sistema central, uma unidade (pequena) | 106 / 135 | 60 | — | 7,0 s | sim |
| `layered` aninhada, uma unidade (média) | 560 / 621 | 0 | 8,2 s | 12,7 s | sim |
| `layered`, uma unidade (média) | 560 / 781 | 0 | 8,3 s | 11,9 s | sim |
| sorteada, uma moldura | 100 / 500 | 0 | 8,5 s | — | sim |
| `impact` do sistema central, uma unidade (média) | 274 / 351 | 156 | — | 8,5 s | sim |
| `layered`, duas unidades (pequena) | 476 / 675 | 8 | — | 8,8 s | sim |
| `application`, uma unidade (grande) | 800 / 1164 | 0 | 9,2 s | 14,2 s | sim |
| sorteada, uma moldura | 200 / 600 | 0 | 10,7 s | — | sim |
| `application`, duas unidades (média) | 640 / 938 | 7 | — | 12,2 s | sim |
| `business`, cinco unidades (grande) | 2000 / 1500 | 0 | 12,8 s | — | sim |
| sorteada, uma moldura | 300 / 700 | 0 | 12,8 s | — | sim |
| `impact` de um sistema comum, uma unidade (grande) | 736 / 891 | 0 | — | 14,5 s | sim |
| sorteada, uma moldura | 1600 / 1200 | 0 | 17,4 s | — | sim |
| `layered`, base de 50 sistemas | 742 / 1130 | 95 | 18,7 s | 28,9 s | sim |
| `layered`, base de 50 sistemas | 742 / 1133 | 98 | 23,2 s | 36,9 s | sim |
| sorteada, uma moldura | 2000 / 1500 | 0 | 23,2 s | — | sim |
| `layered` aninhada, base de 50 sistemas | 742 / 921 | 98 | 24,7 s | 40,2 s | sim |
| sorteada em camadas, uma moldura | 200 / 600 | 0 | 27,6 s | — | sim |
| sorteada, uma moldura | 60 / 500 | 0 | 9,5 s | — | não |
| sorteada, uma moldura | 200 / 700 | 0 | 14,6 s | — | não |
| `application`, base de 90 sistemas | 744 / 1240 | 167 | 17,4 s | 28,3 s | não |
| sorteada, uma moldura | 400 / 900 | 0 | 18,3 s | — | não |
| sorteada, uma moldura | 60 / 560 | 0 | 18,6 s | — | não |
| sorteada, uma moldura | 200 / 900 | 0 | 24,3 s | — | não |
| `impact` de um sistema comum, base de 90 sistemas | 827 / 986 | 302 | 27,5 s | 41,2 s | não |
| sorteada em camadas, uma moldura | 99 / 599 | 0 | 28,8 s | — | não |
| `layered`, base de 60 sistemas | 882 / 1343 | 110 | 29,8 s | 33,0 s | não |
| `impact` do sistema central, uma unidade (grande) | 624 / 801 | 356 | — | 30,2 s | não |
| sorteada, duas molduras | 200 / 1200 | 0 | 32,4 s | — | não |
| `layered`, duas unidades (média) | 1120 / 1578 | 7 | — | 33,3 s | não |
| `application`, duas unidades (grande) | 1600 / 2345 | 8 | — | 36,7 s | não |
| sorteada em camadas, uma moldura | 200 / 700 | 0 | 42,0 s | — | não |
| `business`, dez unidades (grande) | 4000 / 3000 | 0 | 42,4 s | — | não |
| `business` (grande) | 4012 / 3009 | 0 | 44,7 s | — | não |
| `layered` aninhada, uma unidade (grande) | 1400 / 1564 | 0 | — | 58,9 s | não |
| `layered`, uma unidade (grande) | 1400 / 1964 | 0 | — | passou de 60 s | não |
| sorteada, metade entre as molduras | 200 / 1200 | 622 | passou de 60 s | — | não |

## Quando mostrar o mapa enquanto desenha

O que cabe mas pode passar de 2 s mostra o mapa durante o cálculo (`isHeavy`). Em C4 vale o limiar do posicionamento rápido, 60 caixas ou
120 linhas. Em ArchiMate eram 150 caixas, e uma `layered` aninhada de 126 / 144, que leva 8,7 s, esperava sem nada na tela. Agora são 60 caixas ou 80 linhas.
