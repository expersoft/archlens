# P05, ciclo 2: performance e visões grandes demais — design

- **Data:** 2026-12-23
- **Brief:** `docs/superpowers/roadmap-produto/P05-performance-e-escala.md` (itens 6 e 9 do escopo e parte do 4)
- **Números:** `docs/desempenho/medicao-1.md` (ciclo 1) e as sondas deste documento
- **Linha:** v0 (`develop-v2`)
- **Estado:** aprovado pelo dono em 2026-12-23, com o método rápido só nas visões C4 grandes

## Intenção

O archlens deve continuar útil do tamanho de uma empresa pequena ao de uma grande. Hoje a GUI abre no panorama e, com
200 sistemas ou mais, nunca mostra um diagrama. O uso real, nas palavras do dono, é focar uma ou duas unidades de negócio
e a intersecção com as demais; ver a empresa inteira é legítimo na pequena e até na média, não na grande.

**Objetivos**

1. Nenhuma visão deixa a tela vazia, trava a GUI ou derruba o servidor.
2. O que cabe fica rápido.
3. Aplicar uma edição sempre atualiza o que pode ser atualizado e diz o que não pôde.

**Fora deste ciclo:** escolher a tela inicial e a árvore lateral (P20); leitura parcial da base (P04); trocar o motor de
layout; o débito C1–C3 e C5 (Chromium) e M1–M4 (turnos do modelo).

**Seria um fracasso** se os diagramas pequenos de hoje mudassem de aparência ou se um resumo se passasse pelo diagrama
completo.

## O que as sondas mostraram

Uma execução cada, na máquina do ciclo 1, algumas em paralelo. Servem para comparar opções, não como medição. As
caixas e linhas são as da visão; "tela" é o tamanho do desenho.

| Visão | Opção | Tempo | Cruzamentos | Dobras | Tela |
|---|---|---|---|---|---|
| Panorama, pequena (106/232) | posicionamento atual | 60,5 s | 1 369 | 1 204 | 11 026 × 5 424 |
| | posicionamento rápido | **5,7 s** | 1 369 | 630 | 15 710 × 6 017 |
| Matriz, pequena (340/435) | `auto` (hoje) | 159 s | | | |
| | só `bands-flow` | 143 s | 3 616 | 1 088 | 10 268 × 16 500 |
| | só `flow` | 12,6 s | 1 833 | 756 | 4 920 × 14 075 |
| | `flow` com posicionamento rápido | **6,4 s** | 1 833 | 716 | 5 622 × 17 734 |
| Aplicação de uma unidade, grande (800/1 164) | `auto` (escolhe `bands-flow`) | 9,9 s | 3 628 | 1 946 | 11 836 × 24 784 |
| | só `flow` | **3,9 s** | 5 696 | 1 758 | 11 000 × 22 066 |
| Panorama, média (406/865) | posicionamento rápido, pilha de 64 MB | mais de 260 s | | | |

- **Posicionamento** é a opção `nodePlacement` do ELK: hoje `NETWORK_SIMPLEX`; a rápida é `BRANDES_KOEPF`. Ela não muda
  os cruzamentos e reduz as dobras, mas o panorama fica 42% mais largo, com texto menor no enquadramento inicial.
- **A causa da matriz lenta está confirmada.** Cerca de 90% do tempo é do roteador de linhas do estilo `bands-flow`
  (`gridRouter`, em `scripts/lib/layout.mjs`): uma busca de caminho numa grade de 1,7 milhão de células, para 98 linhas.
  Reaproveitar a memória entre as linhas não ajudou (169 s contra 172 s lado a lado, desenho idêntico). O relatório do ciclo 1 já
  apontava o layout, como hipótese.
- **Nessa matriz o tempo é gasto à toa:** `bands-flow` sai com quase o dobro dos cruzamentos de `flow` e o `auto` o descarta.
- **O panorama completo da média não deve sair em tempo útil** com este motor, nem com mais pilha.

## 1. Layout mais rápido

Decisão do dono, depois de ver um protótipo lado a lado: **o posicionamento rápido vale só para visões C4 grandes**.

- **C4 acima de 60 caixas ou 120 linhas** usa o posicionamento rápido. Abaixo disso o desenho é idêntico ao de hoje; os
  exemplos do repositório têm no máximo 35 caixas e 43 linhas. Efeito aceito: o panorama da pequena passa a correr de cima
  para baixo e fica mais largo (texto inicial de 2,2 para 1,5 px), com metade das dobras e os mesmos cruzamentos. Manter
  o sentido antigo foi testado e saiu pior: o dobro da altura.
- **ArchiMate mantém o posicionamento atual.** Nos exemplos, o rápido mudaria o estilo escolhido em 3 de 11 visões, sem
  ganho de tempo relevante.
