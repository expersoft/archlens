# Guia do archlens

O archlens transforma uma descrição de arquitetura (texto livre ou JSON) em uma **base de
conhecimento** (a pasta `architecture/` e o `ARCHITECTURE.md` gerado) e extrai dela diagramas **C4** e **ArchiMate** em HTML animado,
feitos para apresentação em tela cheia.

- [O que o archlens faz](#o-que-o-archlens-faz)
- [Instalação](#instalação)
- [Usando com o Claude](#usando-com-o-claude)
- [Evoluindo a base](#evoluindo-a-base)
- [Usando pela linha de comando](#usando-pela-linha-de-comando)
- [Base compartilhada no gbrain](#base-compartilhada-no-gbrain)
- [Apresentando](#apresentando)
- [Os cenários, com exemplos](#os-cenários-com-exemplos)
- [Documentação do nó](#documentação-do-nó)
- [Manter o ARCHITECTURE.md em dia](#manter-o-architecturemd-em-dia)
- [Problemas comuns](#problemas-comuns)

Configurar a GUI (LLM, planejamento): [GUI.md](GUI.md). Pôr um servidor no ar para o time: [servidor.md](servidor.md). Todos os comandos da CLI: [cli.md](cli.md).

## O que o archlens faz

- Aceita **texto livre** ou uma **DSL JSON** documentada (`references/notation.md`).
- Um metamodelo só: **ArchiMate 3.2** com **perfil C4** por cima. O mesmo container é caixa azul no
  C4 e application component no ArchiMate.
- Mantém a base em **`architecture/`** e gera dela o **`ARCHITECTURE.md`**, de onde se
  extraem visões novas a qualquer momento. A base grava um **formato único (2.0)**: tipos ArchiMate, perfil C4 em
  `c4.kind`, hierarquia por `parent`; `c4:*`, `uses` e `children` valem só na entrada. Base 1.x: `archlens migrate`.
- **Base compartilhada no gbrain:** `archlens init` escolhe onde a base mora: `model.json`, um vault markdown (Obsidian)
  ou um [gbrain](https://github.com/garrytan/gbrain), no **modo git** (o CLI grava um commit por apply no repositório que
  o gbrain sincroniza) ou no **modo MCP** (o agente chama as ferramentas do gbrain; o CLI prepara os pedidos e confere os
  recibos, com `--resume` e `--undo` para applies parciais). Times aplicam em paralelo: o plano guarda a versão de cada
  objeto que altera ou em que se apoiou, e só o que se cruza é recusado.
- **Base que evolui:** cada informação nova vira um delta; `archlens plan` casa entidades (id, alias, nome parecido),
  pergunta conflitos e duplicatas, e registra proveniência, ciclo de vida (as-is/to-be) e histórico.
- **Lê repositórios** (compose, k8s/Helm, Terraform, OpenAPI/AsyncAPI, graphify) e gera deltas com proveniência (`archlens scan`).
- **Prévia de mudanças:** `--delta` / `--plan` desenham a base com um delta ainda não aplicado (esboço à mão no estilo do draw.io, com hachura, `+ ~ − ?`,
  removidos riscados); o status `draft` marca o que ainda está em discussão.
- **C4:** landscape, context, container, component, dynamic, com `focus`/`depth` e elevação de relações; um modelo
  ArchiMate (serviços, interfaces) também gera as setas C4, derivadas e tracejadas.
- **ArchiMate:** camadas de negócio, aplicação e tecnologia, com aninhamento visual (`"nesting": "nested"`); visões entre camadas por travessia de
  suporte (o que sustenta uma oferta ou processo), matriz de impacto de um componente, derivação de
  relações através do que foi ocultado, granularidade C4.
- **Relações explicadas:** cada seta vira uma frase em português ("A serve B: B usa A; se A falhar, há impacto em B"), com cartão de hover, legenda com as setas reais e glossário das confusões comuns do ArchiMate.
- **HTML animado** num arquivo único: prévia animada no hover, 100% da largura, modo apresentação (`P`), setas entre visões,
  zoom e pan pelo `viewBox`, trace, story, pulso de impacto, tema claro/escuro, exportação SVG/PNG.
- **Checagem visual** (`deliver`): screenshots em 1920×1080 e 1280×720, largura ocupada ≥ 90% e fonte ≥ 14px.

## Instalação

```bash
git clone <repo> ~/repos/github.com/expersoft/archlens
cd ~/repos/github.com/expersoft/archlens
npm install                    # playwright-core (opcional, para as checagens visuais)
npx playwright install chromium
npm test
```

Para usar com o Claude Code, instale as três skills (`archlens-plan`, `archlens-apply`, `archlens-query`) como plugin:

```bash
claude plugin marketplace add <repo>
claude plugin install archlens
```

ou ligue-as à mão: `ln -s <repo>/skills/archlens-* ~/.claude/skills/`. Quem tinha `~/.claude/skills/archlens → <repo>`
precisa remover esse link: o `SKILL.md` da raiz não existe mais.

Requisitos: Node 22.18 ou mais novo (na linha 23, 23.6 ou mais novo). O layout usa o ELK, já incluído em `scripts/vendor/` (licença EPL-2.0).
Sem o Chromium, tudo funciona, exceto os screenshots e a medição de largura e fonte do `deliver`.

## Usando com o Claude

**Onde a base mora.** O modelo fica na pasta `architecture/` (manifesto, `model.json`, `views.json`,
`changelog.json`, notas em `notes/`). O `ARCHITECTURE.md` é o documento legível gerado dela quando você pede: não se edita; o texto
autoral vai em `architecture/notes/*.md`. `archlens check` confere a base e os arquivos salvos (útil no CI) e
`archlens migrate` converte uma base antiga (formato 1.x): a pasta no mesmo lugar, ou o modelo que vivia dentro do `.md`.
A base guarda o **formato 2.0** (tipos ArchiMate, perfil C4 em `c4.kind`, hierarquia por `parent`, só relações
ArchiMate); uma base 1.x é recusada por todos os comandos com `E_STORE_FORMAT` até ser migrada. Deltas e prompts
continuam usando `c4:*`, `uses` e `children`: a entrada é traduzida.

**Onde criar a base.** Na primeira conversa sem base, o Claude pergunta onde ela vai morar: `model.json` (padrão), um
vault markdown (Obsidian) ou um gbrain compartilhado pelo time (veja [Base compartilhada no gbrain](#base-compartilhada-no-gbrain)),
e cria o `archlens.json` com `archlens init`.

Há **três skills**, cada uma com um papel:

- **`archlens-plan`** recebe informação nova e monta o plano, sem gravar nada;
- **`archlens-apply`** grava um plano final e, se você quiser, gera ou atualiza o documento e os diagramas;
- **`archlens-query`** consulta a base e responde com diagramas ou markdown, sem gravar.

O fluxo é `plan` → `plan --answers` → `apply`, com `build` quando você quer o documento e os diagramas salvos, `show`
para ler o plano e `query` para consultar (veja "Evoluindo a base" e "Consultando"). As skills são acionadas por pedidos como:

> Tenho esta arquitetura: *(texto)*. Gere o C4 de contexto e containers, e um ArchiMate com tudo que
> sustenta a oferta "Teleconsulta".

> A partir da base em `docs/architecture/`, me mostre a matriz de impacto do ERP.

> Containers da plataforma, mas focando só na API de Pedidos e vizinhos.

> Quero a camada de tecnologia e, separado, o processo de Checkout com as aplicações e a infra que
> o suportam.

O Claude:

1. monta um delta (marcando o que inferiu e anotando premissas) e roda o merge, perguntando o que for conflito
   (a validação acontece dentro do merge: um plano com erros sai bloqueado e o apply não grava nada inválido);
2. escreve as visões pedidas;
3. roda `build`, já que você pediu os diagramas: gera o `ARCHITECTURE.md`, o HTML (em `architecture/diagrams/`) e os screenshots;
4. lê o relatório de qualidade e divide visões grandes demais;
5. escreve a interpretação em `architecture/notes/`.

Nas próximas conversas, basta apontar a pasta `architecture/` e pedir novas visões. O modelo não é refeito.

## Evoluindo a base

A base cresce por rodadas. A cada informação nova, diga ao Claude o que mudou:

> O PEP Tasy vai ser substituído por um PEP em nuvem até março. Atualize a base.

> A API de Pedidos agora é Kotlin, e existe um worker novo que consome o tópico de pedidos.

O Claude escreve um **delta**, roda `archlens plan`, mostra o que é novo e pergunta, **um item por vez**,
só o que exige decisão: conflitos ("a base diz Java, você disse Kotlin"), possíveis duplicatas ("'API Agendamento' é
a mesma 'API de Agendamento'?"), remoções e desativações. Depois grava com `archlens apply` e pergunta se você quer atualizar os arquivos salvos; o `ARCHITECTURE.md` ganha:

- a coluna **Fontes** e a seção **Fontes** (de onde veio cada fato);
- a seção **Ciclo de vida** (`planned`, `deprecated`, `retired`) e visões as-is/to-be;
- a seção **Histórico** com a rodada, e um commit sugerido.

Pela linha de comando (o comando `archlens`; para instalá-lo, veja [Comando `archlens`](../README.md#comando-archlens)), o fluxo
é `plan` → `plan --answers` → `apply` → `build`:

```bash
archlens plan architecture/ delta.json --out plano.json             # plano aberto, com as perguntas
# edite "resolution" nos itens pendentes: keep | take | value:<x> | same | different | yes | no
archlens plan architecture/ --answers plano.json --out plano-2.json # replaneja com as respostas (repita até sair "final")
archlens show architecture/ plano-2.json --out plano-2.md           # relatório: decisões, mudanças, relações e visões
archlens apply architecture/ plano-2.json                           # grava; o plano final leva as operações da base
archlens build architecture/                                        # ARCHITECTURE.md + HTML
```

O plano final carrega as operações no store e a versão da base: se a base mudou depois do plano, o `apply` recusa e
você refaz o plano com `--answers`. Exemplo pronto: `examples/telemedicina/plano-02.json` (aberto),
`plano-02-final.json` e `plano-02-final.md`.

O mesmo fluxo com o comando antigo, que continua valendo (`merge` é o mesmo que `plan` e `apply`):

```bash
archlens merge architecture/ delta.json --plan plano.json   # relatório + plano com as perguntas
# responda primeiro as possíveis duplicatas (same | different); se alguma for "same", replaneje com as respostas:
archlens merge architecture/ delta.json --plan plano2.json --answers plano.json
# edite "resolution" nos itens pendentes: keep | take | value:<x> | same | different | yes | no
archlens merge architecture/ --apply plano2.json           # grava e registra
```

Aplicar de novo um delta que já entrou não muda nada: o apply imprime `= nada mudou; a base não foi regravada`.

Veja `examples/telemedicina/delta-01.json` e `plano-01.json`, e o formato completo em `references/merge.md`.

### Consultando

```bash
archlens query architecture/ --view containers                       # markdown (padrão): elementos por camada, relações
archlens query architecture/ --spec '{"notation":"c4","level":"context","scope":"tele"}' --format json
archlens query architecture/ --element tele.api --depth 1            # cartão do elemento: pai, filhos, relações, fontes
```

`query` nunca grava a base. Para o diagrama animado use `render`/`deliver`.

### Ler repositórios

Aponte uma pasta ou URL git e o Claude lê o repositório (compose, Kubernetes/Helm, Terraform, OpenAPI/AsyncAPI e o
`graphify-out/`, se existir). Exemplo com `terminus-assignment-api`:

```bash
archlens scan terminus-assignment-api --base architecture/        # resumo: fatos, papel sugerido, sistemas prováveis
# o Claude pergunta: serviço ou sistema? Em qual sistema? (mostrando a sugestão e os motivos; o nome nunca decide)
archlens scan terminus-assignment-api --base architecture/ --as service --system terminus --delta d.json
archlens merge architecture/ d.json --plan plano.json             # responda só os itens com "resolution": null
archlens merge architecture/ --apply plano.json
```

Cada item ganha a fonte `repo` com commit, arquivo e linha. Ler de novo atualiza a base, e o que sumiu do repositório
vira pergunta de `retired`. Tópicos publicados e assinados em repositórios diferentes ficam ligados, e a visão de
impacto segue esse fluxo. Um host que ainda não está na base vira um placeholder `ext.*`, que a leitura do
repositório dele substitui (remove o placeholder e leva as relações para o container real). Veja `examples/repos` (três mini-repositórios lidos na ordem do `README.md` dele) e
`references/repo-reading.md`.

### Planejar pela GUI

Com o planejamento ligado (`archlens serve architecture --llm anthropic --plan`; veja [GUI.md](GUI.md#planejar-pela-gui)), a tela que
consulta a base também a muda. O fluxo é o da `archlens-plan` e da `archlens-apply`, sem sair do diagrama:

1. **Descreva a mudança** na **Conversa**, à direita ("a API de Pedidos passa a falar com o Sistema X"; `Enter` ou o botão envia,
   `Shift+Enter` quebra a linha, **Limpar** ou `/limpar` começa uma conversa nova sem perder o rascunho) ou **anexe um repositório** por URL
   git (botão "Anexar repositório"; um por rascunho). O agente consulta a base, monta o delta e o planeja.
   O servidor recusa clonar de endereços de rede interna; um Git interno precisa estar em `plan.gitHosts` (veja
   [GUI.md](GUI.md#planejar-pela-gui)).
2. **Responda as decisões por botões.** Cada pergunta aberta do plano (conflito, possível duplicata, remoção) vem com a
   recomendação do agente e o motivo; clicar numa opção responde. Dá para responder também em texto.
3. **Confira no diagrama.** A tela passa a **Com mudanças**: o diagrama, a árvore, a busca e os detalhes mostram a base como vai ficar, com `+`, `~` e
   `−`. O seletor acima do diagrama volta a **Gravado** ou põe os dois **Lado a lado**. A aba **Mudanças** lista em texto o que entra, o que muda (campo por
   campo, antes → depois), o que sai e o que falta decidir, abre **O que muda**, o plano e as visões salvas afetadas. O menu do botão direito e o clique
   duplo funcionam também no que o rascunho ainda vai criar.
4. **Aplique.** O botão **Aplicar**, no alto de **Mudanças**, só fica ativo com o plano final. Ele abre a confirmação (resumo `+N ~N −N` e visões
   afetadas); o servidor refaz o plano contra a base de agora e só grava se for o plano que você confirmou, senão mostra
   o plano novo. Se o `ARCHITECTURE.md` ou os diagramas salvos ficaram para trás, a GUI diz quais e oferece
   **Atualizar arquivos salvos**. O agente rascunha as **notas de interpretação** da rodada, que você revisa antes de salvar.

**Mudanças simples não precisam da conversa.** Clique num nó do diagrama: a barra junto dele renomeia (`F2`), muda o ciclo de vida, cria um elemento, liga a outro (`C`, ou arrastando até ele) e exclui (`Delete`),
mostrando antes o que sai junto. Tudo entra no mesmo rascunho, sem gastar tokens ([detalhes](GUI.md#editar-o-nó-pela-tela)).

**Criar pela árvore.** Aponte uma linha da árvore e clique no `+`: escreva um nome, `Enter`, e o próximo; ou cole uma lista. O elemento nasce no lugar em que você está: uma unidade, uma
pasta, um sistema. O `⋯` da linha edita e exclui também o que não está na visão aberta ([detalhes](GUI.md#criar-pela-árvore)).

**Começar uma base do zero.** Com a base vazia, a árvore já traz as unidades de negócio e as camadas principais. Crie a unidade, nela o sistema, nele os contêineres; quando houver o que
desenhar, **O que muda** abre sozinha. Confira e aplique.

O chat responde perguntas sobre esta base e planeja mudanças nela: não escreve código, não responde perguntas gerais e **nunca aplica por conta
própria**; pedir "aplique" no chat só leva a uma explicação de que aplicar é o botão.

**O rascunho é seu.** Fica no navegador e volta depois de recarregar. `Salvar` e `Abrir` movem o rascunho entre
máquinas ou o guardam como registro; o servidor valida o que abre e replaneja. Nada que o rascunho traga grava sem passar pelo
botão.

**Para onde foi cada coisa.** A tela única substituiu os dois modos, Navegar e Planejar:

| Antes | Agora |
|---|---|
| Aba Conversa e histórico (Navegar) | **Conversa**, à direita; **Histórico**, à esquerda |
| Lista de achados da busca | Alto da aba Árvore |
| Chat do Planejar | **Conversa** |
| Abrir, Salvar, Descartar e Aplicar | Alto da aba **Mudanças** |
| Painel Delta | **Mudanças** |
| Aba Plano | Botão **Ver o plano**, em **Mudanças** |
| Lista de visões da prévia | **O que muda** e as salvas afetadas, em **Mudanças**; as pedidas são botões na mensagem; as que você abriu, passos do **Histórico** |
| Base atual, Com o delta, Lado a lado | Seletor **Gravado**, **Com mudanças**, **Lado a lado**, acima do diagrama |
| Painel Nó do Planejar e cartão do Navegar | **Detalhes** |
| `Editar` do Navegar, que levava ao Planejar | Edita ali mesmo; a tela passa a **Com mudanças** |
| `Ctrl+Enter` envia, `Enter` quebra a linha | `Enter` envia, `Shift+Enter` quebra a linha |

O rascunho e a conversa que já estavam no navegador continuam valendo.

**Passando para a skill.** O rascunho exportado é um JSON com o `delta` e o `plan` (com as respostas já dadas). Para
continuar no Claude Code, extraia os dois e siga o fluxo de linha de comando:

```bash
jq .delta rascunho.json > delta.json
jq .plan rascunho.json > plano-do-rascunho.json
archlens plan architecture/ delta.json --answers plano-do-rascunho.json --out plano.json   # reaproveita as respostas
archlens apply architecture/ plano.json                                                   # com o plano final
```

As regras de planejamento são as mesmas nos dois lados, porque a GUI usa o mesmo núcleo.

### Vendo antes de aplicar

Peça "mostre como fica" e o Claude gera a **prévia** do delta: a base oficial desenhada normalmente e, por
cima, o que muda — novo em esboço com `+`, alterado com `~`, removido riscado com `−`, decisão pendente com `?`.
Nada é gravado; responda as perguntas, veja a prévia de novo com `--plan` e só então aplique. Exemplo:
`examples/telemedicina/delta-02.json` e `examples/telemedicina/architecture/diagrams/delta-02-preview.html`.

Itens ainda em discussão podem entrar na base com `status: "draft"`: aparecem em esboço, sem marcador.

## Usando pela linha de comando

```bash
archlens validate examples/loja-online/architecture
archlens views    examples/loja-online/architecture               # visões definidas + sugestões
archlens doc      examples/loja-online/architecture               # regenera o ARCHITECTURE.md
archlens build    examples/loja-online/architecture
archlens check    examples/loja-online/architecture               # modelo válido e arquivos salvos em dia (CI)
archlens migrate  examples/loja-online/architecture               # base 1.x → 2.0, no mesmo lugar
archlens migrate  ARCHITECTURE.md                                 # modelo dentro do .md → architecture/ (formato 2.0)
archlens deliver  examples/loja-online/architecture --view impacto-api-pedidos --out out/impacto.html --open
archlens deliver  examples/loja-online/architecture --spec '{"key":"erp","notation":"archimate","viewpoint":"impact","anchor":"erp"}' --out out/erp.html
archlens resolve  architecture/ --view containers --json        # IR da visão (nós e arestas), para depuração
```

| Comando | O que faz |
|---|---|
| `validate` | erros (`E_*`) e avisos (`W_*`) com caminho e dica |
| `doc` | regenera o `ARCHITECTURE.md` a partir da pasta |
| `migrate` | converte uma base 1.x para o formato 2.0 (pasta no mesmo lugar, após copiá-la; ou o `.md`/`.json` antigo para uma pasta nova) e confere que o modelo não muda de sentido (`E_MIGRATE_EQUIV`). Planos feitos antes deixam de valer |
| `check` | valida o modelo e compara os arquivos salvos com a base; código 1 se um que a base mantém em dia (`outputs`) está atrasado (CI, pre-commit) |
| `extract` | imprime o modelo canônico (JSON) da base |
| `views` | lista as visões definidas e sugere outras (contexto por sistema, suporte por produto, impacto por aplicação…) |
| `render` | HTML, sem checagem. `--full` desenha por inteiro também a visão grande demais (vale para `deliver` e `build`) |
| `deliver` | HTML + screenshots 1920×1080 e 1280×720 + checagem de largura (≥ 90%) e fonte (≥ 14px). `--strict` não substitui a saída se alguma checagem ou visão falhar |
| `build` | `doc` + `deliver` de todas as visões |
| `init` | cria a base (`archlens.json`) no repositório escolhido: `--store json\|markdown\|gbrain` |
| `remote … pull` / `remote … check` | base gbrain no modo MCP: atualiza o espelho local / confere a sessão do MCP (o Claude faz as chamadas) |
| `merge … --plan p.json [--answers antigo.json]` | compara um delta com a base e grava o plano com as perguntas; `--answers` reaproveita as respostas de um plano anterior |
| `merge … --apply p.json` | aplica o plano respondido: valida, grava `architecture/` e registra o histórico; refaz só o que `outputs` pede |

Todos aceitam a pasta, o `ARCHITECTURE.md` gerado ou nada (procura a partir do diretório atual); bases 1.x são
recusadas (`E_STORE_FORMAT`) até o `migrate`. O `migrate` é a exceção: recebe a pasta 1.x, o `.md` antigo ou um
`model.json`.

### Visões grandes demais

Em `render`, `deliver` e `build`, cada visão é desenhada por si: um problema numa não impede as outras.

- **Visão grande demais** entra na página como **mapa resumido**: uma caixa por unidade (agrupamento) e o número de ligações entre elas, com um
  aviso fixo com os números da visão completa. O comando imprime um aviso por visão resumida. Isso **não é erro**.
- **`--full`** desenha a visão por inteiro, seja qual for o tamanho. Pode levar minutos, ou não terminar: na CLI não há limite de tempo.
- **Visão que falha**, ou que é grande demais e não tem ao menos duas unidades para resumir, fica **fora da página**. Um aviso na própria página diz o nome e o motivo.

O que é "grande demais" depende do número de caixas e de linhas: cabe a visão que deve sair em até 20 s. Os limites medidos estão em
[calibracao-limites.md](desempenho/calibracao-limites.md).

| Código de saída | Quando |
|---|---|
| 0 | a página saiu com todas as visões, inteiras ou como mapa |
| 1 | a página saiu, mas alguma visão ficou de fora |
| 2 | a página não foi gerada: modelo inválido, ou nenhuma visão saiu |
| 3 | `deliver` e `build`: há alerta de qualidade; com `--strict`, também quando alguma visão falhou, e a página anterior fica no lugar |

Na prévia (`--delta` ou `--plan`), a visão que não resolve, por exemplo porque o delta removeu o elemento dela, é só um aviso: fica fora da página, e a
saída continua 0. Só se nenhuma visão sair a saída é 2.

## Base em markdown (Obsidian, gbrain)

Por padrão a base é `model.json`. Para ler e navegar nela como um vault, converta-a para o conector `markdown`:

```bash
bin/archlens store convert architecture --to markdown   # volta com --to json
```

A pasta passa a ter uma subpasta por tipo ArchiMate e um `.md` por elemento (`application-component/loja.pedidos.md`),
com as relações como wikilinks. Abra `architecture/` como vault no Obsidian; o `gbrain-pack.yaml` da pasta é o schema pack
para o gbrain (`gbrain schema use`). A versão da base não muda, o
`ARCHITECTURE.md` só é refeito se a base o mantém em dia, e `notes/`, `diagrams/`, `.obsidian/` e anexos ficam onde estão. Edite à vontade o texto
depois do bloco `archlens:end` de cada página; o resto é regravado quando o archlens toca a página. Esse texto sobrevive a toda gravação (se o elemento sai da base, a página sai e o texto vai para `notes/removidos/<tipo>/<id>.md`, e o `merge --apply` mostra o caminho), mas o `json` não tem onde guardá-lo: `store convert --to json` recusa (`E_STORE_CONVERT`, listando as páginas) enquanto houver texto das pessoas, e só com `--force` converte, descartando-o e avisando quais páginas o perderam. Exemplo pronto:
`examples/loja-online-vault/`.

## Base compartilhada no gbrain

Para um time de arquitetura, a base pode morar num [gbrain](https://github.com/garrytan/gbrain): arquitetos planejam e
aplicam pelo archlens, muitas vezes em domínios paralelos, e stakeholders consultam pelo plugin ou direto no gbrain (a IA
corporativa lê as páginas). Cada elemento vira uma página, com as relações como ligações tipadas; manifesto, visões, notas e
histórico também viram páginas legíveis.

```bash
# modo git: o CLI grava um commit por apply num clone do repositório que o gbrain sincroniza
archlens init architecture --store gbrain --mode git --repo ../gbrain-arquitetura [--remote origin] [--branch main] [--prefix archlens]
# modo MCP: o Claude chama as ferramentas do MCP do gbrain configurado no Claude Code; o CLI prepara e confere
archlens init architecture --store gbrain --mode mcp --server gbrain-corp [--source-id arquitetura] [--prefix archlens]
# uma base local que já existe vai para o gbrain (e volta com --to json|markdown)
archlens store convert architecture --to gbrain --mode git --repo ../gbrain-arquitetura
```

A pasta `architecture/` fica só com a configuração, o `ARCHITECTURE.md`, as notas e os diagramas: ponha-a no repositório
do time, e quem clona já aponta para a mesma base. O `archlens.json` não guarda credenciais; o acesso ao git e o MCP
são configurados por cada um no próprio ambiente.

- **Em paralelo:** o plano guarda a versão de cada objeto que altera ou em que se apoiou. Dois planos que não se cruzam
  passam um depois do outro; se o segundo mexe ou se apoia no que o primeiro mudou, o apply recusa
  (`E_STORE_CONFLICT`, com os objetos) e você refaz com `plan --answers`. Um elemento parecido criado em paralelo também
  vira a pergunta de duplicata.
- **Modo git:** cada apply é um commit com push; o clone e a branch de quem roda não mudam. Rode o sync do gbrain para
  indexar.
- **Modo MCP:** o Claude faz as chamadas que o CLI pede e devolve os resultados. Antes de ler a base, ele roda
  `remote <base> pull` (o espelho local); uma vez por sessão, `remote <base> check`. O apply tem passos (releitura do que o
  plano leu, gravação, recibos); um apply interrompido é completado por `apply <base> --resume` ou desfeito por
  `apply <base> --undo`. Cada página lida ou gravada passa pelo contexto do Claude: bases grandes são mais baratas no modo
  git. Para a IA corporativa ver os tipos ArchiMate no grafo, o servidor precisa rodar `gbrain sweep`.
- **Uma base por fonte do gbrain**, um só caminho de gravação (git ou MCP), ids em minúsculas e sem acento. Dá para
  editar direto no gbrain só o texto depois de `<!-- archlens:end -->` de cada página.

Detalhes e limites conhecidos em `references/base.md`, `references/merge.md` e `references/knowledge-doc.md`.

## Apresentando

O HTML é um arquivo único, sem dependências de rede. Cada visão ocupa 100% da largura: o SVG usa
só `viewBox`, e a altura se ajusta à proporção.

| Tecla | Ação |
|---|---|
| `←` `→` | visão anterior/próxima (como slides) |
| `P` | modo apresentação (tela cheia). A barra e o painel somem e voltam ao passar o mouse no topo ou na borda direita |
| `Espaço` | anima: C4 dinâmico toca os passos; ArchiMate com âncora pulsa por distância; visões de camada revelam faixa por faixa |
| passar o mouse num nó | prévia: acende o nó e os vizinhos diretos, com partículas nas relações dele; o cartão lista as relações em português |
| passar o mouse numa relação | cartão explicando a relação: frase, significado, como ler a seta e impacto |
| clique numa relação | fixa o cartão, com link para o glossário daquele tipo |
| clique num nó | trace completo: o que ele alcança/o sustenta (laranja) e o que chega até ele/depende dele (azul); abre o painel de detalhes |
| `F` | enquadra o nó selecionado e seus vizinhos |
| `0` | ajusta à largura |
| roda / arrastar | zoom e pan (animando o `viewBox`, então o texto continua nítido) |
| `A` | partículas de fluxo nas relações |
| `R` | rótulos das relações ArchiMate |
| `M` | matriz de dependência (visões de impacto). Clicar numa linha destaca o elemento |
| `L` · `G` · `T` · `E` | legenda (com as setas reais) · glossário de relações · tema claro/escuro · exportar SVG/PNG |
| duplo clique | abre a visão cujo scope/âncora é aquele nó (drill-down) |
| `?` | ajuda |

Se, no tamanho de tela atual, o texto cair abaixo de 14px, um aviso sugere zoom ou divisão da visão.

### Entendendo as relações

Algumas relações ArchiMate confundem quem vem do C4. A mais comum é o **serving**, cuja seta aponta
para quem **consome**, no sentido oposto do "usa" do C4. Por isso cada relação traz uma explicação
gerada a partir do modelo, por exemplo:

> **Hospedagem de contêineres serve API de Pedidos.** API de Pedidos usa a funcionalidade oferecida
> por Hospedagem de contêineres. Equivale a dizer "API de Pedidos usa Hospedagem de contêineres".
> *Se Hospedagem de contêineres falhar, há impacto em API de Pedidos.*

A explicação aparece:

- no cartão de hover;
- no painel lateral, onde as relações do elemento são listadas como frases;
- no glossário (`G`), que traz cada tipo com a seta desenhada, a forma de ler, um exemplo e as
  confusões comuns: serving × usa, realization × serving, direção do access, agregação × composição.

![Relação explicada no hover](img/hover-relacao.png)
![Glossário](img/glossario.png)

## Os cenários, com exemplos

Todos em `examples/loja-online/` (modelo em DSL) e `examples/telemedicina/` (modelo a partir de
texto livre: veja `entrada.md` e a seção *Premissas e inferências* do `ARCHITECTURE.md`).

### C4: nível e foco

`level` escolhe landscape, context, container, component ou dynamic. `focus` + `depth` recortam a
vizinhança, mesmo num modelo cheio de conexões. As relações declaradas entre componentes são elevadas
automaticamente ao nível da visão.

![Containers](img/c4-containers.png)
![Dinâmico](img/c4-dinamico.png)

### ArchiMate: camadas e visões entre camadas

`viewpoint: business | application | technology` gera as visões de camada. `product-support` parte de
uma oferta e desce até a infraestrutura, organizando por camada:

![Suporte à oferta](img/archimate-suporte-oferta.png)

`impact` sobre um application component traz tudo que depende dele (↑) e tudo que ele precisa (↓),
além da matriz:

![Impacto](img/archimate-impacto.png)
![Trace e matriz](img/trace-matriz.png)

A partir de texto livre (itens inferidos têm a marca `⚠︎`; o tracejado é do que está planejado):

![Texto livre](img/texto-livre-suporte.png)

### Aninhamento e C4 derivado

Nas visões ArchiMate, peça "containers dentro do sistema" (`"nesting": "nested"`, com `depth` para limitar os níveis):
o pai vira uma caixa grande com os filhos dentro. A visão `aplicacao-aninhada` do exemplo mostra o caso. Nas visões C4,
um modelo escrito em ArchiMate (componente realiza serviço, serviço serve outro componente) gera setas tracejadas
"via serviço"; `"derive": false` as desliga.

### Plataformas e agrupamentos

Quando os sistemas formam plataformas, modele cada uma como `grouping` e preencha `group` nos membros. Peça, por
exemplo, "mostre as interações entre a Plataforma de Vendas e a de Back-office": a visão `vendas-x-backoffice` do
exemplo (`groups: { only: [...], crossOnly: true }`) mostra só os sistemas que se falam entre as plataformas, cada
uma numa moldura. A visão `plataformas` traz o panorama C4 com as molduras.

## Documentação do nó

Cada nó da base (sistema, processo de negócio ou qualquer outro) carrega duas coisas: `properties`, fatos curtos para
filtrar (squad, linguagem), e **documentação**, texto livre em markdown com o que iria numa wiki. O texto fica na página
do elemento, depois de `<!-- archlens:end -->`, por isso exige uma base `markdown` ou `gbrain`; numa base `json`, o
pedido recusa com `E_STORE_DOC` (`archlens store convert` troca o conector).

**Para escrever:**

- **Pelo plano** (Planejar na GUI ou skill `archlens-plan`): peça "documente o nó X". O texto entra em `docs` no delta e
  é revisado antes do apply. Trocar ou limpar um texto existente abre uma pergunta, com a diferença à vista; o texto
  antigo fica só no git da base.
- **Direto no markdown**, em dois passos: edite só o trecho depois do bloco e rode `archlens build`. Até o build, o
  `ARCHITECTURE.md` e os HTML salvos ficam com o texto antigo, e o `archlens check` avisa (ou falha, se a base os mantém em dia). Essa edição não entra no
  histórico.

**Para ler:**

- cartão **Documentação** no painel do nó da GUI e aba **Documentação** no HTML gerado (ao lado de Detalhes), com o diagrama visível;
- seção Documentação em `archlens query <base> --element <id>`; com `--doc`, só o texto, como está na página;
- seção `Documentação dos nós` no `ARCHITECTURE.md`;
- busca com LLM, quando o agente abre o nó.

Para filtrar uma visão por valor de propriedade, use `where` (`references/views.md`): `{"notation":"c4","level":"landscape","where":{"squad":"Checkout"}}`.
O exemplo `examples/loja-online-vault` traz nós documentados. Detalhes em `references/base.md` e `references/merge.md`.

## Manter o ARCHITECTURE.md em dia

Gravar a base não mexe no `ARCHITECTURE.md` nem nos diagramas salvos: eles saem quando você pede (`archlens doc` e
`archlens build`) e, se já existem, o apply diz quais ficaram para trás. Se o documento é versionado, ligue a opção
`outputs` no topo do `architecture/archlens.json`, e toda gravação passa a refazê-lo:

```json
"outputs": ["document"]
```

`"diagrams"` faz o mesmo com `architecture/diagrams/`, ao custo de desenhar todas as visões a cada gravação. O `check` só
**falha** pelos arquivos dessa lista; sem ela, avisa e termina com código 0, então ligue a opção antes de contar com ele
no CI:

```bash
# .git/hooks/pre-commit
path/to/archlens/bin/archlens check || exit 1
```

```yaml
# CI (GitHub Actions)
- run: path/to/archlens/bin/archlens check
```

Em times com Windows, fixe as quebras de linha em LF para o documento e a base não mudarem só por causa do checkout
(o `check` já ignora CRLF, mas os diffs ficam limpos):

```gitattributes
# .gitattributes
ARCHITECTURE.md text eol=lf
architecture/** text eol=lf
architecture/**/*.png binary
```

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| visão de suporte para no negócio | faltam `realization`/`serving` ligando containers a application services e estes a processos |
| visão C4 vazia ou só com o sistema | os elementos não têm `c4.kind`, ou as relações ligam só intermediários (serviços, interfaces) sem dono com `c4.kind` (o dono realiza, compõe ou recebe a atribuição do intermediário) |
| `E_STORE_FORMAT` | base no formato 1.x: rode `archlens migrate <base>` |
| `E_STORE_CONFLICT` no apply | outro apply mudou um objeto do plano (ou criou um elemento parecido): refaça com `plan --answers` (no modo MCP, `remote pull` antes) |
| `E_REMOTE_STALE` | base gbrain no modo MCP sem espelho: `archlens remote <base> pull` |
| `E_STORE_GBRAIN_SURFACE` | o MCP do gbrain não liberou as ferramentas de gravação: `remote <base> check`, ou use o modo git |
| `E_STORE_GBRAIN_SLUG` | id com maiúscula ou acento numa base gbrain: use minúsculas sem acento |
| `W_REL_DIRECTION` | serving/realization invertido (quem serve é a origem) |
| texto pequeno no telão | visão grande demais: use `focus`, `granularity:"container"`, `collapse` ou divida em várias visões |
| checagem visual pulada | faltam `npm install` e `npx playwright install chromium` |
