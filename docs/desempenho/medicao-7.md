# Medição de desempenho 7 (P12, entrega 2): base num PostgreSQL

## Resumo

Uma base da GUI pode morar num PostgreSQL ([P12](../superpowers/roadmap-produto/P12-conectores-remotos.md)). Na base grande sintética (14 mil elementos):

- **Gravar uma edição no banco é mais rápido que em json:** 276 ms, contra 362 ms. Com 5 ms de rede entre o servidor e o banco, 340 ms.
- **Saber se a base mudou custa quase nada:** menos de 1 ms com o banco ao lado e 19 ms com 5 ms de rede. O limite era 50 ms. Em json são 39 ms.
- **Ler a base inteira leva mais que em json,** 88 ms contra 29 ms, mas só acontece ao abrir.
- **Levar a base para o banco leva 2 a 3 segundos,** com a conferência.
- **Para quem não usa banco, nada mudou** além da variação entre rodadas.

## No banco, comparado com json

Medianas, em ms (menor e maior entre parênteses):

| | json | banco ao lado | banco a 5 ms |
|---|---|---|---|
| Ler a base inteira | 29 (27–32) | 88 (84–100) | 142 (138–164) |
| Conferir, sem mudança | 39 (33–52) | 0,5 (0–1) | 19 (18–19) |
| Ler o que mudou, com uma mudança de outra pessoa | 41 (38–50) | 28 (26–30) | 64 (62–70) |
| Gravar uma edição | 362 (340–398) | 276 (264–321) | 340 (319–393) |
| Copiar a base para o banco (`store copy`) | | 2 196 (2 122–2 229) | 2 583 (2 504–2 592) |

- **Por que conferir a 5 ms leva 19 ms:** são quatro idas e voltas: abrir a transação, dizer a organização, perguntar e fechar.
- **"Gravar" aqui é só o conector.** O gesto inteiro, na tabela de baixo, inclui preparar o plano e desenhar.

**Memória do servidor** com a base aberta, três rodadas: 292 a 300 MB em json e 304 a 305 MB no banco. É o processo inteiro, com a thread da base.

## Gestos, para quem não usa banco

Mediana de 7 (`antes → agora`, em ms):

| Gesto | json | markdown |
|---|---|---|
| Abrir | 494 → 490 | 2 526 → 2 500 |
| Buscar | 65 → 55 | 63 → 74 |
| Visão comum | 59 → 72 | 78 → 72 |
| Visão de uma unidade | 630 → 554 | 712 → 634 |
| Aplicar, até a base estar gravada | 1 151 → 1 107 | 1 572 → 1 760 |
| Aplicar, até a tela ter a base nova | 2 127 → 2 157 | 3 052 → 3 209 |

**Os 12% a mais ao gravar em markdown são variação.** Alternadas, três rodadas de cada com 5 repetições, gravar levou 1 784, 1 820 e 1 936 ms antes, e 1 601, 1 616 e
1 848 ms agora.

**Um atraso achado e tirado.** Na primeira medição, abrir estava cerca de 45 ms mais lento em json: o servidor carregava o driver do banco mesmo sem banco
configurado. Agora só carrega quem usa, e um teste garante isso. Alternadas de novo, quatro rodadas de cada: 489 a 526 ms antes e 465 a 520 ms agora.

## Método

- **No banco:** um script avulso sobre o conector, três rodadas: 15 conferências, 15 gravações e 9 mudanças de outra pessoa em cada coluna. PostgreSQL 16 na mesma
  máquina; os 5 ms são de um proxy que atrasa 2,5 ms em cada sentido.
- **Gestos:** `node bench/run.mjs --faixa grande --nivel 1 --repeticoes 7`, com `--excluir` nos gestos pesados, que esta entrega não toca; para o "antes", `--raiz` num checkout de
  `cb8db1f`.
- **Máquina:** contêiner de 4 núcleos, Intel(R) Xeon(R) Processor @ 2.30GHz, 15,7 GB, Linux 6.18.44, Node v22.24.0. Ela estava de 5% a 30% mais lenta que na
  [medição 6](medicao-6.md): compare só as colunas de um mesmo dia.
- **Commits:** `cb8db1f` (antes) e `12adb4d` (agora), em 2027-01-02. **Dados:** [medicao-7-antes.json](medicao-7-antes.json) e [medicao-7.json](medicao-7.json).
- **Não medido:** várias pessoas gravando ao mesmo tempo, PgBouncer, bancos gerenciados e o navegador.
