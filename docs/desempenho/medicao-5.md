# Medição de desempenho 5 (P04, ciclo 3): um worker por base

## Resumo

Com um worker por base, que guarda o conector e o modelo em memória ([P04](../superpowers/roadmap-produto/P04-store-assincrono.md)), aplicar uma edição
pela GUI na base grande sintética ficou mais rápido, e o servidor deixou de parar enquanto calcula o plano:

| Conector | Aplicar, antes | Aplicar, agora | Pico de memória do servidor |
|---|---|---|---|
| json | 3,00 s | **2,32 s** | 536 MB → 517 MB |
| markdown | 11,4 s | **3,53 s** | 817 MB → 692 MB |

"Antes" é o fim do ciclo 2 (PR #89). Na [medição 4](medicao-4.md), antes do P04, eram 3,48 s em json e 22,1 s em markdown.

## Por etapa

| Etapa | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Conferir | 1,03 s | 692 ms | 3,31 s | 1,07 s |
| Gravar | 626 ms | 525 ms | 2,76 s | 918 ms |
| Resto | 1,34 s | 1,11 s | 5,34 s | 1,55 s |

- **De onde vem o ganho em markdown:** antes, cada leitura e cada gravação abria um worker novo, que interpretava todas as páginas. Agora o worker
  continua aberto e só interpreta as que mudaram.
- **Até a base estar gravada** (`editar-gravar`): 1,65 s → 1,23 s em json e 6,07 s → 2,12 s em markdown, que ainda passa por pouco da meta de 2 s.

## Quem espera enquanto a base trabalha

Dez planos pedidos ao mesmo tempo, na mesma base grande, com outra rota (`/api/bases`) consultada durante todo o tempo:

| | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Um plano sozinho | 0,77 s | 0,73 s | 1,00 s | 0,69 s |
| O último dos dez | 7,99 s | 7,64 s | 10,2 s | 6,67 s |
| Pior espera da outra rota | 774 ms | **14 ms** | 2 088 ms | **12 ms** |

- **O servidor não trava mais.** Era o objetivo do ciclo.
- **Os planos da mesma base continuam em fila,** um por vez: o décimo espera os nove anteriores. Com poucas pessoas planejando ao mesmo tempo, não se nota.
  Este número é a referência para decidir se um dia vale ter mais de um worker de cálculo por base, ou baratear o planejamento.

## Subir o servidor

| | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Até responder | 0,24 s | **0,01 s** | 2,35 s | **0,01 s** |
| Até a base grande carregar | 0,24 s | 0,47 s | 2,35 s | 2,57 s |

A base leva cerca de 0,2 s a mais para carregar: é o worker abrindo e copiando o modelo para a thread que atende.

## Memória

- **Uma base grande:** não subiu na medição de aplicar. No teste dos dez planos, o pico foi de 479 para 471 MB em json e de 565 para 711 MB em markdown
  (+26%): o modelo e as páginas interpretadas ficam no worker, e o modelo também na thread que atende.
- **Vinte bases pequenas:** de 149 para **333 MB** depois de um plano em cada uma, e de 0,05 para 0,69 s para carregar todas. Cada worker aberto custa cerca
  de 25 MB, tenha a base o tamanho que tiver, e o limite é de oito abertos ao mesmo tempo. O acréscimo para aí: com mais bases, o servidor fecha o worker
  parado há mais tempo. Sem uso por 10 minutos, todos fecham.

## Método

- **Aplicar:** o gesto `editar-aplicar` da medição 4, com o mesmo comando:
  `node bench/run.mjs --faixa grande --nivel 1 --repeticoes 3`, com `--excluir` em todos os outros gestos e, para o "antes", `--raiz` apontando para um
  checkout de `e505ed8`. Mediana de 3, depois de um aquecimento.
- **Planos simultâneos, subida e as vinte bases:** um script avulso, uma rodada cada, com as bases do benchmark e, para as vinte, cópias de
  `examples/loja-online`. São ordens de grandeza, não medidas finas. A memória é a do processo inteiro (RSS).
- **Máquina:** contêiner de 4 núcleos, Intel(R) Xeon(R) Processor @ 2.10GHz, 15,7 GB, Linux 6.18.44, Node v22.24.0. Nada mais pesado rodava ao mesmo tempo.
- **Commits:** `e505ed8` (antes) e `f89af02` (agora), em 2026-12-28.
- **Dados:** [medicao-5-antes.json](medicao-5-antes.json) e [medicao-5.json](medicao-5.json).
- **Não medido:** as faixas pequena e média, o navegador e o conector gbrain.
