# Tela única

- **Data:** 2026-12-29
- **Projeto:** P22 (novo), antes do [P15-1](../roadmap-produto/P15-edicao-grafica-do-modelo.md)
- **Linha:** v1 (`next`)
- **Protótipo aprovado:** árvore à esquerda, diagrama no centro, Detalhes, Conversa e Mudanças à direita
  (https://claude.ai/artifact/XuaG4TAV35fBwm33nExSZH, privado do dono). A criação pela árvore e a barra no nó que ele
  mostra são do P15-1.

## Intenção

Consultar e mudar a arquitetura acontecem no mesmo lugar. A pessoa olha um diagrama, pergunta, pede uma mudança, vê a
mudança **no diagrama em que estava** e aplica, sem trocar de tela nem saber qual chat responde o quê.

Hoje a GUI tem dois modos, Navegar e Planejar, com dois chats, dois painéis de nó e duas lógicas de navegação. O modo
Planejar deixou de ser um lugar: é um estado, "estou vendo a base com as mudanças do rascunho".

Vem antes do P15-1 porque, na ordem inversa, criar e excluir seriam feitos para dois modos e refeitos depois.

## Metas

1. Um chat para consultar e para mudar, com o do Planejar como base (decisão do dono).
2. Toda mudança do rascunho aparece no diagrama, na árvore, na busca e nos detalhes, sem trocar de tela.
3. Sempre claro se a tela mostra o gravado ou o gravado com mudanças.
4. Nenhuma função dos dois modos se perde (ver "Para onde vai cada coisa").
5. Permissões iguais às de hoje, impostas pelo servidor.
6. O caminho livre para o P15-1 (mais operações no mesmo rascunho) e para o P09 (propostas no servidor).

## Fora do escopo

- **Edição nova.** Criar, renomear, mudar ciclo de vida e excluir pela tela: P15-1. Ligações: P15-2. Aqui a tela edita o que já
  edita: propriedades e documentação.
- **Propostas no servidor, revisão e aprovação:** P09. O rascunho continua um por base, no navegador.
- **Planejar numa base gbrain no modo MCP.** Continua sem suporte; o chat ali só consulta.
- **Mudança no formato da base, do delta ou do rascunho.** Um rascunho salvo antes abre na tela nova.
- **0.x.** A `develop-v2` fica com os dois modos.

## Anti-metas

- Alguém tomar uma proposta por base gravada.
- Uma pergunta alterar o rascunho.
- Quem só consulta ver a tela mais carregada do que é hoje.

## Abordagens consideradas

**Como juntar as telas**

| | Como | Troca |
|---|---|---|
| **1. A tela do Navegar recebe o rascunho (escolhida)** | O rascunho vira um estado da base aberta; diagrama, árvore, busca e detalhes leem o gravado ou o rascunho pela mesma via | Mexe na tela principal e nos testes dela; no fim há uma lógica de navegação |
| 2. Só a aparência se junta | Os dois modos seguem montados e trocam atrás de uma moldura comum | Menor agora, mas mantém tudo em dobro, e a árvore e a busca continuam sem ver o rascunho |
| 3. A tela do Planejar recebe a navegação | Leva árvore, histórico e página inicial para lá | O histórico e a página inicial teriam de ser refeitos; a tela do Navegar já os tem |

O dono escolheu a tela única com árvore e chat visíveis juntos; a 1 é a que entrega isso.

**Como juntar os chats**

| | Como | Troca |
|---|---|---|
| **1. O agente do Planejar aprende a consultar (escolhida)** | Ganha as ferramentas de abrir visão e elemento, as regras de consulta e o contexto da tela | Precisa provar que responde tão bem quanto o de hoje |
| 2. Dois agentes atrás de um chat | Um roteador decide para qual vai a mensagem | Erra em pedido misto, e cada troca perde o fio da conversa |

O dono pediu a 1. O agente de consulta de hoje **não é apagado**: ele atende quem não pode, ou não consegue, planejar.

## A tela

```
┌ archlens  [base] [busca]            [ArchiMate|C4]  tema  pessoa ┐
├──┬──────────────┬──────────────────────────────┬────────────────┤
│  │ Árvore       │ título  [Gravado|Com mudanças│ Detalhes |     │
│⌂ │ (ou Visões,  │          |Lado a lado]       │ Conversa |     │
│  │  Histórico)  │                              │ Mudanças (3)   │
│  │              │          diagrama            │                │
└──┴──────────────┴──────────────────────────────┴────────────────┘
```

- **Esquerda:** Início, Árvore, Visões e Histórico. O Histórico é a lista de passos que hoje divide a aba com a conversa.
- **Centro:** o diagrama, a página inicial ou o mapa resumido, como hoje no Navegar.
- **Direita:** três abas.
  - **Detalhes:** o cartão do nó de hoje, com a edição de propriedades e documentação para quem pode.
  - **Conversa:** o chat.
  - **Mudanças:** o que o rascunho muda, com o contador na aba.
- **Quem não pode algo não vê a aba:** sem `perguntar`, não há Conversa; sem planejar, não há Mudanças nem o seletor do que
  se vê. Com uma aba só, a coluna não mostra abas e o cartão é o de hoje, inclusive solto sobre o diagrama.
- Um trilho à direita, com um botão por aba, abre e fecha a coluna. Na primeira vez ela vem fechada; depois, como foi deixada.
- O seletor **Navegar | Planejar** some.

**Seleção e abas.** Com a coluna fechada, clicar num nó mostra o cartão solto sobre o diagrama, como hoje; fixá-lo abre a coluna em
Detalhes. Com a coluna em Detalhes, o clique troca o nó mostrado. Com Conversa ou Mudanças aberta, a aba fica e uma linha
no topo dela mostra o nó escolhido, com um botão que leva a Detalhes: quem está lendo uma resposta não a perde. Clicar no nome de um item em Mudanças abre Detalhes, como hoje.

Trocar de aba não perde um texto em edição em Detalhes. Trocar de nó, de base ou o seletor pergunta antes, como hoje.

**Largura.** Conversa e Mudanças são sempre coluna, nunca cartão solto, com largura ajustável e lembrada. Em janela
estreita a coluna cobre o diagrama e fecha com Esc ou pelo botão.

**Atalhos.** Ctrl+B abre e fecha a esquerda; Ctrl+Alt+B (ou Ctrl+Shift+B), a direita; Ctrl+K, a busca. Na apresentação só fica o diagrama.

## Gravado ou com mudanças

Um seletor vale para a **tela inteira**: diagrama, árvore, busca, detalhes e página inicial mostram sempre a mesma coisa.

- Sem rascunho, ou com um rascunho sem mudanças, o seletor não aparece e a tela mostra o gravado.
- **Toda mudança nova no rascunho,** do chat ou de Detalhes, passa a tela para **Com mudanças**. Um rascunho recuperado ao abrir a
  base também. Entre uma mudança e outra vale a escolha da pessoa.
- **Edita-se sempre o rascunho.** Tocar em `Editar` em Gravado passa antes para Com mudanças, e o campo começa com o valor do
  rascunho: uma edição nunca cobre outra sem a pessoa ver. Em Gravado, um nó que o rascunho altera diz isso em Detalhes.
- Em Com mudanças, a barra do diagrama fica âmbar e os itens têm as marcas `+ ~ −` que a prévia já usa.
- **Lado a lado** mostra as duas versões da visão aberta, como o "Comparar" de hoje. A árvore e os detalhes seguem Com mudanças.
- Aplicar ou descartar volta ao gravado. Se a visão aberta só existia no rascunho e foi descartada, volta-se ao último passo que
  existe na base ou, sem nenhum, à página inicial.
- Uma visão que só existe com mudanças, vista em Gravado, dá lugar a um aviso com o botão para ver com mudanças.

**A visão aberta fica.** Quando o rascunho muda, a mesma visão é redesenhada no lugar. Se algo do que acabou de mudar não aparece
nela, um aviso diz quantos itens ficaram de fora e oferece **Ver o que muda**, a visão de mudança que o Planejar abre hoje. Na
página inicial, a primeira mudança abre essa visão direto.

**"O que muda" é viva.** Ela é recalculada a cada mudança do rascunho e tem um só passo no histórico. Depois de aplicar, esse passo
vira uma visão comum do que a rodada tocou e continua na base. Se não sobrou nada, ou se aplicar tirou da base o assunto de outra
visão aberta, vale a regra de descartar: o último passo que ainda existe ou a página inicial.

**Passos do histórico.** Cada passo guarda a visão pedida, não o que estava desenhado: voltar a um passo o mostra no estado
atual do seletor e do rascunho, com o redesenho no mesmo lugar que já existe para depois de aplicar.

**Enquanto redesenha,** o desenho anterior fica esmaecido, com o andamento na barra de cima. Navegar pode ser cancelado; o redesenho
de um rascunho novo, não. São as regras de hoje.

**Visão grande demais.** Com mudanças, ela aparece como o mapa resumido e a lista, sem "desenhar tudo", como na prévia de hoje.

**Árvore.** Mostra o rascunho: elemento novo com `+`, alterado com `~`, e removido ou aposentado riscado com `−`, até aplicar. Quem
aparece em dois lugares leva a marca nos dois. As pastas, os filtros e o que está aberto não mudam ao trocar o seletor.

## A conversa

É a do Planejar: histórico salvo no navegador, decisões com recomendação, repositório anexado, notas depois de aplicar, limpar a
conversa. Ganha do Navegar:

- **Abrir uma visão.** A resposta abre a visão no centro e fica na conversa com o título, a tabela da resposta, **Abrir visão** e
  **Copiar markdown**.
- **Abrir um elemento** e perguntar **"qual deles?"** com opções clicáveis.
- **Contexto:** a visão aberta, os nós dela, o nó escolhido e se a tela mostra o gravado ou as mudanças vão junto da mensagem.

Uma resposta pode trazer **texto junto da visão**, e uma rodada pode mudar o rascunho **e** abrir uma visão. Quando a visão ou a tabela
inclui algo ainda não aplicado, quem avisa é a tela, pelas marcas que o servidor calcula, e não o texto do modelo.

**Visões que o agente sugere durante um planejamento** (hoje vão para a lista da prévia) viram botões **Abrir visão** na mensagem. Não
abrem sozinhas nem entram no histórico até o clique.

Regras:

1. **Consulta não mexe no rascunho.** Só pedido de mudança chama as ferramentas que o alteram.
2. **Pergunta com rascunho aberto.** O agente consulta a base gravada para montar mudanças e pode consultar o resultado do rascunho para
   responder sobre ele. Quem pergunta em Com mudanças recebe resposta sobre o que está vendo. A visão que a resposta abre segue o seletor.
3. **Navegar não cancela a conversa.** Hoje cancela a pergunta. A visão pedida só abre sozinha se a pessoa não navegou desde então;
   senão fica no botão **Abrir visão**.
4. **Uma mensagem nova cancela a rodada em andamento,** como hoje nos dois chats. Durante a rodada, a edição pela tela espera.
5. **Enter envia e Shift+Enter quebra a linha.** Ctrl+Enter também envia.
6. **A busca do topo** com uma pergunta abre a Conversa e a envia. Com um nome, um achado só abre direto; vários aparecem
   no alto da aba Árvore; nenhum vira pergunta, se houver quem responda. É o de hoje.
7. **O que fica salvo:** textos, decisões e a visão pedida por cada resposta. O desenho e a tabela não; **Abrir visão** os refaz.
   Quem só consulta não tem conversa salva, como hoje.
8. Fora da arquitetura desta base, a recusa é uma frase fixa nova: *"Aqui eu só respondo e planejo mudanças sobre a arquitetura desta
   base. O que você quer saber ou mudar nela?"*

**Quem atende**

| Situação | Quem responde | O que a pessoa pode |
|---|---|---|
| Pode planejar, plano ligado, modelo com ferramentas, base que aceita plano | O agente do Planejar, ampliado | Consultar e mudar |
| Só pode perguntar; plano desligado; modelo sem ferramentas; ou base gbrain no modo MCP | O agente de consulta de hoje, sem mudanças | Consultar |
| Não pode perguntar, ou não há modelo | Ninguém | Navegar e buscar pelo nome |

A tela é a mesma nas duas primeiras linhas. As duas rotas de hoje (`/ask` e `/plan`) continuam, cada uma com a sua permissão; a tela
escolhe pela lista de bases, que passa a dizer se aquela base aceita plano e, se não, por quê. Quem é editor lê esse motivo na
Conversa. Escolher errado na tela não abre nada: o servidor recusa como hoje.

Um servidor com o plano ligado mas **sem** modelo continua sem edição pela tela, como hoje. Rever isso cabe ao P15-1, cujo objetivo é
editar sem gastar tokens.

## Para onde vai cada coisa

| Hoje | Na tela única |
|---|---|
| Aba Conversa e histórico (Navegar) | Conversa, à direita; Histórico, à esquerda |
| Lista de achados da busca | Alto da aba Árvore |
| Chat do Planejar | Conversa |
| Abrir, Salvar e Descartar rascunho; Aplicar | Alto da aba Mudanças; Aplicar abre o mesmo diálogo |
| Painel Delta: itens, diferenças, desfazer, perguntas em aberto | Mudanças |
| Aba Plano (relatório, texto ou formatado) | Botão "Ver o plano" em Mudanças, numa janela |
| Lista de visões da prévia: o que muda, salvas afetadas, pedidas | "O que muda" e as salvas afetadas ficam em Mudanças; as pedidas são botões na mensagem; as navegadas, passos do Histórico |
| Avisos de visão que não pôde ser desenhada | Junto da visão, em Mudanças |
| Base atual, Com o delta, Lado a lado | Seletor do centro |
| Painel Nó do Planejar e cartão do Navegar | Detalhes |
| `Editar` do Navegar, que levava ao Planejar | Edita ali mesmo; a tela passa a Com mudanças |
| Conflito entre a tela e o chat | A mesma pergunta; segura o Aplicar |
| Aviso de rascunho grande demais, conversa cortada, limite do dia | Conversa; o do rascunho também em Mudanças |
| Rascunho recusado porque a base mudou, Replanejar, arquivos desatualizados | Como hoje, em Mudanças e na Conversa |
| Aba guardada `chat` da lateral esquerda | Vale como Árvore |

## No servidor

- **Catálogo do rascunho.** Um pedido novo, com a permissão `planejar`, devolve o catálogo da base como o rascunho a deixa, na
  mesma forma do de hoje, com a marca de cada elemento. Os removidos vêm junto, marcados. Árvore, página inicial e pastas saem dele.
- **Navegação sobre o rascunho.** Tudo o que se navega em Gravado funciona em Com mudanças e responde sobre o rascunho. Já existem no
  Planejar a visão, as ações do nó e a troca de notação. Faltam: pasta; o que cruza; agrupar e desagrupar dentro da visão; ações do nó
  sem visão aberta (página inicial); e a busca pelo nome, que é um pedido próprio e também acha por apelido.
- **Agente.** O do Planejar ganha as ferramentas de encerrar com visão, elemento ou escolha, e o contexto da tela. O resultado volta no
  mesmo formato que a consulta usa. As ferramentas de busca ganham a opção de olhar o rascunho.
- **Instruções.** Geradas, como hoje, a partir das skills e de `references/views.md`: consulta e planejamento no mesmo texto, sem
  repetir o que é comum. As skills e as referências não mudam para isso.
- **Limites.** Os do Planejar (rodadas, tempo e tokens por mensagem) e o limite diário valem para o agente ampliado.
- **Registro e uso.** Continuam separando pergunta e planejamento. Na telemetria, a mensagem que não tocou o rascunho conta como pergunta;
  no arquivo de uso, gravado a cada chamada ao modelo, a chamada conta como pergunta até a mensagem mexer no rascunho. O registro segue sem o texto; a telemetria só o guarda se ligada para isso, como hoje.
- **Injeção.** O conteúdo da base e do rascunho continua marcado como externo. Os casos de `eval/plan-injection.json` valem para o
  agente ampliado, mais um: um texto da base que manda alterar algo durante uma **pergunta**.

## Na tela

- O rascunho, a conversa e as travas saem de `PlanView` para um estado da base aberta, com **um só dono**. Some a dança de gravar no
  navegador e pedir que o outro modo releia (`browseEdit`, `reload`, `externalLock`).
- Trocar de base durante uma rodada a cancela; uma edição sendo gravada termina na base dela, como hoje.
- A ponte com o iframe e o cliente do diagrama **não mudam**: as marcas já vêm no desenho da prévia.
- `App.tsx` tem 1.073 linhas e `PlanView.tsx`, 676. O resultado não pode ser um arquivo com a soma: a navegação, o rascunho e a conversa
  ficam em módulos separados, testáveis sem a tela.

## Entregas

Cada uma é um PR que deixa a `next` funcionando:

1. **Agente ampliado,** no servidor, com a avaliação. É o agente definitivo, com todas as ferramentas. O chat do Planejar atual ganha só
   o mínimo para mostrar as respostas novas: a visão entra na lista da prévia, com o título na conversa; o elemento e o "qual deles?"
   aparecem como texto.
2. **Rascunho com um dono só** e o catálogo do rascunho. Ainda com os dois modos, sem mudança visível.
3. **A tela única,** com a retirada dos dois modos, a documentação e os testes de ponta a ponta.

## Como saber que deu certo

- Uma pessoa pergunta o que sustenta um processo, pede para criar outro, vê o novo no diagrama e na árvore, e aplica, sem trocar de tela.
- **Consulta:** nas perguntas de `portable/archlens-ask/eval/perguntas.json`, com o mesmo modelo, o agente ampliado acerta pelo menos tanto quanto
  o de hoje, e **nenhuma** pergunta altera o rascunho. A regra: os dois agentes, o mesmo modelo, três repetições. Passa se o total de
  acertos não for menor e se nenhuma pergunta que o de hoje acerta nas três for errada nas três pelo ampliado. Tempo ou tokens
  medianos acima de 1,5 vez os de hoje não reprovam sozinhos, mas levam a decisão ao dono. A rodada usa a chave e o modelo do dono, tem
  custo, e é condição para mergear a entrega 1. A versão simulada roda no CI.
- **Mudança:** os casos de `plan-limits.json` e `plan-injection.json` continuam passando, com a frase de recusa nova.
- **Clareza:** nunca há item do rascunho na tela com o seletor em Gravado, nem o contrário; coberto por teste em diagrama, árvore, busca
  e detalhes.
- **Permissão:** com login, analista e leitor não veem nem conseguem pela API nada além do que já podiam.
- **Tempo:** abrir uma visão em Com mudanças não demora mais do que na prévia de hoje, na base de referência do P05. Em Gravado, nada muda.
- Um rascunho e uma conversa salvos antes da mudança abrem.
- Teclado e leitor de tela: abas, seletor e linha do nó escolhido operáveis e anunciados; o foco não se perde ao redesenhar.

## Impacto nos vizinhos

- **archlens-ask:** sem impacto previsto; skills, CLI, `references/` e formatos não mudam.
- **P15-1:** a barra no nó e a criação pela árvore entram nesta tela, no mesmo rascunho.
- **P09:** o seletor vira a escolha entre a base e uma proposta; o estado do rascunho com um dono só é o ponto a trocar.
- **P19:** a coluna da direita segue a identidade do corte 2.
- **Documentação:** `docs/GUI.md`, `docs/GUIA.md`, `docs/login.md`, `docs/modelo-de-ameacas.md` onde citam os dois modos.

## Riscos

| Risco | Como se trata |
|---|---|
| O agente ampliado responde pior às consultas | A entrega 1 só entra com a medição. Se não igualar, as consultas ficam no agente de hoje e o dono decide antes da entrega 3 |
| Cada consulta manda mais texto fixo | Medido na entrega 1; o texto fixo é aproveitado do cache do provedor |
| Confundir proposta com gravado | Um seletor para a tela inteira, a faixa âmbar e as marcas |
| A reforma quebra a tela principal | Três entregas; as duas primeiras sem mudança visível |

## Decisões minhas, para conferir

O dono decidiu a tela única, o chat do Planejar como base, o chat à direita e a árvore com o rascunho. O resto foi escolha minha; as
que mais mudam o uso:

1. O seletor vale para a tela inteira, e toda mudança nova o passa para Com mudanças.
2. Clicar num nó não tira a pessoa da Conversa nem de Mudanças.
3. Enter envia (no Planejar de hoje é Ctrl+Enter).
4. Navegar deixa de cancelar a pergunta em andamento.
5. O agente de consulta de hoje continua para quem não planeja, em vez de um agente só para todos.
6. As visões que o agente sugere ao planejar viram botões na conversa, em vez de uma lista.
7. A régua da avaliação: três repetições, nenhum acerto a menos, e o limite de 1,5 vez em tempo e tokens.

## Fica a cargo de quem constrói

Nomes de rotas e módulos, a forma da marca no catálogo, como o cache do rascunho evita replanejar a cada clique, a largura mínima e
máxima da coluna, e os textos dos avisos dentro do tom da GUI.
