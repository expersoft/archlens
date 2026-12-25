# P05, ciclo 1: medição de performance e escala — design

- **Data:** 2026-12-10
- **Brief:** `docs/superpowers/roadmap-produto/P05-performance-e-escala.md` (itens 1 a 3 do escopo)
- **Linha:** v0 (`develop-v2`); a v1 herda pelo forward-merge
- **Estado:** rascunho para aprovação do dono

## Intenção

Saber, com números, se o archlens continua fluido do tamanho de uma empresa pequena ao de uma grande, e perceber
quando uma mudança piora isso. Hoje ninguém sabe: os exemplos têm 33 e 62 elementos, e os riscos de escala listados
no brief (releitura da base a cada 5 s, ELK na thread principal, `auto` com três layouts, CLI que lê a base inteira)
são inferidos do código, não medidos.

**Este ciclo mede e vigia. Não otimiza nada.** As correções (débito C1–C5 e M1–M4, observação da base por evento,
layout fora da thread principal) ficam para o ciclo 2 do P05, na ordem do que os números deste ciclo mostrarem
estourar o orçamento. Decisão do dono: dividir assim.

## Faixas de tamanho (decisão do dono)

A faixa tem nome de negócio e é definida por sistemas. O gerador traduz sistemas em elementos e relações com um
perfil fixo.

Cada faixa é medida nos dois conectores, `json` e `markdown` (veja abaixo).

| Faixa | Sistemas | Elementos (estimativa) | Relações (estimativa) |
|---|---|---|---|
| `pequena` | 50 | ~700 | ~900 |
| `media` | 200 | ~3 000 | ~4 000 |
| `grande` | 1 000 | ~15 000 | ~20 000 |

A estimativa vem dos exemplos (`loja-online`: 62 elementos e 78 relações; `telemedicina`: 33 e 46), ou seja, de 12 a
15 elementos por sistema e ~1,3 relação por elemento. Os números finais de cada faixa saem do gerador e ficam
registrados no relatório; não precisam bater exatamente com a tabela.

## Forma da base sintética

O uso real (palavras do dono): numa empresa grande, ninguém analisa tudo de uma vez; o foco é uma ou duas **unidades
de negócio** e a intersecção delas com as demais. Numa pequena, e às vezes numa média, olhar a empresa inteira é
normal. A base sintética precisa ter essa forma, não só esse volume.

- **Unidades de negócio são agrupamentos** (`grouping`), com os membros ligados pelo campo `group`, como em
  `examples/loja-online`. Quantidade por faixa: 3 na pequena, 5 na média, 10 na grande.
- **Cada sistema** é um `application-component` com `c4.kind: "softwareSystem"`, com containers (e alguns
  componentes) por baixo, e em volta dele os elementos das outras camadas na proporção dos exemplos: serviços de
  aplicação e de negócio, processos, atores e papéis, objetos de dados e de negócio, nós e software de sistema.
- **Relações:** a maior parte fica dentro da unidade; uma parte menor cruza unidades.
- **Sistemas centrais compartilhados** (como ERP, identidade, barramento) pertencem a uma unidade de plataforma e
  têm relações com todas as outras. São eles que fazem as visões focadas e as matrizes de impacto pesarem.
- **Determinismo:** a geração usa uma semente fixa. A mesma faixa com a mesma semente gera a mesma base, byte a byte,
  para os resultados serem comparáveis entre commits.
- **Validade:** a base gerada passa em `archlens validate` sem erro.
- **Conectores: `json` e `markdown`** (decisão do dono). A mesma base, gerada com a mesma semente, é gravada nos dois
  conectores, e todo gesto é medido nos dois. O `json` é o padrão de hoje e o dos exemplos; o `markdown` (um arquivo
  por elemento) é o caminho para bases grandes, porque o `json` num arquivo só tende a ficar em desuso quando a base
  cresce. O relatório põe os dois lado a lado. Sem git na base gerada; gbrain fica fora deste ciclo.
- **Visões salvas:** a base leva as visões que um time teria guardado, porque aplicar uma edição regenera todas elas:
  a paisagem inteira, por unidade uma paisagem recortada e uma ArchiMate `application`, uma intersecção e três visões
  de contexto. (Escolha minha.)
