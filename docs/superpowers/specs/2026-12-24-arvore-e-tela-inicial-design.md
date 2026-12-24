# Árvore da arquitetura e tela inicial da GUI (P20)

**Linha:** v0, como exceção decidida pelo dono em 2026-12-23 · **Plano de origem:**
[P20](../roadmap-produto/P20-arvore-da-arquitetura-e-tela-inicial.md) · **Referência visual:** protótipo clicável aprovado em 2026-12-24
(proposta "Combinada"), descartável e fora do repositório. Este documento basta sem ele.

## Por quê

Nas palavras do dono: "quero ter várias possibilidades de entender a arquitetura da empresa". São quatro: pergunta em texto, visões (montadas e
sugeridas), panorama de cima para baixo e navegação pelos nós em hierarquia, como no Archi ou no BOC. Hoje a GUI escolhe pela pessoa: abre no
panorama. E a quarta porta quase não existe: a árvore fica embaixo da lista de visões, não mostra as unidades de negócio, e um clique troca
o diagrama.

Uma unidade pode montar uma oferta que depende de funcionalidades de outras. A navegação precisa mostrar esse cruzamento.

## Metas

1. Abrir uma base, de qualquer tamanho, mostra uma página inicial com as quatro portas. Nenhum diagrama é pedido.
2. O panorama fica a um clique.
3. Uma árvore em aba própria leva a qualquer elemento e aos gráficos dele.
4. Dá para ver o que uma unidade usa das outras e o que cruza entre duas ou mais.

**Fora do escopo:** a trilha em colunas (proposta C); editar pela árvore (P15); acelerar o desenho; mudar o modo Planejar; mudar o formato da
base ou o núcleo (`scripts/lib`).

**Seria um fracasso se:** a pessoa precisasse de mais cliques que hoje para chegar ao panorama; a árvore travasse numa base de 1 000 sistemas; ou a
página inicial virasse um painel de números.

## O que o dono decidiu

- Página inicial da proposta C, árvore da A na lateral, "Usa de outras unidades" e cruzamento da B.
- Árvore parecida com a do Archi: pastas por camada.
- "Unidades de negócio" é a primeira pasta, acima das camadas. Um elemento pode aparecer na unidade e na camada.
- Um clique mostra detalhes e gráficos; dois cliques abrem o gráfico principal.
- "O que cruza" inclui elementos de uma terceira unidade que dependem de ambas.
- A página inicial vale para qualquer tamanho de base, e "Início" volta a ela.
- Sem unidades cadastradas, a pasta delas não aparece.
- O Explorador vira a aba "Visões", só com a lista de visões.

## Tela

### Faixa de ícones à esquerda

Quatro botões, nesta ordem: **Início**, **Árvore**, **Visões**, **Conversa** *(ordem pedida depois da implementação)*. Início age sobre o centro; os outros três abrem ou fecham a lateral, como
hoje. Sem preferência guardada, a lateral abre na Árvore. `Ctrl+B` continua igual.

### Página inicial

Ocupa o centro. De cima para baixo:

1. Título "Por onde você quer entender *nome da base*?" e uma linha com o total de unidades, ofertas e sistemas (sem os que forem zero).
2. **Pergunta em texto.** Com modelo de linguagem, envia para a Conversa, como a caixa de lá. Sem modelo, o campo busca elemento pelo nome e diz isso.
3. **Até duas perguntas prontas**, montadas da própria base e respondidas sem modelo: "O que sustenta *oferta*?" e "Quem depende de *sistema*?".
   A oferta e o sistema são os de mais relações diretas; empate, ordem alfabética. Sem oferta ou sem sistema, a pergunta some.
4. Três colunas:
   - **De cima para baixo:** "Panorama da empresa" e as unidades. Com mais de 8, as 8 primeiras e "Ver todas na árvore".
   - **Pelos nós:** as pastas da árvore que têm elementos, com a contagem. Clicar abre a aba Árvore nessa pasta.
   - **Visões prontas:** até 6, as salvas primeiro, marcadas "salva" ou "sugerida", e "Ver todas" (abre a aba Visões).

O panorama aberto é o que `pickInitialView` escolhe hoje; sem nenhuma landscape, o item some. Coluna vazia some. Uma base sem elementos mostra só o
título e "Esta base ainda não tem elementos."

