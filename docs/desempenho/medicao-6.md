# Medição de desempenho 6 (P12, entrega 1): conferir só no uso

## Resumo

A GUI deixou de conferir cada base a cada 5 segundos e passou a conferir quando alguém a usa
([P12](../superpowers/roadmap-produto/P12-conectores-remotos.md)). Na base grande sintética (14 mil elementos):

- **Uma base parada não custa mais leitura nenhuma,** e depois de 30 minutos sai da memória.
- **Voltar a uma base em markdown depois de uma pausa ficou três vezes mais rápido:** 2,51 s → **0,81 s**.
- **Editar logo depois de gravar, em markdown, ficou cerca de 200 ms mais lento:** 597 → 817 ms. Gravar leva o mesmo tempo. Por isso o gesto inteiro,
  editar e aplicar, subiu de 3% a 16%, conforme a rodada. Nenhum outro gesto mudou além da variação entre rodadas.
- **A memória com a base aberta quase não subiu:** 2% em json e 3% em markdown.

## O que muda ao usar

| | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Uma ação logo depois de outra | 41 ms | 41 ms | 74 ms | 70 ms |
| Uma ação depois do intervalo, sem mudança | 48 ms | 48 ms | 70 ms | **123 ms** |
| A primeira edição depois de a thread da base fechar (10 min) | 921 ms | 878 ms | 2 506 ms | **805 ms** |
| A primeira ação depois de a base sair da memória (30 min) | não saía | 430 ms | não saía | 2 165 ms |

- **Por que 123 ms:** conferir uma base em markdown é olhar a data das 14 mil páginas, cerca de 50 ms. Antes isso acontecia a cada 5 segundos, com ou sem
  ninguém na tela; agora, no máximo uma vez a cada 2 segundos de uso.
- **Por que reabrir ficou mais rápido:** a thread nova começa da cópia que o servidor já tem, em vez de ler as páginas de novo.

## Memória do servidor

| | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Base aberta, com a thread dela | 300 MB | 310 MB | 425 MB | 436 MB |
| Thread fechada | 218 MB | 214 MB | 224 MB | 220 MB |
| Base fora da memória | não saía | **169 MB** | não saía | **177 MB** |

## Gestos

Mediana de 7 (`antes → agora`, em ms):

| Gesto | json | markdown |
|---|---|---|
| Abrir | 407 → 432 | 1 980 → 2 007 |
| Buscar | 51 → 54 | 55 → 59 |
| Visão comum | 46 → 48 | 40 → 47 |
| Visão de uma unidade | 456 → 467 | 472 → 470 |
| Aplicar, até a base estar gravada | 929 → 956 | 1 297 → 1 286 |
| Aplicar, até a tela ter a base nova | 1 769 → 1 786 | 2 362 → **2 501** |

**De onde vêm os 200 ms em markdown.** O gesto edita e aplica. Medidas em separado, com a conferência ligada e desligada, em três rodadas de cada:

| | antes | agora | agora, sem conferir |
|---|---|---|---|
| Editar | 593, 630 e 597 ms | 794, 838 e 817 ms | 601, 641 e 598 ms |
| Aplicar | 1 617, 1 785 e 1 836 ms | 1 632, 1 723 e 1 699 ms | 1 706, 1 805 e 1 688 ms |

A edição que vem mais de 2 segundos depois de uma gravação confere a base, encontra os arquivos que a própria GUI gravou e pede que a thread dela olhe
as páginas de novo. Antes, o relógio fazia isso por fora do pedido. Dá para evitar, se um dia incomodar.

## Método

- **Gestos:** `node bench/run.mjs --faixa grande --nivel 1 --repeticoes 7`, com `--excluir` nos gestos pesados, que esta entrega não toca; para o "antes",
  `--raiz` num checkout de `49e1369`. Mediana de 7, depois de um aquecimento. A faixa de 3% a 16% vem de seis comparações do mesmo gesto, com 5 ou 7
  repetições.
- **Uso e memória:** um script avulso, três rodadas de cada, com intervalos encurtados para não esperar os 10 e os 30 minutos. A memória é a do
  processo inteiro (RSS), depois de uma coleta de lixo.
- **Máquina:** contêiner de 4 núcleos, Intel(R) Xeon(R) Processor @ 2.10GHz, 15,7 GB, Linux 6.18.44, Node v22.24.0. Nada mais pesado rodava ao mesmo tempo.
- **Commits:** `49e1369` (antes) e `daa2ffd` (agora), em 2027-01-02. Depois disso só mudou o que acontece numa queda de contato e, num gbrain, ao gravar.
- **Dados:** [medicao-6-antes.json](medicao-6-antes.json) e [medicao-6.json](medicao-6.json).
- **Não medido:** as faixas pequena e média, o navegador, o conector gbrain e pastas de rede.
