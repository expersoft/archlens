# Ligações pela tela

- **Data:** 2026-12-30
- **Projeto:** [P15-2](../roadmap-produto/P15-edicao-grafica-do-modelo.md), sobre a [edição no diagrama e na árvore](2026-12-30-edicao-no-diagrama-design.md) (P15-1, feita)
- **Linha:** v1 (`next`)
- **Protótipos aprovados** (privados do dono): [escolha do tipo](https://claude.ai/artifact/86hd4mZGx1xA9rVAEbbKy5), proposta A, e
  [caminhos para ligar](https://claude.ai/artifact/3saCGnDrTuoMkkVQzW3qmJ)

## Intenção

Com o P15-1 a pessoa cria elementos sem gastar tokens, mas eles ficam soltos: muitas visões não os mostram, e ligá-los exige o chat.
O P15-2 fecha o ciclo: ligar dois elementos e excluir uma ligação direto na tela, no mesmo rascunho.

O risco principal é gravar a dependência ao contrário. "Checkout usa Pagamentos" é gravado como Pagamentos *serving* Checkout; quem escolhe
*serving* saindo do Checkout inverte o sentido, e a análise de impacto passa a responder errado. Por isso a pessoa escolhe uma **frase**, e o
archlens decide tipo e sentido.

## Metas

1. **Criar e excluir relações** pela tela, em ArchiMate e C4, sem nenhuma chamada ao modelo.
2. A pessoa diz o que quer em português; tipo e sentido certos saem disso.
3. Ligar a um elemento que **não está na visão aberta**.
4. Tudo que o mouse faz, o teclado também faz; tudo que o arrasto faz, o clique também faz.
5. Mostrar, antes de excluir, quais relações há por trás de uma linha.
6. Nunca alterar uma relação existente ao tentar criar outra.
7. Nenhuma regra de modelagem na tela: frases, tipos válidos e recusas vêm do servidor, que usa o núcleo.

## Fora do escopo

- **Alterar uma relação existente** (tipo, pontas, descrição, tecnologia, ciclo de vida): pelo chat. Uma relação criada no rascunho se desfaz e se
  cria de novo.
- **Relações paralelas** (mesmas pontas e mesmo tipo): pelo chat. Exceção: leitura de paralelas existentes, que a exclusão distingue.
- **Soltar no vazio criar um elemento já ligado:** reavaliar com o arrasto em uso. Por enquanto, nada muda.
- Escolher de que lado a linha sai, dobrar linhas ou mover caixas: o layout é automático.
- Ligar a uma unidade de negócio: o núcleo não aceita (unidade é moldura, não nó).
- Ligar vários elementos de uma vez.
- Mudança no formato da base ou do delta, nas skills, na CLI ou em `references/`.
- 0.x.

## Anti-metas

- Uma ligação gravada ao contrário do que a pessoa leu no cartão.
- Um arrasto para mover o desenho que cria uma ligação.
- Excluir uma linha que resume um caminho e descobrir depois o que saiu.
- Quem só consulta ver pontos, "Ligar" ou "Excluir".

## Abordagens consideradas

**Como escolher o tipo**

| | Como | Troca |
|---|---|---|
| **A. Frases (escolhida)** | "usa", "envia dados para"…, com o tipo ArchiMate ao lado; o resto em "Mais tipos" | Tipo raro custa um clique a mais |
| B. Nomes ArchiMate e "Inverter" | *serving*, *flow*… | Exige saber o sentido de cada tipo; é onde a inversão acontece |
| C. Conforme a notação | Frases em C4, nomes em ArchiMate | A mesma ligação se cria de dois jeitos; mais caro de manter |

**Por onde ligar:** arrastar, clicar em dois, e a árvore. O dono pediu os três; todos terminam no **mesmo cartão**.

**Como saber sobre qual elemento o arrasto está**

| | Como | Troca |
|---|---|---|
| **1. A GUI pergunta ao diagrama pela ponte (escolhida)** | A GUI manda o ponto; o diagrama responde com o elemento | Uma ida e volta por quadro; o iframe continua isolado |
| 2. O diagrama faz o arrasto inteiro | Pontos e linha no SVG | Poria edição no HTML exportado e não atenderia o arrasto que sai da árvore |
| 3. Abrir a origem do iframe para a GUI ler | — | Proibido pelo modelo de ameaças |

## O que a pessoa vê

### O cartão

Abre depois de escolhidos origem e destino, junto do destino (ou da origem, se o destino não está à vista):

> **Checkout → Pagamentos**
> ◉ usa *serving*
> ○ é usado por *serving*
> ○ envia dados para *flow*
> ○ dispara *triggering*
> Mais tipos
> Detalhes (opcional): descrição, tecnologia
> Vai gravar: **Pagamentos serve Checkout.** Se Pagamentos falhar, há impacto em Checkout.
> [Ligar] [Cancelar]

- A primeira frase já vem marcada. Setas trocam, Enter liga, Esc cancela.
- **"Vai gravar"** usa a frase que o archlens já mostra ao explicar uma linha, com a consequência na análise de impacto.
- **"Mais tipos"** lista todos os tipos que o núcleo aceita para o par, cada um com sua frase e o botão **Inverter**. Os aceitos com ressalva
  dizem "pouco comum aqui"; os recusados não aparecem.
- **Detalhes** começa fechado. A descrição é o texto que a linha mostra no diagrama.
- Se um dos dois está dentro do outro, o cartão avisa: "Checkout está dentro de Loja; algumas visões não desenham esta linha."
- Se já existe a ligação contrária do mesmo tipo, informa e deixa seguir.

### Frases por par

Só entram as que o núcleo aceita **sem ressalva**, na ordem abaixo, no máximo cinco. A origem é o elemento de onde se parte.

| Par | Frases → o que grava |
|---|---|
| Ativo ou comportamento → dado (passivo) | lê, grava, lê e grava → *access* com leitura, gravação ou ambas |
| Dado → ativo ou comportamento | é lido por, é gravado por → *access* invertido |
| Dado → dado | realiza → *realization*; faz parte de → *aggregation* invertida; tem relação com → *association* |
| Tecnologia ou física → aplicação | hospeda → *assignment*; é usado por → *serving* |
| Aplicação → tecnologia ou física | roda em → *assignment* invertido; usa → *serving* invertido |
| Estrutura ativa → comportamento da mesma camada | executa → *assignment*; usa; é usado por |
| Comportamento → estrutura ativa da mesma camada | é executado por → *assignment* invertido; usa; é usado por |
| Aplicação → negócio | é usado por; realiza → *realization*; envia dados para |
| Qualquer → motivação | atende a → *realization*; influencia → *influence* |
| Motivação → qualquer | é atendido por → *realization* invertida; influencia |
| Demais (inclui sistema com sistema) | usa; é usado por; envia dados para → *flow*; dispara → *triggering* |

A primeira linha da tabela que serve ao par vale. Se nenhuma frase sobrar, "tem relação com" (*association*), que o núcleo sempre aceita. Conferida contra as regras atuais: nos 3.481 pares de tipos, só 53 caem nela (recurso com produto, por exemplo). A tabela
fica num arquivo só, para acrescentar frases sem mexer no resto. Vale igual nas duas notações.

### Caminhos (entrega 1)

**Clicar em dois.** "Ligar" entra na barra do nó, entre Novo e Excluir, com o atalho **C** (conectar); também no menu de contexto e em Detalhes. A tela entra
em **modo de ligar**:

- Uma faixa sobre o diagrama diz "Escolha a quem Checkout se liga", com a busca por nome e "Cancelar".
- O destino vem do diagrama, da árvore ou da busca. A busca alcança todos os elementos, inclusive os criados no rascunho, e marca os que estão fora
  da visão.
- No diagrama, os que podem receber ganham contorno; clicar neles escolhe, sem abrir Detalhes nem rastrear a cadeia.
- Mover, zoom e **trocar de visão** continuam valendo, para achar o destino. Esc, "Cancelar" ou trocar de base encerram.
- Não podem ser destino: a própria origem, unidades e o que o rascunho exclui.

**Menu da árvore.** "Ligar a…" no "⋯" da linha entra no mesmo modo, com o foco na busca. É o caminho completo só com o teclado e sem diagrama aberto.

**Elemento recém-criado sem ligação.** O aviso do P15-1 ("Não aparece nesta visão…") ganha o botão **Ligar**, no lugar de levar o pedido à Conversa.

### Caminhos (entrega 2)

**Arrastar no diagrama.** O nó selecionado mostra quatro pontos na borda. Puxar um deles, ou o botão "Ligar", traça uma linha até o ponteiro; o
elemento embaixo acende. Soltar nele abre o cartão. O destino também pode ser uma linha da árvore.

- Clicar num ponto, sem mover, entra no modo de ligar.
- Soltar fora de um elemento não muda nada; a tela diz isso. Esc cancela no meio.
- Arrastar o corpo do nó continua movendo o desenho.
- Os pontos têm tamanho fixo com qualquer zoom, funcionam ao toque e somem quando a barra some. Num nó pequeno demais na tela para os
  quatro, fica só o botão.
- Durante o arrasto o desenho não anda sozinho; para um destino fora da tela, o modo de ligar.

**Arrastar da árvore.** Puxar uma linha até um elemento do diagrama ou até outra linha. Só com o mouse: ao toque, o gesto rola a árvore. Perto das
bordas, a árvore rola. Menos de 5 px de movimento conta como clique, como hoje.

### Excluir uma ligação (entrega 1)

Clicar numa linha abre, no lugar do cartão atual do diagrama, um cartão da GUI com a mesma explicação. Quem pode editar vê também as relações por
trás dela:

| A linha é | O cartão |
|---|---|
| Uma relação gravada | A explicação e "Excluir" |
| Várias relações (em C4, comum) | A lista, com caixas desmarcadas; "Excluir" apaga até marcar |
| Derivada, que resume um caminho | "Esta linha não está gravada: resume o caminho abaixo", com as relações do caminho, desmarcadas |
| Só visual (dentro de outro) | Explica que vem do lugar do elemento; não há o que excluir |

- Cada relação aparece como frase, com descrição e tecnologia, para distinguir paralelas.
- Antes de confirmar, o cartão diz quem fica **sem nenhuma ligação**.
- **Se uma visão salva cita a relação como passo**, a tela não exclui e diz qual visão é. Hoje o plano não acusa isso, e a visão deixaria de abrir.
- Não há segunda confirmação: a exclusão fica no rascunho e se desfaz em Mudanças.
- **Sem o mouse:** a lista "Relações na visão", em Detalhes, abre o mesmo cartão. Para elemento fora da visão, a lista "Relações".

### Depois de cada mudança

- A ligação nova aparece com a marca de `+`, e a excluída, com a de `−`, no diagrama e em **Mudanças**, que lista cada uma com "Desfazer".
- Se a visão aberta não desenha a ligação nova, ela não troca sozinha: o aviso diz e oferece "Ver em O que muda", como no P15-1.
- **Ligar de novo o que o rascunho excluiu** desfaz a exclusão.
- **Já existe a mesma** (mesmas pontas e mesmo tipo): não cria. "Checkout já usa Pagamentos", com "Ver". Sem essa recusa o núcleo tomaria a nova pela
  existente e a alteraria sem perguntar.
- Barra, permissões, espera enquanto o chat responde, apresentação, mapa resumido e lado gravado do lado a lado seguem as regras do P15-1. No mapa
  resumido, em modo de ligar, o clique continua abrindo a unidade.

## No servidor

**Uma camada irmã de `edits`**, porque a relação não pertence a um elemento só:

```ts
interface Links { add: NewLink[]; remove: CutLink[] }
interface NewLink { from: string; to: string; type: RelationshipType; accessType?: 'read' | 'write' | 'readwrite'; description?: string; technology?: string }
interface CutLink { id?: string; from: string; to: string; type: RelationshipType; description?: string; technology?: string }
```

- Fica no rascunho como `links`, opcional. A versão do formato continua `1.0`: rascunho antigo abre na tela nova; um com `links` aberto numa versão
  anterior é recusado com mensagem, como já acontece com campo desconhecido.
- `NewLink` é identificada por origem, tipo e destino, que não se repetem na camada.
- `CutLink.id` é o id na base. Relações sem id próprio têm um derivado, e as paralelas recebem `#2`, `#3` **pela posição**. Se a base mudar, a relação é
  procurada de novo pelo id **e** pelo conteúdo; se o id passou a outra, vale o conteúdo; se ela não existe mais, a exclusão sai do rascunho sem erro.
  Sem `id`, é uma relação que só o chat propôs.

**Composição** (`composeDelta`):

| Na tela | No delta |
|---|---|
| Ligação nova | item em `model.relationships`, com a fonte da tela |
| Exclusão de relação da base | operação `remove` com o id da relação |
| Exclusão de relação só proposta pelo chat | a proposta sai do delta |

- Uma ligação com ponta que o rascunho exclui fica guardada e fora do delta; volta se a exclusão do elemento for desfeita. Uma relação cortada cuja
  ponta também sai não gera operação própria: o núcleo recusaria a segunda.
- Se a ponta é um elemento criado na tela cuja criação foi desfeita, a ligação sai junto. O cartão de excluir do P15-1 passa a contá-la.
- Renomear um elemento criado na tela pode trocar seu identificador: a ligação o acompanha.
- Se o chat também propõe remover a mesma relação, sobra uma operação só, a da tela.
- O chat pode escrever a mesma relação como `uses` ou por um nome antigo: a comparação é sempre sobre a forma canônica do núcleo.

**Respostas do plano.** A exclusão de uma relação gera uma pergunta; a confirmação na tela é a resposta. Como nas exclusões de elemento do P15-1, ela é refeita
a cada plano pela relação e pela operação, nunca pela chave.

**Conflitos com o chat**

- **A tela excluiu e depois o chat propõe a mesma relação:** "Você excluiu a ligação Checkout → Pagamentos; o chat quer mantê-la", com "Manter o meu" e
  "Usar o do chat". O que já estava proposto quando a pessoa excluiu não vira conflito.
- **A tela ligou e o chat propõe a mesma:** uma só. Se descrição ou tecnologia divergem, conflito de campo, com as mesmas opções.
- **O chat exclui um elemento que a tela ligou:** entra no conflito que o P15-1 já mostra ("O chat quer excluir X, e você mudou…"), contando a ligação.
- **A base ganhou a mesma ligação depois:** a do rascunho vira "nada muda"; se a descrição diverge, a pergunta comum do plano.

**Recusas**, conferidas ao criar e a cada plano: ponta inexistente ou excluída, unidade, origem igual ao destino, tipo que `checkRelationship` recusa, repetida, e a regra
do P15-1 de que uma edição não deixa o plano pior. Se o tipo de um elemento mudar na base e a ligação passar a inválida, ela aparece em Mudanças como conflito que só se
desfaz, e o Aplicar espera.

**Rotas** (permissão `planejar`; nenhuma usa o modelo):

- `POST …/plan/edit` ganha `link`, `unlink` (uma ou várias relações, tudo ou nada) e o desfazer de cada uma. O id que a tela manda em `unlink` vale só se a relação ainda
  tem as pontas e o tipo que ela mostrou.
- `POST …/plan/link`: para o rascunho, a origem e o destino, devolve as frases, os demais tipos nos dois sentidos (com ressalva ou não), a explicação de
  cada um, o que já existe entre os dois e se um está dentro do outro. Nada é guardado.
- `POST …/plan/line`: para as relações de uma linha, a frase e os dados de cada uma, quem ficaria sem ligação e a visão salva que a cita como passo.

O chat recebe as ligações feitas e excluídas na tela junto das outras edições, para não propor de novo.

**Núcleo.** Nada muda no comportamento. O que faltar na entrada pública (`checkRelationship`, a forma canônica da relação) é exportado por nome.

## Na tela

**Ponte** (`scripts/lib/render/messages.ts`), validada nos dois lados:

| Sentido | Mensagem | Entrega |
|---|---|---|
| diagrama → GUI | `line`: a linha clicada e onde (nula ao clicar fora) | 1 |
| GUI → diagrama | `pick`: entra ou sai do modo de ligar, com a origem e os que não podem receber | 1 |
| diagrama → GUI | `picked`: o elemento escolhido no modo de ligar | 1 |
| GUI → diagrama | `over`: um ponto da tela e um número de ordem; nulo encerra | 2 |
| diagrama → GUI | `over`: o elemento naquele ponto, ou nenhum, com o mesmo número | 2 |

- Dentro da GUI o cartão fixo da linha deixa de ser desenhado pelo diagrama; no HTML exportado continua igual. O cartão que aparece ao apontar não muda.
- `key` passa a aceitar também a tecla C, só com um nó selecionado.
- As mensagens levam só identificadores e números. O diagrama pode mentir sobre a linha ou o destino, mas o cartão da GUI mostra os nomes que ela conhece e
  nada é gravado sem confirmação. O [modelo de ameaças](../../modelo-de-ameacas.md) ganha essas linhas. O iframe segue sem origem.
- **No arrasto**, a GUI captura o ponteiro e pergunta no máximo uma vez por quadro. Ao soltar, vale a resposta ao **último** ponto, pelo número de ordem;
  sem resposta em 300 ms, é como soltar no vazio.
- O arrasto usa eventos de ponteiro, não o arrastar-e-soltar do navegador, que não atravessa um iframe sem origem de forma confiável.

**Peças novas**, cada uma no seu arquivo: o cartão de ligar, o cartão da linha, a faixa do modo de ligar com a busca, o estado do modo e, na entrega 2, os pontos e o
gesto (um só, para diagrama, botão e árvore). `App.tsx` continua em até 350 linhas.

**Tempo.** As metas do P15-1: árvore e Mudanças em até 1 s, diagrama em até 2 s, nas bases pequena e média. O cartão abre em até 300 ms, e o destino acende em até
100 ms durante o arrasto.

## Entregas

1. **Ligar por clique e excluir:** servidor inteiro, cartão de ligar, modo de ligar com busca, menu da árvore, cartão da linha, Mudanças, conflitos e aviso do elemento sem ligação.
   Já cobre todos os casos.
2. **Arrastar:** pontos na borda, arrasto pelo botão, pela árvore e até a árvore.

Um PR por entrega, para a `next`.

## Como saber que deu certo

- Sem modelo configurado, uma pessoa cria um sistema, dois containers dentro dele e uma ligação entre eles, vê a prévia, aplica, e `archlens check` passa. É o critério original do P15.
- O mesmo roteiro, só com o teclado, em C4 e em ArchiMate.
- "Checkout usa Pagamentos" grava Pagamentos *serving* Checkout, nas duas notações, e a consulta de impacto de Pagamentos traz o Checkout.
- Para **todo par de tipos de elemento**, cada frase oferecida é aceita por `checkRelationship` sem ressalva, e nenhum tipo recusado aparece em "Mais tipos".
- Ligar o que já está ligado não muda a relação existente: nem descrição, nem tecnologia, nem fonte.
- Excluir uma de duas relações paralelas tira a certa, mesmo que a base mude de ordem antes do Aplicar.
- Excluir pela tela e depois o chat propor outra exclusão: a do chat continua perguntando.
- Uma relação citada como passo de uma visão salva não é excluída, e a tela diz qual visão.
- Nenhuma edição chama o modelo: teste com um provedor que falha se chamado.
- Quem só consulta clica numa linha e lê a explicação, sem botões de edição.
- Um rascunho da versão anterior abre e aplica.
- Entrega 2, em e2e: arrastar do nó, do botão e da árvore, com zoom, em tema escuro e tela estreita; soltar no vazio, na origem e fora da janela não muda nada; arrastar o corpo do nó
  continua movendo o desenho; pontos ao toque.

## Impacto nos vizinhos

- **archlens-ask:** sem impacto; é só consulta, e nada do que ele copia muda.
- **CLI, skills, `references/`:** não mudam.
- **HTML exportado:** sem mudança visível; o script muda, portanto `npm run client` e o hash da CSP.
- **P09:** `links` vai com `edits` para as propostas no servidor.
- **Documentação:** guia, `docs/GUI.md` e modelo de ameaças.

## Riscos

| Risco | O que se faz |
|---|---|
| Frase com o sentido trocado | "Vai gravar" sempre à vista; teste de cada frase contra a direção de suporte do núcleo |
| Exclusão atingir outra relação | Id e conteúdo conferidos ao pedir, a cada plano e no Aplicar |
| Resposta de uma exclusão valer para outra | Nunca pela chave, como no P15-1 |
| Arrastar para mover e ligar sem querer | A ligação só sai dos pontos, do botão e da árvore; o cartão confirma |
| Pontos cobrirem vizinhos em diagrama denso | Só no selecionado; somem em nó pequeno |
| Modo de ligar esquecido aberto | Faixa sempre visível, com "Cancelar", e Esc |

## Decisões minhas para conferir

1. **Atalho C** (conectar) para ligar; o L já abre a legenda no diagrama.
2. **Trocar de visão não encerra** o modo de ligar: é um jeito de achar o destino.
3. **Descrição e tecnologia** já na criação, opcionais e recolhidas. Não estavam no protótipo; sem elas, a linha sai sem texto e pedir ao chat gastaria tokens.
4. **Uma ligação por par e tipo** pela tela; paralelas, pelo chat.
5. **Excluir sem segunda confirmação:** clicar em "Excluir" no cartão basta.
6. **Recusar** a exclusão de relação citada como passo, em vez de consertar a visão.
7. O **cartão fixo da linha** passa a ser da GUI, também para quem só consulta.
8. O aviso do elemento sem ligação troca a oferta da Conversa por **Ligar**.

## Fica a cargo de quem constrói

Nomes dos arquivos; textos menores; a forma exata das respostas das rotas; o tamanho dos pontos e a partir de que tamanho de nó aparecem; ordem dos tipos em "Mais tipos"; como a busca
reaproveita a que já existe.