Voltar ao Início não apaga o histórico: a trilha e a lista de passos continuam, e clicar num passo volta a ele. Trocar de base leva ao Início da outra.
No Início, os botões de notação ficam desabilitados e um desenho em andamento é cancelado.

### Aba Árvore

Um campo "Filtrar a árvore", um seletor "Todas as unidades" (some sem unidades) e a árvore.

**Unidades de negócio** (cada `grouping` da base). Dentro de cada uma, só as pastas com conteúdo:
as pastas de tipo abaixo, com os elementos dela, e **Usa de outras unidades**, separada pela unidade de origem.

**Camadas**, com pastas por tipo:

| Camada | Pastas |
|---|---|
| Motivação, Estratégia, Implementação | uma pasta por tipo que existir |
| Negócio | Ofertas (produtos e contratos), Serviços, Processos e funções, Pessoas e papéis, Informações |
| Aplicação | Sistemas, Serviços e funções de aplicação, Dados |
| Tecnologia e física | Nós e software, Serviços de tecnologia, Redes, Artefatos |

Um tipo sem pasta prevista entra em "Outros" da camada: nenhum elemento fica fora da árvore (as unidades só aparecem na pasta
delas). Dentro da pasta, a hierarquia é a do `parent`
(sistema, containers, componentes), em ordem alfabética natural. Um elemento com pai aparece só debaixo do pai. Nas camadas, cada elemento aparece uma
vez, com a unidade como etiqueta discreta. "Sistemas" traz os componentes de aplicação sem pai, os externos com a etiqueta "externo".

- **Unidade de um elemento:** o `group` dele ou o herdado do ancestral mais próximo (a regra de `references/notation.md`).
- **Usa de outras unidades:** elementos de outra unidade que sustentam **diretamente** algum elemento desta, pela direção de `supportDirection`
  (inclui `flow` e `triggering`; relação sem direção de suporte não conta). Um container aparece com o nome do sistema ao lado.
- **Seletor de unidade:** com uma escolhida, somem a pasta "Unidades de negócio" e os elementos das outras; pastas vazias somem.
- **Filtro:** por nome ou id, sem distinguir acento nem maiúscula. Troca a árvore por uma lista com tipo e unidade; mostra 100 e diz quantos faltam.
- **Aposentados** (`retired`) aparecem com essa etiqueta. Uma unidade aposentada não pode ser marcada, porque as visões a recusam.

A primeira abertura mostra "Unidades de negócio", "Negócio" e "Aplicação" abertas em um nível. O que está aberto vale enquanto a base não muda.

### Clique, dois cliques, teclado

| Gesto | Efeito |
|---|---|
| Um clique num elemento ou unidade | seleciona e mostra o cartão. **Não troca o diagrama** (hoje troca). Se está na visão aberta, destaca nela |
| Dois cliques, ou `Enter` | abre o gráfico principal |
| Um clique numa pasta, ou `←` `→` | abre ou fecha |
| Dois cliques numa pasta, ou `Enter` | abre o diagrama do que há nela *(pedido depois da implementação; as regras estão no guia da GUI)* |
| `↑` `↓`, `Home`, `End` | anda pela árvore |
| `Espaço` | o mesmo que um clique; numa unidade, também marca ou desmarca |

A árvore segue o padrão `tree` da ARIA, com foco visível e contraste como no P19. O primeiro clique age na hora: não espera para saber se virá o segundo.

**O cartão é o que já existe, à direita.** No protótipo os detalhes ficavam embaixo da árvore; ter dois lugares para o mesmo conteúdo confundiria. O cartão
ganha **Gráficos**, a primeira seção, com as mesmas ações do menu do nó no diagrama (`actionsFor`), inclusive os submenus. O cartão também aparece
sobre a página inicial.

**Gráfico principal**, marcado pelo servidor em `actionsFor` (o front não repete a regra):

| Elemento | Gráfico |
|---|---|
| Unidade | Abrir grupo |
| Unidade sem sistema nem pessoa | Abrir grupo em camadas, em ArchiMate; vazia ou aposentada, nenhum *(decisão da implementação)* |
| Sistema | Contexto |
| Container ou componente | o do pai, com foco nele |
| Tecnologia e física | Quem depende |
| Os demais | Do que depende |

A notação em uso prevalece *(pedido depois da implementação)*: com uma visão ArchiMate na tela, ou como última visão aberta quando se está na página
inicial, o principal de sistema, container e componente é **Ver em ArchiMate (camadas)**. Os gráficos em C4 continuam no cartão.

