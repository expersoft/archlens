# Medição de desempenho 4 (P21): aplicar sem documento nem diagramas

## Resumo

Aplicar uma edição pela GUI, na base grande sintética, deixou de gerar o `ARCHITECTURE.md` e os diagramas salvos
([P21](../superpowers/roadmap-produto/P21-documento-e-diagramas-sob-demanda.md)):

| Conector | Antes | Agora | Pico de memória do servidor |
|---|---|---|---|
| json | 141,2 s | **3,48 s** | 1 808 MB → 557 MB |
| markdown | 202,2 s | **22,1 s** | 3 368 MB → 952 MB |

O alvo era ficar perto do tempo de só conferir e gravar (3,34 s em json e 28,2 s em markdown na
[medição 2](medicao-2.md)). Os dois ficam nessa ordem de grandeza, mas a máquina aqui é outra: a comparação que vale é
entre as colunas "Antes" e "Agora".

## Por etapa

| Etapa | json antes | json agora | markdown antes | markdown agora |
|---|---|---|---|---|
| Conferir | 1,08 s | 1,02 s | 7,52 s | 5,51 s |
| Gravar | 911 ms | 863 ms | 8,79 s | 8,47 s |
| Diagramas | 78,9 s | — | 86,8 s | — |
| Resto | 60,3 s | 1,59 s | 99,1 s | 8,16 s |

- **Resto** é o total menos as outras etapas. Antes, era o documento e a releitura da base; agora, é sobretudo a releitura:
  o servidor lê a base inteira de novo antes de mostrar o resultado.
- **O que sobrou:** conferir, gravar e reler continuam proporcionais ao tamanho da base. Em markdown, gravar uma edição
  ainda passa da meta de 2 s (14,1 s até a base estar gravada). É o alvo do P04, gravação incremental.

## Método

- **Gesto:** `editar-aplicar`: edita uma propriedade no rascunho e aplica, em fluxo, até o resultado. A base não tem a opção `outputs`, o padrão.
  Quem a liga volta a pagar pelo que escolher.
- **Máquina:** contêiner de 4 núcleos, Intel(R) Xeon(R) Processor @ 2.10GHz, 15,7 GB, Linux 6.18.44, Node v22.24.0. Nada mais
  pesado rodava ao mesmo tempo.
- **Repetições:** 3 medidas depois de um aquecimento em "Agora" (mediana); 1 em "Antes", pela duração.
- **Commits:** `8d70002` (antes) e `fdbfbf1` (agora), em 2026-12-27, com o mesmo `bench/run.mjs`.
- **Comando:** `node bench/run.mjs --faixa grande --nivel 1 --repeticoes 3`, com `--excluir` em todos os outros gestos e, para o "antes", `--raiz`
  apontando para um checkout de `8d70002`.
- **Dados:** [medicao-4-antes.json](medicao-4-antes.json) e [medicao-4.json](medicao-4.json).
- **Não medido:** as faixas pequena e média, a CLI, o navegador e o conector gbrain.
