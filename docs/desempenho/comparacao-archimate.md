# ArchiMate em `auto`: com e sem o limite do `bands-flow` (P05, ciclo 2)

O estilo `auto` desenha a visão em `flow`, `bands` e `bands-flow` e fica com a melhor nota. Rotear o `bands-flow` pode
custar minutos. Agora o `auto` o tira da disputa quando **linhas entre camadas × células da grade** passa de 12 milhões
(`MAX_ROUTING`, em `scripts/lib/layout.mjs`). `bands-flow` pedido na visão continua sem limite.

## Resumo

- **Nenhum desenho mudou onde dá para comparar.** Nos 12 pares que terminaram dos dois lados, estilo, cruzamentos e o
  SVG do diagrama são iguais. O limite agiu em 3 deles, todos da faixa pequena.
- **O limite agiu em 7 visões.** Nas 3 que terminam dos dois lados, o tempo caiu de 25,1 para 2,7 s, de 11,7 para
  1,5 s e de 11,0 para 6,0 s. As outras 4 passavam de 60 s e agora terminam em 3,7 a 43,9 s; nelas não se sabe qual estilo
  venceria sem o limite.
- **Nas visões pedidas pelo plano o limite nunca agiu.** Elas têm poucas linhas entre camadas, ou param antes, no `flow`.
  Por isso há uma segunda tabela, com visões em que ele age.
- **O limite não resolve as visões inteiras.** `layered` da base toda passa de 60 s ainda no `flow`, o primeiro estilo, já na
  faixa pequena. O mesmo vale para o `impact` de um sistema comum. Em `application` com molduras, na média, o `flow` leva
  31 s e o tempo acaba no `bands-flow`, antes da conta do limite.

## Como foi medido

- Bases sintéticas do benchmark (`bench/gerar.mjs`), conector json, faixas pequena (50 sistemas) e média (200).
- Uma medida por desenho, cada um em processo próprio, dois por vez, encerrado aos 60 s. O tempo é só o do layout.
- "Sem" é o mesmo código com o limite infinito. "Custo" é a conta comparada com o limite; "—" quando o desenho parou antes
  dela.
- As bases não têm `product`; a âncora do `product-support` é o primeiro `business-process`.
- Máquina: a mesma de [medicao-1.md](medicao-1.md), Node v22.23.2.

## Visões do plano

| Visão | Faixa | Caixas / linhas | Custo (milhões) | Limite agiu | Estilo sem | Tempo sem | Cruz. sem | Estilo com | Tempo com | Cruz. com |
|---|---|---|---|---|---|---|---|---|---|---|
| `business` | Pequena | 212 / 159 | 0 | não | `flow` | 1,6 s | 0 | `flow` | 1,6 s | 0 |
| `technology` | Pequena | 106 / 0 | 0 | não | `flow` | 0,6 s | 0 | `flow` | 0,5 s | 0 |
| `layered` | Pequena | 742 / 1 133 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `product-support` ancorado no processo do ERP | Pequena | 10 / 10 | < 0,1 | não | `bands` | 0,3 s | 0 | `bands` | 0,3 s | 0 |
| `layered` com `nesting: "nested"` | Pequena | 742 / 921 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `application` com `groups.frames` | Pequena | 424 / 709 | 0 | não | `bands-flow` | 8,6 s | 2 424 | `bands-flow` | 8,5 s | 2 424 |
| `business` | Média | 812 / 609 | 0 | não | `flow` | 14,1 s | 0 | `flow` | 14,1 s | 0 |
| `technology` | Média | 406 / 0 | 0 | não | `flow` | 1,4 s | 0 | `flow` | 1,3 s | 0 |
| `layered` | Média | 2 842 / 4 316 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `product-support` ancorado no processo do ERP | Média | 10 / 10 | < 0,1 | não | `bands` | 0,3 s | 0 | `bands` | 0,3 s | 0 |
| `layered` com `nesting: "nested"` | Média | 2 842 / 3 504 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `application` com `groups.frames` | Média | 1 624 / 2 692 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |

## Visões em que o limite pode agir

| Visão | Faixa | Caixas / linhas | Custo (milhões) | Limite agiu | Estilo sem | Tempo sem | Cruz. sem | Estilo com | Tempo com | Cruz. com |
|---|---|---|---|---|---|---|---|---|---|---|
| `impact` do ERP (sistema central) | Pequena | 340 / 435 | 166,3 | sim | — | passou de 60 s | — | `flow` | 14,5 s | 1 833 |
| `impact` de um sistema comum | Pequena | 489 / 584 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `layered` de uma unidade | Pequena | 238 / 333 | 40,0 | sim | `flow` | 25,1 s | 1 374 | `flow` | 2,7 s | 1 374 |
| `layered` de uma unidade, sem molduras | Pequena | 238 / 333 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `layered` da plataforma | Pequena | 42 / 54 | 0,6 | não | `flow` | 0,8 s | 15 | `flow` | 0,9 s | 15 |
| `layered` de uma unidade, por sistema, sem molduras | Pequena | 153 / 146 | 17,0 | sim | `flow` | 11,0 s | 106 | `flow` | 6,0 s | 106 |
| `layered` de uma unidade, por sistema | Pequena | 153 / 146 | 19,2 | sim | `flow` | 11,7 s | 156 | `flow` | 1,5 s | 156 |
| `impact` do ERP (sistema central) | Média | 1 271 / 1 632 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `impact` de um sistema comum | Média | 998 / 1 277 | — | não chegou lá | — | passou de 60 s | — | — | passou de 60 s | — |
| `layered` de uma unidade | Média | 560 / 781 | 366,1 | sim | — | passou de 60 s | — | `flow` | 8,1 s | 6 351 |
| `layered` de uma unidade, sem molduras | Média | 560 / 781 | — | não chegou lá | — | falhou no ELK | — | — | passou de 60 s | — |
| `layered` da plataforma | Média | 42 / 54 | 0,6 | não | `flow` | 0,8 s | 15 | `flow` | 0,8 s | 15 |
| `layered` de uma unidade, por sistema, sem molduras | Média | 360 / 341 | 125,0 | sim | — | passou de 60 s | — | `flow` | 43,9 s | 639 |
| `layered` de uma unidade, por sistema | Média | 360 / 341 | 179,6 | sim | — | passou de 60 s | — | `flow` | 3,7 s | 770 |

O `layered` de uma unidade sem molduras, na média, para no `flow` dos dois lados, antes do limite. Uma das execuções
passou de 60 s e a outra terminou em estouro de pilha dentro do ELK; a mudança não toca esse trecho.

## Calibração

| Visão (pequena) | Custo (milhões) | Tempo do `bands-flow` |
|---|---|---|
| `layered` de uma unidade, por sistema, sem molduras | 17,0 | 5,7 s |
| `layered` de uma unidade, por sistema | 19,2 | 10,2 s |
| `layered` de uma unidade | 40,0 | 22,5 s |

O custo prevê o tempo só por aproximação. Por estas medidas, 12 milhões ficam entre 4 e 7 s, abaixo dos ~10 s estimados.