- A base é gerada num diretório temporário a cada execução; nenhuma base sintética é versionada.

## Os gestos medidos e os orçamentos (decisão do dono)

"Fluido" é medido do pedido até o diagrama aparecer, numa máquina de desenvolvedor comum.

| Gesto | Como o benchmark faz | Faixas | Orçamento |
|---|---|---|---|
| Abrir a base e o catálogo | registro da base aberto do zero + `GET /api/bases/:b/catalog` | todas | 1 s |
| Buscar um elemento | `GET /api/bases/:b/find` com um termo que casa com vários elementos | todas | 0,3 s |
| Visão focada num sistema comum | `POST /api/bases/:b/view`, C4 `context` com `scope` num sistema comum | todas | 2 s |
| Visão focada num sistema central | o mesmo, com `scope` num sistema central | todas | 2 s |
| Visão de uma unidade | C4 `landscape` com `groups.only: [unidade]`, e ArchiMate `application` com o mesmo recorte | todas | 2 s |
| Intersecção de duas unidades | C4 `landscape` com `groups.only: [a, b]` e `crossOnly: true` | todas | 2 s |
| Paisagem inteira | C4 `landscape` sem recorte | `pequena`, `media` | 2 s |
| Editar e aplicar um nó | `POST /plan/edit` seguido de `POST /plan/apply` com `stream: true`, como a GUI faz, até o evento `result` | todas | 2 s |
| Paisagem inteira e matriz de impacto de um sistema central | `landscape` sem recorte; ArchiMate `impact` com `anchor` no sistema central | `grande` | sem limite; veja abaixo |

**Editar e aplicar** mede o que a pessoa espera na tela: replanejar o rascunho sobre a base, gravar (no worker) e
regenerar as visões salvas, com a conferência visual quando o Chromium existe. O resultado registra também o tempo de
cada passo do fluxo (`check`, `write`, `views`), para o ciclo 2 saber onde está o custo. (Escolha minha.)

**Na faixa grande, as visões amplas só precisam funcionar** (decisão do dono): terminar sem erro e sem travar o
servidor. O benchmark de concorrência confere isso: enquanto a paisagem inteira da faixa `grande` está sendo
calculada, uma sequência de pedidos de catálogo, busca e visão de uma unidade, feitos ao mesmo tempo, tem cada um de
responder dentro do orçamento do seu gesto, contado do envio, ou seja, a espera na fila conta. Se não responder, o benchmark registra a violação; corrigir é ciclo 2.

**A CLI** (`validate`, `resolve`, `render`, `build`, `plan`, `apply`) também é medida nas três faixas, porque é o
caminho das skills. Ela não tem orçamento absoluto neste ciclo; só entra na vigilância de regressão. Para `plan` e `apply`, o gerador
grava junto da base um delta pequeno (renomear um elemento e acrescentar uma relação). Cada gesto tem limite de 10
minutos; estourar o limite ou falhar vira violação registrada no resultado, e o benchmark segue para o próximo.

## Dois níveis de medida

1. **Servidor e CLI, em Node.** Sobe o servidor da GUI em processo com `startServer`, com `plan` ligado e um provedor
   de LLM de mentira que nunca é chamado (como em `plan-routes.test.mjs`; editar e aplicar não falam com o LLM), e
   chama as rotas por HTTP local. Chama a CLI como processo. Mede com repetições, mediana e p95 registrados.
   **Frio por padrão:** cada repetição de abertura e de visão usa um registro de base e um cache de visões novos,
   porque `renderSpec` guarda o resultado e a segunda chamada mediria só o cache. O orçamento vale para o frio; o
   tempo com cache quente é registrado ao lado. Cada visão medida é conferida: não pode vir vazia, e uma visão
   recortada tem de ter menos elementos que a mesma sem recorte, para o benchmark não medir um filtro ignorado.
2. **Ponta a ponta, no Chromium.** Para os gestos com orçamento, mede o tempo do pedido na GUI até o diagrama
   aparecer no iframe, com `playwright-core`, como já faz `apps/gui/e2e/doc-perf.test.mjs`, contra o mesmo servidor em
   processo do nível 1. Sem navegador
   instalado, essa parte é pulada e o relatório diz isso.

