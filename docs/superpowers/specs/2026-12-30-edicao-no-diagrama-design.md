# Edição no diagrama e na árvore

- **Data:** 2026-12-30
- **Projeto:** [P15-1](../roadmap-produto/P15-edicao-grafica-do-modelo.md), sobre a [tela única](2026-12-29-tela-unica-design.md) (P22, feita)
- **Linha:** v1 (`next`)
- **Protótipo aprovado:** barra de ícones no nó e criação pela árvore
  (https://claude.ai/artifact/XuaG4TAV35fBwm33nExSZH, privado do dono)

## Intenção

Mudanças simples não devem gastar tokens. Hoje, criar um processo, corrigir um nome ou aposentar um sistema exige
pedir ao chat, que chama o modelo para fazer algo que a pessoa já sabe exatamente como quer. A tela só edita
propriedades e documentação.

Com o P15-1, a pessoa faz essas mudanças onde está olhando: no nó do diagrama ou na linha da árvore. Tudo entra no
mesmo rascunho do chat, aparece marcado no diagrama e só vai para a base no Aplicar.

## Metas

1. **Criar, renomear (com a descrição), mudar o ciclo de vida e excluir** elementos pela tela, sem nenhuma chamada ao modelo.
2. Funcionar igual em **ArchiMate e C4**: o mesmo rascunho, os mesmos gestos.
3. Criar vários elementos seguidos sem tirar a mão do teclado.
4. Mostrar o impacto **antes** de excluir ou aposentar, inclusive o que a notação aberta não desenha.
5. Tela e chat no mesmo elemento: conflito visível, nunca sobrescrita em silêncio.
6. Nenhuma regra de modelagem repetida na tela: tipos, encaixes, nomes repetidos e impacto vêm do servidor, que usa o núcleo.

## Fora do escopo

- **Relações** (criar e excluir): P15-2. A barra já reserva o lugar do "Ligar".
- **Mover de pai ou de unidade, trocar o tipo, desfazer/refazer geral:** P15-3, depois da 1.0.0. Até lá, pelo chat.
- Tecnologia, etiquetas e campo "externo" na criação: pelo chat. Propriedades e documentação já se editam em Detalhes.
- Editar visões (o que entra, título, agrupamento).
- Posição livre dos nós.
- Base gbrain no modo MCP: continua sem planejamento, portanto sem edição.
- Mudança no formato da base ou do delta, nas skills, na CLI ou em `references/`.
- 0.x.

## Anti-metas

- Uma edição da tela chamar o modelo.
- Criar um elemento e, sem aviso, alterar outro que já existia.
- Alguém excluir sem saber o que some junto.
- Quem só consulta ver botões de edição.

## Abordagens consideradas

**Onde editar**

| | Como | Troca |
|---|---|---|
| **1. Barra de ícones no nó, mais a árvore (escolhida)** | Os ícones aparecem sobre o nó selecionado; a árvore cria no lugar certo | O gesto fica perto do que se olha; exige que o diagrama informe a posição do nó |
| 2. Botões no painel de Detalhes | Tudo à direita | Mais simples de fazer, mas longe do nó e com muitos botões |
| 3. Paleta de símbolos embaixo do diagrama | Escolhe o tipo e depois o lugar | Boa para desenhar do zero; ruim para corrigir, e ocupa o diagrama |

O dono comparou as três em protótipos e escolheu a 1, com a criação pela árvore.

**Quem desenha a barra**

| | Como | Troca |
|---|---|---|
| **1. A GUI, por cima do diagrama (escolhida)** | O diagrama informa onde está o nó; a GUI desenha a barra e os formulários | Uma mensagem nova; a barra usa os componentes, o foco e os textos da GUI |
| 2. O próprio diagrama | A barra é parte do SVG | Poria edição também nos HTML que o archlens exporta, e formulários num iframe isolado |

**Como guardar as edições**

| | Como | Troca |
|---|---|---|
| **1. Estender a camada de edições da tela (escolhida)** | Cada elemento guarda o que a tela mudou; o servidor compõe com o que o chat propôs | O chat pode refazer a proposta dele sem apagar o que a pessoa fez; desfazer por item continua possível |
| 2. Escrever direto na proposta do chat | Um só delta | O próximo pedido ao chat apagaria as edições, e não se saberia quem mudou o quê |

## O que a pessoa vê

### A barra no nó

Ao selecionar um nó, a barra aparece logo acima dele (abaixo, se não couber), com ícones e o nome ao apontar ou focar:

| Ícone | O que faz | Atalho |
|---|---|---|
| **Editar** | Nome e descrição, num cartão junto do nó. Enter no nome salva; Esc cancela | F2 |
| **Ciclo de vida** | Em discussão, Planejado, Ativo, Obsoleto, Aposentado. Vale ao clicar, sem "Salvar" (Aposentado confirma antes) | |
| **Novo** | Elemento novo a partir deste (ver "Criar pelo diagrama") | |
| **Excluir** | Mostra o impacto e pede confirmação | Delete |

- A barra acompanha zoom, arrasto e redimensionamento, some durante o arrasto e quando o nó sai da área visível.
- Tem tamanho fixo, com qualquer zoom. É uma barra de ferramentas para teclado e leitor de tela, com setas entre os ícones.
- Vale também para a moldura de um sistema ou de uma unidade. Hoje a do sistema em C4 não é selecionável; passa a ser.
- **Nó que o rascunho exclui** (`−`): a barra tem só "Desfazer". Se ele sai junto com outro, o botão diz de quem é a
  exclusão ("Desfazer a exclusão de Plataforma de E-commerce"). Se quem excluiu foi o chat, não há barra: a proposta se discute em Mudanças.
- **Não aparece:** no mapa resumido (ali o clique abre a unidade; ela se edita pela árvore), na apresentação, na matriz, na lista de visões grandes, no lado gravado do lado a lado, sem permissão de
  planejar, sem planejamento ligado.
- Os atalhos valem com o foco no diagrama ou na árvore e um elemento selecionado, nunca dentro de um campo de texto.
- As mesmas ações estão no menu de contexto do nó, abaixo das de navegação, e em Detalhes, que serve ao elemento fora da visão
  aberta.

### Criar pela árvore

O lugar responde quase tudo. Um `+` aparece ao apontar ou focar a linha:

| Onde | O que cria |
|---|---|
| Pasta de uma unidade (Varejo, Processos e funções) | Os tipos daquela pasta, já na unidade |
| Unidade ou camada | Abre a escolha da pasta, inclusive das vazias |
| Pasta de uma camada | Os tipos daquela pasta, sem unidade |
| Sistema | Container ou banco de dados, dentro dele |
| Container | Componente, dentro dele |
| "Unidades de negócio" | Unidade nova |

- Abre uma linha no lugar, com o nome e, se houver mais de um, o tipo (o primeiro da pasta já escolhido). Abaixo, em uma
  frase, onde vai ficar: "Processo de negócio, na unidade Varejo".
- **Enter cria e abre a próxima linha**, sem esperar a anterior terminar; Esc encerra. Colar uma lista cria um por linha, até
  50 de uma vez.
- O menu da linha tem editar, ciclo de vida e excluir, para elementos que não estão na visão aberta.
- Pastas vazias só aparecem na escolha do `+` e enquanto se cria nelas. A árvore em repouso continua como é.
- "Outras camadas", no fim da árvore, cria em Motivação, Estratégia e Implementação quando ainda não têm nada.
- **Base vazia:** a árvore mostra "Unidades de negócio" e as camadas de Negócio, Aplicação e Tecnologia, com o `+`, para começar por ali.

### Criar pelo diagrama

O "Novo" abre um cartão com nome, tipo, lugar e descrição (opcional).

- **Em C4:** num sistema, container ou banco de dados dentro dele. Num container, componente dentro ou container ao lado. Numa pessoa ou
  sistema externo, pessoa ou sistema novo. "Mais tipos" leva aos de ArchiMate.
- **Em ArchiMate:** começa na camada do nó, com os tipos dela em símbolos; dá para trocar de camada. O elemento nasce na
  mesma unidade do nó de origem, e o cartão deixa tirar ou trocar a unidade.
- O cartão diz como ele aparece na outra notação: "No C4, aparece como container" ou "Não aparece nas visões C4".
- "Criar e adicionar outro" mantém o cartão aberto com o mesmo tipo e lugar.

O elemento novo nasce **Ativo**. O ciclo de vida muda depois, na barra.

### Elemento sem ligação

Um elemento sem relação aparece em algumas visões (a paisagem C4 mostra todo sistema; as pastas da árvore, o que está nelas) e
falta nas que partem de outro elemento. O servidor não promete: a tela confere a **visão aberta**. Se o elemento novo não está nela,
o aviso diz "Não aparece nesta visão: ainda não tem ligação com o que ela mostra. Está na árvore e em O que muda." Ligar é do P15-2; até
lá, havendo modelo, o aviso oferece levar o pedido pronto para a Conversa.

### Nomes repetidos

O servidor confere o nome antes de aceitar, sem distinguir acento, maiúscula e pontuação:

- **Igual a um nome antigo (apelido)** de outro elemento: não cria. Aqui o núcleo trata o novo como o existente e
  passaria a alterá-lo. "Comprador é um nome antigo de Cliente", com "Abrir". É preciso outro nome.
- **Igual ao identificador** de outro: cria, com um identificador livre. O ator `cliente` não impede o processo "Cliente".
- **Igual ou parecido, do mesmo tipo:** pergunta antes. "Já existe API de Pedidos" ou "Parecido com API de Pedidos", com "Abrir" e "É
  outro, criar". A resposta fica guardada, e o plano não pergunta de novo. Assim dá para ter um "Redis" em cada sistema.
- **Igual, de outro tipo:** cria. Um processo e um serviço "Checkout" convivem; o cartão só informa que o outro existe.
- **Numa lista colada**, os nomes livres são criados e os outros ficam numa lista curta, cada um com seus botões.
- **Ao renomear**, vale o mesmo.
- Se a base mudar depois e o nome virar apelido ou identificador nela, o elemento novo aparece em Mudanças como conflito ("Este nome já é
  de Cliente na base: renomeie o seu ou desfaça"; se foi o identificador, só desfazer), e o Aplicar fica bloqueado até resolver. Se só surgir um parecido, é uma
  pergunta comum do plano.

### Excluir ou aposentar

Ao pedir para excluir, o cartão mostra o que some junto e o diagrama pinta de vermelho o que está à vista:

> **Excluir API de Pedidos?**
> Somem junto 5 elementos dentro dele e 12 relações, 4 delas não aparecem nesta visão.
> 3 visões salvas mudam; 1 deixa de existir: Componentes de Pedidos.
> [Excluir] [Aposentar no lugar] [Cancelar]

- Cada número abre a lista de nomes.
- Excluir uma **unidade** não exclui quem está nela: "8 elementos ficam sem unidade".
- **Aposentar** guarda o registro e as relações. O elemento deixa de aparecer nas visões comuns, e o cartão diz quais visões
  salvas perdem o elemento.
- Se uma visão salva impede a mudança (o caso de aposentar uma unidade que uma visão lista pelo nome), a tela não
  aceita e diz qual visão é, em vez de deixar o rascunho bloqueado.
- **Elemento criado no próprio rascunho:** excluir é o mesmo que desfazer a criação. Se houver outros dentro dele ou relações
  que o chat propôs, o cartão mostra a lista antes.

### Depois de cada mudança

- Se a tela estava em Gravado, passa a **Com mudanças**, como já acontece com as propriedades. Notação, visão, seleção e
  zoom ficam.
- O nó e a árvore ganham as marcas `+ ~ −`. Se o elemento novo não aparece na visão aberta, a visão não troca sozinha: o
  aviso diz e oferece "Ver em O que muda".
- **Mudanças** lista cada item com "Desfazer" para tudo que veio da tela, campo a campo: desfazer o nome não desfaz o ciclo de
  vida. O item da exclusão mostra o que sai junto.
- **O chat também mudou:** o conflito aparece em Mudanças com "Manter o meu" e "Usar o do chat", como hoje nas propriedades, agora também
  para nome, descrição, ciclo de vida e exclusão (ver "Conflitos com exclusão").
- **Perguntas em aberto do plano** ganham em Mudanças os botões de resposta, que não chamam o modelo. Hoje só a Conversa responde, e sempre
  gasta uma rodada: sem modelo ou sem saldo, um rascunho com pergunta não teria como ser aplicado.
- Enquanto o chat responde, a edição espera: os ícones ficam apagados com o motivo, como hoje.
- Trocar de elemento com texto por salvar pergunta antes, com a mesma trava dos editores de Detalhes.

### Sem modelo de linguagem

Um servidor com o planejamento ligado e **sem** modelo passa a editar pela tela, com prévia, Mudanças e Aplicar. A Conversa
explica que ninguém responde. Por decisão do dono, editar não pode depender de tokens; exigir um modelo só para isso
contrariaria o objetivo.

- Sem o planejamento ligado, a GUI continua só leitura.
- Um modelo pedido na linha de comando sem a chave continua impedindo a subida.
- Quem atingiu o limite diário de tokens continua editando.

## No servidor

**A camada de edições** (`apps/gui/server/plan/edits.ts`) ganha, por elemento:

```ts
interface NodeEdits {
  properties?: …; doc?: …;                       // como hoje
  name?: string; description?: string;
  distinct?: string[];                           // iguais ou parecidos que a pessoa disse serem outros
  status?: 'draft' | 'planned' | 'active' | 'deprecated' | 'retired';
  remove?: true;
  create?: { type: string; tags?: string[]; parent?: string; group?: string };
}
```

O elemento criado guarda o nome e o resto nos mesmos campos dos outros. O papel no C4 não é guardado: o núcleo o deduz do tipo e do pai. O identificador nasce no servidor, a partir do nome (com o pai na frente, como nos exemplos: `loja.busca`), único na base e no rascunho,
e não muda quando se renomeia. A versão do formato do rascunho continua `1.0`: um rascunho antigo abre na tela nova; um novo
aberto numa versão anterior é recusado com mensagem, como já acontece com campo desconhecido.

**A composição** (`composeDelta`) transforma isso no delta de sempre, sem campo novo:

| Edição | Elemento da base | Elemento novo (do chat ou da tela) |
|---|---|---|
| Nome | operação `rename` (o núcleo guarda o nome antigo como apelido) | campo do elemento |
| Descrição | campo do elemento, com a resposta "usar o novo" | campo do elemento |
| Ciclo de vida | operação `status` | campo do elemento |
| Exclusão | operação `remove` | sai do delta, com o que depende dele |
| Criação | — | elemento em `model.elements` |

- **Excluir vence as outras edições** do mesmo elemento e de tudo dentro dele: nada mais dele entra no delta (o núcleo recusa,
  por exemplo, documentação de um elemento removido). As edições continuam guardadas e voltam se a exclusão for desfeita.
- Um elemento criado dentro de algo excluído também sai do delta, em vez de ser criado e removido: senão o Histórico
  registraria as duas coisas.
- Onde a tela e o chat tocam o mesmo campo do mesmo elemento, a operação do chat sai do delta composto; o que ele propôs aparece no conflito.

**Conflitos com exclusão.** O conflito é um só, no elemento excluído, e cobre tudo dentro dele:

- **A tela excluiu e depois o chat propõe algo** nele, dentro dele ou ligado a ele: "Você excluiu Plataforma de E-commerce; o chat quer mudar 1 e
  criar 2 elementos nela", com a lista. "Manter o meu" deixa de fora essas propostas; "Usar o do chat" desfaz a exclusão.
- **O chat exclui algo que a tela editou**, ou o que está em volta: hoje a edição some calada. "Manter o meu" recusa a exclusão inteira
  proposta pelo chat; "Usar o do chat" exclui, e as edições de dentro saem.
- O que já estava proposto quando a pessoa excluiu aparece no impacto que ela confirma, e não vira conflito. Uma proposta
  diferente depois abre um novo, como hoje.

**As respostas do plano.** Excluir e aposentar geram uma pergunta no plano; a confirmação na tela já é a resposta. As
chaves dessas perguntas dependem da posição da operação na lista, e o chat pode acrescentar operações depois. Portanto as
respostas das operações da tela **nunca** são reaproveitadas pela chave: são refeitas a cada plano, pelo elemento e pela operação, e as do
chat são casadas da mesma forma. Sem isso, um "sim" dado a uma exclusão poderia valer para outra.

**Uma edição não deixa o rascunho pior.** Se depois da edição o plano ganha um erro que não tinha, o servidor a recusa com a
mensagem do núcleo em linguagem de tela, e o rascunho fica como estava. A exceção é a edição que reduz erros de um rascunho
já bloqueado.

**Rotas** (permissão `planejar`; nenhuma passa pelo medidor de tokens):

- `POST …/plan/edit` ganha as operações `create` (um ou vários nomes com o mesmo tipo e lugar), `rename` (nome e descrição),
  `status`, `remove` e o desfazer por campo. Devolve, além do rascunho, os identificadores criados e os nomes que ficaram
  de fora, com o motivo e o elemento parecido.
- A mesma rota ganha `answer`, a resposta a uma pergunta do plano, com as validações da resposta pela Conversa e sem o modelo.
- `POST …/plan/impact`: para um elemento e uma ação (excluir ou aposentar), o que sai, o que fica sem unidade e as visões
  afetadas, com nomes e tipos. É o cálculo do próprio plano sobre uma cópia do rascunho; nada é guardado.
- `GET …/plan/palette`: os tipos por camada e o que cabe dentro de cada tipo, com o papel no C4. Sai do registro do núcleo e é o mesmo para
  todas as bases. A tela usa as pastas que já tem para agrupar.

O chat passa a receber na lista de edições da tela também estas, para não propor o que a pessoa já fez, e a poder citar um elemento criado
na tela.

**Origem registrada.** Vale o que já existe: um rascunho só com edições da tela entra no Histórico como "Edições feitas na
tela", com o autor quando há login. Num rascunho misto, a rodada fica com a fonte do chat (por exemplo, um repositório), e por isso a
composição põe a fonte da tela **em cada elemento criado nela**. O elemento que veio de repositório mantém a fonte dele.

## Na tela

**Ponte com o diagrama** (`scripts/lib/render/messages.ts`), validada nos dois lados:

- diagrama → GUI: `box` (identificador, retângulo na tela e se está visível), a cada mudança de zoom, arrasto, tamanho ou
  seleção, no máximo uma por quadro; e `key` passa a aceitar F2 e Delete, só com um nó selecionado.
- GUI → diagrama: `mark` (elementos a pintar de vermelho, com as linhas que chegam neles; vazio limpa). `select` passa a valer também para molduras, que hoje
  perdem o destaque quando a GUI as seleciona.

As mensagens só levam identificadores e números. Nada de edição entra no diagrama: o HTML exportado continua sem ela, o iframe segue
sem origem, e o [modelo de ameaças](../../modelo-de-ameacas.md) ganha a linha destas mensagens. O diagrama pode mentir a
posição da barra, mas não editar: F2 e Delete abrem cartões da GUI, que exigem confirmação nela.

**Peças novas**, cada uma num arquivo próprio: a barra; os cartões (editar, ciclo de vida, novo, excluir), usados pela barra, pela árvore e
por Detalhes; e a linha de criação da árvore. `App.tsx` continua abaixo de 350 linhas.

**Tempo.** Sem atualização otimista: o servidor confere nomes e regras, e mostrar antes do sim poderia mostrar o que foi recusado. A
edição mostra "Guardando…". Metas novas, porque o P05 não mediu este gesto: nas bases pequena e média de lá, árvore e Mudanças em até 1 s e o
diagrama em até 2 s. A entrega 1 mede a parte do servidor e a 2, o gesto inteiro. A criação em sequência põe os nomes em fila e a árvore já mostra os que esperam, esmaecidos.

## Entregas

1. **Servidor:** camada de edições, composição, respostas, conflitos, impacto, tipos, resposta às perguntas, edição sem modelo e o que o chat enxerga.
2. **Diagrama:** ponte, molduras selecionáveis, barra, cartões, atalhos, vermelho do impacto, Mudanças e Detalhes.
3. **Árvore:** criação, menu da linha, colar lista, base vazia, "Outras camadas".

Um PR por entrega, para a `next`. A 1 não muda a tela.

## Como saber que deu certo

- Sem modelo configurado, uma pessoa cria uma unidade, um sistema nela, dois containers nele e um processo na unidade, vê a prévia, aplica, e
  `archlens check` passa. (A relação entre os containers, pedida no critério original do P15, vem com o P15-2.)
- Nenhuma edição chama o modelo: teste no servidor com um provedor que falha se chamado.
- O mesmo roteiro em ArchiMate e em C4, só com o teclado.
- Criar com o nome antigo de um elemento existente é recusado, mesmo mudando só acento; com o nome atual de um do mesmo tipo,
  pergunta. Em nenhum caso o existente muda.
- Um rascunho do chat com pergunta em aberto é respondido e aplicado num servidor sem modelo.
- Editar pela tela e pelo chat o mesmo nome, ciclo de vida ou exclusão gera conflito nos dois sentidos (quem veio antes).
- Excluir pela tela e depois o chat propor outra exclusão: a do chat continua perguntando.
- O impacto mostrado é igual ao que o Aplicar grava.
- Um rascunho da versão anterior abre e aplica.
- Testes e2e da barra com zoom, arrasto, tema escuro e tela estreita.

## Impacto nos vizinhos

- **archlens-ask:** sem impacto; é só consulta, e nada do que ele copia muda.
- **CLI e skills:** não mudam. Se faltar um nome na entrada pública do núcleo (`scripts/lib/index.ts`), exportá-lo por nome.
- **P15-2:** usa a barra, a mesma camada de edições, o `mark` e o impacto.
- **P09:** a camada de edições vai inteira para as propostas no servidor.
- **Documentação:** guia, `docs/GUI.md` (editar sem modelo) e modelo de ameaças.

## Riscos

| Risco | O que se faz |
|---|---|
| Resposta de uma exclusão valer para outra | Nunca reaproveitar pela chave; teste com o chat acrescentando operações antes e depois |
| Elemento novo cair sobre um existente | Conferência no servidor ao criar e a cada plano refeito |
| A barra tapar o vizinho ou piscar no zoom | Some durante o gesto, muda de lado sem espaço; e2e com medição da posição |
| Diagrama redesenhado a cada edição cansar | Seleção e zoom ficam; na árvore, o foco continua na linha de criação |
| Tela com botões demais para quem consulta | Sem permissão ou planejamento, nada aparece |

## Decisões minhas para conferir

1. **Editar sem modelo** passa a valer com o planejamento ligado; sem planejamento, só leitura.
2. **Nome repetido:** do mesmo tipo, pergunta; de outro tipo, cria; nome antigo de outro elemento, recusa.
3. O elemento novo nasce **Ativo**, não Planejado.
4. **Ciclo de vida vale ao clicar**; só Aposentado e Excluir confirmam.
5. A visão aberta **não troca sozinha** quando o elemento novo não aparece nela.
6. **Exclusão contra edição**, da tela ou do chat, vira um conflito só, que cobre tudo dentro do elemento (hoje a sua edição some).
7. Até **50 nomes** por lista colada.
8. Desfazer é **campo a campo** em Mudanças; Ctrl+Z geral fica no P15-3.
9. **Responder às perguntas do plano em Mudanças**, sem gastar tokens. Não estava no pedido; sem isso, um rascunho do chat ficaria preso sem modelo.
10. No **mapa resumido** não há barra: ali o clique já abre a unidade.
11. Três PRs, um por entrega.

## Fica a cargo de quem constrói

Desenho dos ícones no padrão da barra do diagrama; textos menores; nomes dos arquivos; a forma exata das respostas das rotas; como o
diagrama calcula o retângulo; a ordem dos tipos dentro de cada camada.