- **O `auto` abandona `bands-flow` quando o roteamento seria caro.** O custo é linhas entre camadas × células da grade,
  conhecido antes de rotear; o limite corresponde a cerca de 10 s de roteamento. Quem pede `bands-flow` na visão continua
  recebendo esse estilo. A matriz da pequena não muda de desenho, porque `flow` já vence. A aplicação de uma unidade na
  grande também não: tem uma camada só, sem linhas a rotear.
- **Ainda não testado em tamanho grande:** camadas de negócio e tecnologia, visão em camadas completa, suporte ao produto,
  aninhadas e com molduras. A regra só vale depois de comparar o desenho com e sem ela nessas visões. Se alguma piorar
  de forma visível, o dono decide.
- **Ordenação dos nós:** `scripts/lib/query-archimate.mjs` e `scripts/lib/query-c4.mjs` trocam o `indexOf` dentro do
  `sort` por um mapa de posições. Mesma ordem, sem custo quadrático. É o que domina o `ARCHITECTURE.md` na média.

## 2. Visão grande demais

### Quando

Antes do layout, um estimador olha o número de caixas e de linhas da visão e responde se ela **cabe**: se deve sair em até
20 s na máquina de referência. Os limites ficam em constantes num só lugar, com a medição que os justifica. O panorama da
pequena precisa caber; o da média, pelas sondas, não.

A estimativa pode errar, então o cálculo na GUI tem também **limite de tempo de 30 s**. Quem passa dele, estoura a pilha
ou a memória recebe o mesmo tratamento de quem não cabe, e o resultado fica guardado até a base mudar: a GUI não tenta de
novo sozinha.

### O que aparece: o mapa resumido

- **Uma caixa por unidade de negócio** (elemento `grouping`) com o nome e o número de sistemas que ela tem na visão. Em
  visões sem sistemas, o número de elementos.
- **Uma linha por par de unidades** com o número de relações entre elas, somados os dois sentidos.
- **O que não tem unidade** fica numa caixa "Sem unidade", que não se abre como recorte: leva à lista de sistemas.
- **Um aviso fixo diz que é um resumo**, com os números da visão completa. Exemplo: "Mapa resumido: a visão completa tem
  406 caixas e 865 ligações".
- **Clicar numa unidade** abre a mesma visão recortada nela (`groups.only`). **Selecionar duas ou mais** e escolher
  "Abrir seleção" mostra as unidades e as ligações entre elas. O recorte entra no histórico de navegação como qualquer visão.
- **"Desenhar tudo mesmo assim"** calcula a visão completa com limite de **5 min**. O mapa continua na tela e utilizável,
  com o tempo decorrido e "Cancelar". Se não der, o aviso diz se foi tempo, memória ou erro.
- **Na matriz de impacto**, a tabela, que não depende do desenho, continua disponível junto do mapa.

O mapa vale para toda visão que não cabe, não só para o panorama.

### Sem unidades, ou com uma só

No lugar do mapa aparece a **lista de sistemas** da visão, com filtro por nome e o número de ligações de cada um, do mais
ligado para o menos. Clicar abre o contexto do sistema. O mesmo vale para o recorte de uma unidade que ainda não caiba.

### Onde fica

O estimador e o resumo são funções puras do núcleo, usadas pela GUI, pela CLI e pela página salva. **Não há tipo de visão
novo, nem campo novo no spec ou nos formatos da base.** O mapa é desenhado pelo mesmo renderizador, no mesmo iframe sem
origem, e conversa com a GUI só pela ponte.

## 3. Cálculo fora da thread do servidor

- As visões da GUI (tela, prévia do plano, pergunta em texto e diagramas do aplicar) são calculadas em **worker threads**,
  com limite de memória e de tempo. Encerrar o worker é o que implementa o limite e o "Cancelar".
- **Uma visão pesada não atrasa as leves:** "Desenhar tudo" e o aplicar não ocupam o lugar das visões interativas.
- Dois pedidos da mesma visão na mesma versão da base compartilham o cálculo. Se um cancela, o outro continua.
- Trocar de visão abandona o cálculo da anterior se ninguém mais o espera.
- O cache atual continua. A chave passa a separar mapa de visão completa.

## 4. Aplicar e gerar páginas

- `renderViews` trata cada visão por si. Uma falha não impede as outras.
- **Na página salva, a visão que não cabe entra como mapa resumido**, com o aviso. A que falhar por erro sai da
  página e é listada num aviso fixo, com o nome e o motivo.
- O resultado do aplicar na GUI ganha a lista do que virou mapa e do que falhou, com o motivo. O servidor passa a
  registrar o erro original no log, sem expor caminhos da máquina na resposta.
- **CLI:** `render`, `build` e `deliver` seguem a mesma regra e imprimem um aviso por visão resumida. `--full` força o
  desenho completo. Visão resumida não é erro. Visão que falhou grava a página e sai com código 1. Modelo inválido ou
  nenhuma visão com conteúdo continuam recusando a página, como hoje.