Sem o gráfico da tabela (ninguém depende, por exemplo), vale "Ver em ArchiMate (camadas)". Isso não muda o clique duplo no diagrama.

### O que cruza

Cada unidade tem uma caixa de marcar. Com duas ou mais marcadas, um botão "Ver o que cruza (N unidades)" aparece acima da árvore. A visão traz, só com
relações diretas:

1. os elementos das unidades marcadas ligados a elementos de outra unidade marcada;
2. os elementos de fora delas (de outra unidade ou sem unidade) sustentados por elementos de pelo menos duas das marcadas, com esses elementos.

O título é "*A* e *B*: o que cruza". As molduras das unidades ficam ligadas. Sem nada a mostrar, a visão não abre e a árvore diz "Nada cruza entre
*A* e *B*". Vista em C4, mostra só os sistemas e pessoas da mesma lista; sem nenhum, a troca fica desabilitada.

**Limite conhecido:** onde só os sistemas têm unidade, as ofertas não entram, porque raramente se ligam direto a um sistema. Para elas, o caminho é "Do que
depende".

## Como se encaixa no código

- **Catálogo** (`apps/gui/server/catalog.mjs`): cada elemento ganha a unidade efetiva, o status e se é externo; a resposta ganha, por unidade, os ids de "Usa de
  outras unidades", e as perguntas prontas. É calculado uma vez por versão da base.
- **`apps/gui/server/navigation.mjs`:** a marca do gráfico principal e a função que monta a visão do cruzamento, exposta por uma rota.
- **A visão do cruzamento usa campos que já existem:** `{ notation: "archimate", viewpoint: "custom", layers: [], include: [ids], derive: false,
  groups: { frames: true } }`. Em C4: `landscape` com `focus: [ids]`, `depth: 0` e molduras. `focus` **não** recorta uma visão ArchiMate sem
  âncora: usá-lo ali traria a base inteira.
- **Front:** a página inicial, a árvore e a lista de visões são componentes separados; `Explorer.tsx` se divide nos dois últimos. A montagem da árvore a partir
  do catálogo é uma função pura, testável sem tela.
- **Segurança:** nada muda no iframe nem na CSP.

## Desempenho

Medido em 2026-12-24 nas bases sintéticas: "Usa de outras unidades" leva até 28 ms na grande (14 053 elementos, 11 unidades, até 37 itens por unidade), e o
cruzamento de duas unidades tem de 12 a 16 elementos. Metas:

| Gesto | Meta, nas três faixas |
|---|---|
| Abrir até a página inicial utilizável, no navegador, com o servidor no ar | 1 s |
| Abrir ou fechar uma pasta, na grande | 200 ms |
| Filtrar, a cada tecla, na grande | 200 ms |

A pasta "Sistemas" da grande tem cerca de 1 000 linhas. Como cumprir a meta (desenhar só o visível ou em partes) é escolha de quem constrói.

No benchmark, `abrir` passa a ir até a página inicial, e o panorama ganha gesto próprio, a partir do clique, com as metas que `abrir` e
`abrir-completo` têm hoje. Os números antigos de `abrir` não se comparam com os novos; o relatório precisa dizer isso.

## Pronto quando

- Abrir uma base não faz nenhum pedido a `/view`, nas três faixas, e as metas acima estão medidas e relatadas.
- O panorama abre com um clique a partir da página inicial.
- Todo elemento da base, menos as próprias unidades, aparece exatamente uma vez nas pastas de camada.
- Os gráficos do cartão são os do menu do nó.
- Uma oferta de uma terceira unidade que depende das duas marcadas aparece em "o que cruza"; um teste prova.
- A árvore é usável só pelo teclado.
- Base sem unidades, sem visões, sem modelo de linguagem e vazia: cada caso tem teste.
- `docs/GUI.md`, o [desenho da GUI](2026-10-28-archlens-gui-design.md), o CHANGELOG e o roadmap estão atualizados.
- `npm run ci`, `npm run gui:test` e o e2e passam. archlens-ask: sem impacto esperado, a confirmar no PR.

## Deixado a quem constrói

Ícones e espaçamentos dentro da identidade do P19; nomes internos e formato exato das rotas; como a árvore se comporta em janela estreita, desde que use a
lateral de hoje.