Os orçamentos absolutos da tabela valem para o nível 2; quando ele é pulado, o relatório compara o nível 1 com os
orçamentos e marca o resultado como "só servidor".

## Comandos e resultados

- **`npm run bench`** gera as bases, roda os dois níveis e grava um arquivo JSON de resultado (commit, data, máquina,
  versão do Node, e para cada faixa e gesto: mediana, p95, número de repetições, orçamento e se passou). Também
  imprime uma tabela legível com o que estourou o orçamento. Cada linha do resultado diz a faixa, o conector e o
  gesto.
- Opções para rodar só uma faixa, só um conector ou só um nível, e para gravar a base gerada num diretório escolhido (para inspecionar
  ou abrir na GUI com `archlens serve`).
- Os resultados locais ficam fora do git. O **primeiro relatório** (os números deste ciclo, na máquina do dono, nas
  três faixas) é versionado em `docs/` como entrada do ciclo 2.

## Vigilância no CI

As máquinas do GitHub Actions têm velocidade variável, então o CI não confere orçamento absoluto. Ele vigia
**regressão relativa**:

- num PR para `develop-v2` (o job filtra pela branch de destino), ele roda o nível 1 nas faixas `pequena` e `media`
  e nos dois conectores, duas vezes no mesmo runner: uma no commit-base do PR e outra no commit do PR. Comparar no mesmo runner tira a
  diferença entre máquinas;
- o benchmark do PR roda também contra o commit-base: ele recebe a raiz do repositório a medir, e o job faz o
  checkout do commit-base noutra pasta, com as dependências instaladas lá. Assim o commit-base não precisa já ter o
  benchmark;
- o job falha quando um gesto piora mais de **25%** na mediana em relação ao commit-base, e lista quais. Gestos com
  mediana abaixo de **50 ms** nas duas medições não entram na conta, porque nessa escala o ruído do runner passa de
  25%. (Piso escolha minha.);
- a faixa `grande` e o nível 2 não rodam no CI (tempo); rodam no comando local.

O job é novo e separado da suíte; ele não deixa a suíte mais lenta.

## Fora do escopo

- Qualquer otimização (ciclo 2 do P05), inclusive o débito C1–C5 e M1–M4.
- O modo remoto e as metas do P17 (v1). O orçamento por gesto de edição gráfica (P15).
- Leitura parcial da base pelo store (P04). Mudar o algoritmo de layout.
- Mudar a semântica de qualquer visão, o formato da base ou a saída de `query --format md`.

## Critérios de aceite

- `npm run bench` gera as três faixas com semente fixa, nos conectores `json` e `markdown`; as duas gravações da
  mesma faixa têm o mesmo modelo, e cada base passa em `archlens validate`.
- O resultado tem, para cada faixa e cada conector, todos os gestos da tabela, a CLI e o teste de concorrência da faixa `grande`.
- O primeiro relatório, com os números das três faixas e a lista do que estourou, está versionado e citado na seção
  de andamento do roadmap.
- A comparação de resultados tem teste próprio com resultados fabricados (piora acima e abaixo de 25%, gesto abaixo
  do piso, gesto ausente num dos lados).
- O job de regressão roda num PR, e um PR de demonstração, não mesclado, que deixa um gesto deliberadamente mais lento
  o faz falhar. Nada de atraso artificial entra no código do produto.
- `npm run ci` e `npm run gui:test` passam; nenhuma visão muda de resultado.

## Obrigações do repositório

- **archlens-ask:** sem impacto (nada do que ele copia muda). Rodar `npm run check-ask`.
- **GUI:** o benchmark só lê e chama o servidor; não muda `render.mjs`, `query*.mjs`, `view-build.mjs` nem `store/`.
  Rodar `npm run gui:test`.
- **Documentação:** `check-docs` confere comandos citados; o novo `npm run bench` entra na documentação de quem
  contribui.

## Deixado ao construtor

- A pasta e os nomes dos módulos do gerador e do benchmark, e o formato exato do arquivo de resultado.
- A proporção exata de cada tipo de elemento por sistema, dentro do perfil acima.
- O número de repetições por gesto, desde que o job de CI caiba em poucos minutos.
- O termo de busca e quais sistemas comuns e centrais as visões focam, desde que fixos e registrados.
