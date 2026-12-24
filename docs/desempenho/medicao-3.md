# Medição de desempenho 3 (P20: página inicial e árvore)

Só o nível 2 (navegador), nas três faixas e nos dois conectores. As metas são as do
[design da página inicial e da árvore](../superpowers/specs/2026-12-24-arvore-e-tela-inicial-design.md) e, nos gestos que
já existiam, as da [medição 2](medicao-2.md). Nenhuma foi afrouxada depois de medir.

## Resumo

- **As três metas novas foram cumpridas nas três faixas.** Abrir até a página inicial leva no máximo 0,69 s (meta de 1 s).
  Na grande, abrir a pasta "Sistemas" leva 48 ms e filtrar, 28 ms no pior conector (meta de 200 ms).
- **O panorama, a um clique da página inicial, responde na grande em menos de 1 s,** com o mapa (meta de 5 s).
- **Na pequena o panorama passa da meta por 0,42 s:** 2,42 s para 2 s. É a espera de 2 s do servidor antes de mandar o
  mapa, a mesma causa do estouro de `abrir` na medição 2.
- **Os outros estouros já existiam na medição 2** e estão em [O que passou da meta](#o-que-passou-da-meta).

**O `abrir` desta medição não se compara com o das anteriores.** Antes ele ia até o panorama (diagrama, mapa ou lista);
agora vai até a página inicial, que não desenha nada. O gesto que mais se parece com o `abrir` antigo é a soma de `abrir`
com `panorama`, e mesmo essa soma não inclui o tempo da pessoa nem é a mesma medida.

## Metas novas

Medianas de 3 medidas. "Antes" não existe: os gestos são novos.

| Gesto | Meta | pequena json / markdown | média json / markdown | grande json / markdown |
|---|---|---|---|---|
| `abrir` (até a página inicial utilizável) | 1,00 s | 335 ms / 296 ms | 388 ms / 363 ms | 617 ms / 690 ms |
| `arvore-abrir` (pasta "Sistemas") | 200 ms na grande | 50 ms / 50 ms | 48 ms / 47 ms | 48 ms / 47 ms |
| `arvore-filtrar` (última tecla) | 200 ms na grande | 20 ms / 23 ms | 24 ms / 25 ms | 28 ms / 25 ms |

## Panorama e visões

**Negrito** passou da meta. "não cabe: mapa" é o comportamento combinado: o JSON registra erro, porque o gesto pedia o
diagrama completo.

| Gesto | Meta (pequena / média / grande) | pequena json / markdown | média json / markdown | grande json / markdown |
|---|---|---|---|---|
| `panorama` (do clique à primeira resposta) | 2 s / 2 s / 5 s | **2,42 s / 2,42 s** (mapa) | 916 ms / 923 ms (mapa) | 936 ms / 958 ms (mapa) |
| `panorama-completo` (até o diagrama) | 10 s / — / — | 6,73 s / 6,69 s | não cabe: mapa | não cabe: mapa |
| `visao-comum` | 2 s | 270 ms / 273 ms | 331 ms / 426 ms | 1,56 s / **2,14 s** |
| `visao-central` | 2 s / 5 s / 2 s | **2,56 s / 2,58 s** | 2,68 s / 2,97 s | não cabe: mapa |
| `unidade` | 2 s | 452 ms / 610 ms | 869 ms / 1,11 s | **3,23 s / 3,34 s** |
| `interseccao` | 2 s | 301 ms / 299 ms | 456 ms / 479 ms | 1,84 s / 1,92 s |

Os gestos de visão são medidos como na medição 2: o panorama abre antes, fora do tempo, e depois vem o clique na aba
"Visões". Assim o servidor já calculou uma visão quando o clique chega. Abrir uma visão direto da página inicial, com o
servidor recém-iniciado, não foi medido.

`visao-comum` na grande variou muito entre as três medidas: de 1,17 s a 1,85 s com json e de 2,05 s a 3,15 s com
markdown. A causa não foi apurada.

## O que passou da meta

| Gesto | Onde | Agora | Meta | Medição 2 | Causa |
|---|---|---|---|---|---|
| `panorama` | pequena, json / markdown | 2,42 s / 2,42 s | 2 s | 2,49 s / 2,66 s (era o `abrir`) | a espera de 2 s antes do mapa |
| `visao-central` | pequena, json / markdown | 2,56 s / 2,58 s | 2 s | 2,64 s / 2,81 s | o layout da visão pequena, mantido por decisão |
| `unidade` | grande, json / markdown | 3,23 s / 3,34 s | 2 s | 3,74 s / 3,54 s | provável: a interface |
| `visao-comum` | grande, markdown | 2,14 s | 2 s | 2,14 s | provável: a interface |

`visao-central` na grande também tem meta (2 s) e continua sem ser desenhada. `interseccao` na grande, que passava
(2,13 s e 2,07 s), agora cabe.

## Conferências à parte, na grande

Uma medida por caso, no mesmo commit e na mesma máquina, fora do benchmark e dos JSON.

| O que | json | markdown |
|---|---|---|
| Gráficos do sistema central ao selecioná-lo (`actions`), na visão do panorama | 222 ms | 254 ms |
| Os mesmos de um sistema comum | 200 ms | 244 ms |
| Os mesmos de uma unidade | 61 ms | 69 ms |
| Fechar a pasta "Sistemas" | 56 ms | 62 ms |
| Primeira tecla do filtro (a lista com tudo) | 42 ms | 36 ms |

O pedido dos gráficos não tem meta. Ele corre em paralelo com o cartão, que não espera por ele: a seção "Gráficos"
aparece depois. Dois cliques na árvore também o fazem antes de pedir o desenho.

## Memória

Maior pico do processo do benchmark no nível 2 (servidor, threads de cálculo e o cliente do teste), por faixa: pequena,
375 MB e 393 MB (`panorama-completo`); média, 389 MB e 419 MB (`visao-central`); grande, 573 MB (`interseccao`) e
1 108 MB (`unidade`), json e markdown.

## O que não foi medido

- **O nível 1 e a linha de comando:** este trabalho não mudou o núcleo nem o cálculo das visões; valem os da medição 2.
- **Abrir uma visão, uma unidade ou uma pergunta pronta direto da página inicial,** com o servidor recém-iniciado.
- **"Ver o que cruza",** o clique duplo na árvore e a árvore com várias pastas grandes abertas.
- **Pedidos enquanto algo pesado é calculado,** outras máquinas, bases reais e o conector gbrain.

## Máquina, data e método

- **Máquina:** Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz, 15,5 GB de memória, Linux 6.18.58.1-microsoft-standard-WSL2,
  Node v22.23.2: a mesma das medições 1 e 2.
- **Sem mais nada rodando:** nenhum teste nem build ao mesmo tempo; uma faixa e um conector por vez.
- **Commit:** `f7642f1`, em 2026-12-24.
- **Comando**, para cada faixa e conector, depois de `npm --prefix apps/gui run build`:
  `node bench/run.mjs --faixa <faixa> --conector <conector> --nivel 2 --repeticoes 3 --out docs/desempenho/medicao-3-<faixa>-<conector>.json`.
- **Repetições:** 3 medidas, cada uma com servidor e página novos.
- **Raiz antiga:** contra um checkout anterior à página inicial, `panorama`, `panorama-completo`, `arvore-abrir` e
  `arvore-filtrar` saem como `naoMedido`, e `abrir` vai até a primeira coisa útil. Conferido na pequena com json, uma
  medida, fora dos JSON.
- **Bases:** as mesmas das medições anteriores, geradas com a mesma semente.
- **Nos JSON,** o campo `raiz` é `.` (o próprio checkout), sem o caminho da máquina. Nestes seis arquivos ele foi trocado
  depois da medição; desde então o `bench/run.mjs` já grava assim.

| Faixa | json | markdown |
|---|---|---|
| Pequena | [medicao-3-pequena-json.json](medicao-3-pequena-json.json) | [medicao-3-pequena-markdown.json](medicao-3-pequena-markdown.json) |
| Média | [medicao-3-media-json.json](medicao-3-media-json.json) | [medicao-3-media-markdown.json](medicao-3-media-markdown.json) |
| Grande | [medicao-3-grande-json.json](medicao-3-grande-json.json) | [medicao-3-grande-markdown.json](medicao-3-grande-markdown.json) |