- **Mudança em relação ao combinado na conversa:** lá, o diagrama antigo ficaria marcado como desatualizado. Todas as
  visões salvas vivem numa página só (`architecture.html`), e manter um desenho velho dentro dela misturaria duas versões da
  base. O mapa atualizado no lugar é mais simples e nunca mente.

## 5. Releitura da base (acréscimo proposto)

Na grande com markdown, abrir uma unidade leva 1,16 s no servidor e 10,2 s no navegador. É o uso principal, no formato que
o dono espera ver crescer, e nenhum dos itens acima o resolve. A hipótese é a releitura da base inteira a cada 5 s na
thread que atende os pedidos, cerca de 4,2 s por leitura.

1. Confirmar a causa com um perfil, antes de mudar qualquer coisa.
2. Confirmada, reler fora da thread principal, como já se faz com bases remotas, e só quando a data ou o tamanho de algum
   arquivo mudar.
3. Se a causa for outra, registrar no relatório e trazer ao dono; não ampliar o ciclo por conta própria.

## Orçamentos

O orçamento de 2 s aprovado no ciclo 1 **não é alcançável** para o panorama completo da pequena nem para regenerar todos os
diagramas. A proposta separa a primeira resposta do resultado completo:

| Gesto | Hoje (json) | Orçamento proposto |
|---|---|---|
| Abrir a GUI, pequena: algo útil na tela | 57 s | 2 s: o mapa, enquanto o panorama é desenhado |
| Abrir a GUI, pequena: panorama completo | 57 s | 10 s |
| Abrir a GUI, média e grande: mapa | não aparece | 2 s na média, 5 s na grande |
| Contexto do sistema central, média | 7,5 s | 5 s |
| Matriz de impacto, pequena | ~2 min | 20 s, com o mapa e a tabela em 2 s |
| Matriz de impacto, média e grande: mapa e tabela | falha | 5 s na média, 10 s na grande |
| Aplicação de uma unidade, grande | 10,3 s | 15 s, com o mapa ou a lista em 5 s |
| Editar e aplicar: base gravada | ~0,2 s de ~73 s | 2 s |
| Editar e aplicar, pequena: `ARCHITECTURE.md` e diagramas | 73 s | 60 s, com a GUI utilizável |
| `apply` na CLI, média | 110 s | 15 s |
| Pedido leve durante um cálculo pesado | não medido | 500 ms |

Para isso, **o que cabe mas passa de 2 s mostra o mapa enquanto é desenhado** e o troca pelo diagrama quando fica pronto,
sem tirar a pessoa do lugar se ela já navegou. Os demais orçamentos do ciclo 1 continuam. Os valores são metas: o que não for
alcançado aparece no relatório com o número medido, sem afrouxar o limite em silêncio.

## Verificação

- **Diagramas pequenos inalterados:** os snapshots e os exemplos existentes não mudam. Um teste cobre os dois lados do limiar.
- **Resumo correto:** contagens conferidas contra a visão completa; elemento sem unidade; base sem unidades; uma só unidade;
  recorte que ainda não cabe.
- **Falhas:** visão que lança erro no meio de uma página, limite de tempo, memória esgotada no worker, cancelamento, base que
  muda durante o cálculo. Em todas, o servidor continua respondendo.
- **GUI no navegador (e2e):** abrir a base média, ver o mapa, abrir uma unidade, abrir duas, desenhar tudo e cancelar.
- **Aparência:** comparação lado a lado do panorama, do contexto central e da matriz já vista e aceita pelo dono. Faltam as
  visões ArchiMate grandes da seção 1.
- **Medição 2:** o benchmark roda de novo nas três faixas e nos dois conectores, em `docs/desempenho/medicao-2.md`, ao lado
  da 1. O job de CI passa a incluir os gestos pesados que couberem no tempo dele.

## Obrigações do repositório

- **archlens-ask:** reavaliar no PR. A expectativa é "sem impacto", porque resolução de visões, specs e `query --format md`
  não mudam. `npm run check-ask` confere.
- **GUI:** muda; `npm run gui:test` e o e2e. A ponte com o iframe não muda: a seleção de unidades
  fica na barra da GUI. Continuam proibidos
  `allow-same-origin`, manipuladores `on*=` e recursos externos.
- **CLI:** `--full` entra na documentação de comandos (`check-cli-doc`).
- **Skills:** avaliar se `archlens-query` precisa citar o mapa resumido e o `--full`.

## Decisões minhas, para conferência

- Limites de 20 s (cabe), 30 s (cálculo normal) e 5 min ("Desenhar tudo").
- Na página salva, o mapa no lugar do diagrama antigo.
- `--full` na CLI, e código de saída 1 só para erro, não para resumo.
- "Sem unidade" leva à lista de sistemas, em vez de abrir como recorte.
- O acréscimo da seção 5.

## Deixado para quem constrói

Número de workers, forma de passar o modelo a eles, valores dos limiares (com a medição registrada), protocolo das mensagens
de progresso e desenho visual do mapa dentro da identidade do P19.
