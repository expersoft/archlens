# Changelog

Mudanças relevantes do archlens, por versão. Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/);
versões seguem [SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

### Adicionado

- **Base num PostgreSQL.** Uma base da GUI pode morar num PostgreSQL 16 ou mais novo: cada gravação entra inteira ou não entra, e quem edita partes diferentes ao mesmo
  tempo não se atrapalha. A tela é a mesma. As skills e a CLI ainda não abrem uma base do banco; para elas, exporte uma cópia
  ([como preparar e migrar](docs/servidor.md#12-postgresql)).
- **`archlens store copy`** leva uma base de uma pasta ou de um gbrain para o banco, e a traz de volta em json ou markdown, com o histórico. Ela confere a cópia antes de
  concluir, e a origem não muda. `--dry-run` ensaia e `--verify` compara.
- **`archlens db migrate` e `archlens db check`** criam ou atualizam as tabelas e conferem contato, TLS, versões, permissões e isolamento. No Docker Compose e no Kubernetes, a
  atualização roda sozinha antes de o servidor subir.
- **`archlens backup --config`** copia todas as bases da GUI de uma vez, as do banco também. A cópia agendada já as inclui.
- **Uma tela só para consultar e mudar.** A GUI deixa de ter os modos Navegar e Planejar. A conversa, à direita, responde perguntas e planeja mudanças; o
  diagrama, a árvore, a busca e os detalhes mostram a base **Gravada**, **Com mudanças** ou as duas **Lado a lado**; e propriedades e documentação se editam
  onde você está. `Enter` passa a enviar a mensagem. Rascunhos e conversas já guardados no navegador continuam valendo
  ([para onde foi cada coisa](docs/GUIA.md#planejar-pela-gui)).
- **Editar no próprio diagrama, sem gastar tokens.** Clicar num nó, em ArchiMate ou C4, põe junto dele uma barra para mudar nome e descrição, o ciclo de vida, criar um
  elemento e excluir, com o impacto mostrado antes, em vermelho no diagrama. **Novo**, na barra de cima, cria de qualquer tela, sem escolher um nó, e o `+` das linhas da árvore cria no lugar, um nome atrás do outro ou de uma lista colada, inclusive numa base vazia. **Mudanças** passa a desfazer campo a campo e a responder às perguntas do plano. Funciona com
  `plan` ligado e sem `llm`; só a Conversa fica sem quem responda ([GUI](docs/GUI.md#editar-o-nó-pela-tela)).
- **Ligar elementos pela tela.** Pela barra do nó, pela tecla `C`, pela busca ou arrastando, no diagrama e na árvore, com só os tipos de relação que valem para o par e o que
  cada um muda na análise de impacto. Clicar numa linha mostra o que há por trás dela e exclui as relações escolhidas ([GUI](docs/GUI.md#ligar-e-excluir-ligações)).
- **Login da empresa e permissões por base na GUI.** Com os blocos `auth` e `access` no `archlens-gui.json`, cada pessoa entra pelo provedor
  da empresa (OIDC: Entra ID, Okta, Cognito, Keycloak) e, em cada base, é `leitor`, `analista` ou `editor`, conforme o grupo. As
  credenciais do servidor só clonam os repositórios que `plan.repositories` libera para a base. O guia
  [`docs/login.md`](docs/login.md) traz o passo a passo e um exemplo pronto com o Keycloak. Sem `auth`, o uso local não muda.
- **Quem gravou.** Com login, cada rodada do histórico guarda o nome de quem a aplicou, que aparece no cartão do elemento, no
  `ARCHITECTURE.md`, no `query` e no histórico do gbrain; no gbrain em modo git, a pessoa também é a autora do commit. O email não entra na
  base. Pela CLI, `archlens apply` e `merge --apply` aceitam `--author "Nome"`.
- **Registro do servidor.** Com login, cada entrada, saída, recusa e gravação vira uma linha JSON, no arquivo de `audit.file` ou na saída do
  processo ([`docs/login.md`](docs/login.md#quem-gravou)).
- **Limite de uso do modelo por pessoa.** Com login, `llm.dailyTokens` é o teto de tokens de cada pessoa por dia, somando perguntas e planejamento.
  A tela avisa a partir de 80%. `usage.file` guarda o gasto de cada chamada e serve também só para medir, sem limitar
  ([`docs/login.md`](docs/login.md#limite-por-pessoa)).

- **O servidor pronto para operar.** Porta interna com saúde e métricas do Prometheus, log em JSON com um código que liga o erro da tela à linha do log, base criada ao
  subir (`create`) e cópia agendada das bases. Tudo opcional e desligado por padrão ([GUI](docs/GUI.md#operar-num-servidor)).
- **Imagem do servidor** em `ghcr.io/expersoft/archlens`, para amd64 e arm64, sem privilégio e com a raiz só de leitura ([como usar](docs/servidor.md#a-imagem)).
- **Docker Compose pronto.** Cada versão traz `archlens-compose.tar.gz`, com um exemplo que sobe o archlens com HTTPS, login e uma base num
  comando só, e a base para produção. O [guia do administrador](docs/servidor.md) vai da instalação à restauração ensaiada.
- **Chart Helm para Kubernetes,** em `oci://ghcr.io/expersoft/charts/archlens`, com exemplos para EKS, AKS e clusters da empresa. Testado num cluster local; EKS e AKS ainda não
  ([como instalar](docs/servidor.md#11-kubernetes)).
- **Queda de contato não tira mais a base do ar.** Sem a rede, o disco ou o remoto do gbrain, a GUI continua com a última leitura, diz desde quando, guarda o
  rascunho e espera para aplicar; quando o contato volta, ela percebe sozinha. `/readyz` continua 200, e a métrica `archlens_base_stale` avisa quem opera
  ([GUI](docs/GUI.md)).
- **`archlens login-check`** confere a configuração do login antes de abrir para o time: segredos, emissor, grupos e endereços de retorno.
- **Blocos de login prontos** para Keycloak, Entra ID, Okta e Cognito em `deploy/login/`. O servidor recusa um bloco com campo por preencher.
- **O log diz quando alguém entra e não vê base nenhuma,** e se o provedor mandou os grupos.
- **O servidor recusa os segredos do exemplo** fora de `localhost`: eles são públicos.
- **`archlens backup` e `archlens restore`** copiam uma base em uso e a trazem de volta.

### Mudado

- **Respostas longas não caem mais por silêncio.** A conversa e as gravações mandam um sinal a cada 15 segundos, e um proxy na frente não as corta.
- **Incompatível: o `archlens serve` não escuta mais na rede sem login.** `--host 0.0.0.0` sem `auth` é erro ao iniciar. Se você já tem um
  proxy com login na frente, acrescente `--no-auth`, ou `"auth": false` no arquivo.
- **Incompatível: a API da GUI responde 404, e não 400, para uma base que não existe.**
- **O `ARCHITECTURE.md` e os diagramas salvos saem quando você pede.** Aplicar um plano, pela CLI ou pela GUI, grava só a base, o que
  em bases grandes é bem mais rápido, e diz quais arquivos salvos ficaram para trás. `archlens doc`, `archlens build` e o novo botão
  **Atualizar arquivos salvos** da GUI os refazem. Para refazê-los a cada gravação, como antes, ponha no topo do `archlens.json`
  `"outputs": ["document", "diagrams"]`, ou só um deles.
- **`archlens check` só falha pelos arquivos que a base mantém em dia.** Quem usa o `check` no CI para garantir o `ARCHITECTURE.md`
  precisa de `"outputs": ["document"]` no `archlens.json`; sem a opção, ele avisa e termina com código 0. Ele agora também compara os
  diagramas salvos.
- **O teto `plan.maxTokens` conta igual em todos os provedores:** a entrada fora do cache, a gravada nele e a saída. Nas APIs compatíveis com a da
  OpenAI, o que foi lido do cache deixa de contar; na Anthropic, o que é gravado no cache passa a contar. O rodapé de cada chamada segue a mesma conta.
- **A v1 exige Node 22.18 ou mais novo** (na linha 23, 23.6 ou mais novo). Antes bastava o 18, que saiu de suporte em 2025. Para atualizar:
  instale a versão LTS de <https://nodejs.org> ou aponte `ARCHLENS_NODE` para um executável mais novo. A 0.x continua aceitando o Node 18.
- **Comandos que não desenham ficam mais rápidos.** O motor de layout só é carregado na hora de desenhar: `validate`, por exemplo, cai
  de cerca de 200 para 90 ms num exemplo pequeno.
- **O núcleo e a CLI passaram a TypeScript, rodado direto pelo Node.** Nada muda no uso nem na instalação: `archlens` e
  `scripts/archlens.mjs` seguem iguais. A primeira execução grava um cache na pasta temporária; `NODE_DISABLE_COMPILE_CACHE=1` o desliga.
- **O contrato dos conectores é assíncrono,** para caber um banco de dados ou outro store pela rede. Nada muda na CLI nem na GUI. Muda para quem
  importa o núcleo: `read`, `version`, `history`, `readDoc` e `apply` devolvem promise, assim como `plan`, `finalize`, `preview`, `show`, `query` e
  `apply` da API; `readSubgraph` deixou de ser método do conector e virou função; `recheck` virou `check(base, next)`; `objectVersions` pede o
  retrato. O novo guia [`docs/escrever-um-conector.md`](docs/escrever-um-conector.md) explica o contrato e traz os testes para conferir um conector.
- **Aplicar e reler ficam mais rápidos, sobretudo em markdown e gbrain,** porque cada página só é interpretada de novo quando o texto dela muda.
- **Uma gravação só mexe nos arquivos que a mudança toca.** Os commits, inclusive os do gbrain, trazem só as páginas afetadas. Uma página ou um JSON
  formatado à mão fica como está até uma mudança tocá-lo; antes, qualquer gravação o reescrevia. Um texto que alguém escreve durante um apply, numa
  página que ele não toca, não causa mais conflito.
- **A GUI só confere a base quando alguém a usa,** e não mais a cada poucos segundos: uma base parada não é lida, e depois de 30 minutos sai da
  memória. Uma mudança feita por fora aparece na primeira ação, se a última conferência tem mais de 2 segundos (30 num gbrain).
- **A GUI não trava enquanto lê, planeja ou grava uma base grande.** Cada base tem uma thread própria: as outras bases, e as visões
  da mesma base, continuam respondendo. Refazer o plano não relê a base; Aplicar continua relendo antes de gravar.
- **O `archlens serve` mostra o endereço na hora** e carrega as bases em segundo plano; a página avisa e abre sozinha. Uma base única
  que não abre continua encerrando o servidor com código 1, agora depois de o endereço sair. `Ctrl+C` durante uma gravação espera ela
  terminar; um segundo sai na hora.
- **Selecionar um elemento no diagrama virou uma lente.** Ele ganha um anel âmbar; os vizinhos ficam cheios, o resto da cadeia fica em meia
  força, com o texto legível, e o que não tem relação esmaece. A âncora de uma visão de impacto passa a ter um anel neutro, e a borda das
  formas mantém a cor da camada.
- **O diagrama usa a mesma fonte da GUI,** embutida no arquivo, sem buscar nada na rede. Cada HTML fica cerca de 35 KB maior. A posição das formas não muda.
- **O aviso de texto pequeno fala com quem lê:** diz como aproximar, sem citar opções da visão.

### Corrigido

- **A ordem das visões num gbrain se conserta sozinha** na gravação seguinte, quando a posição guardada nas páginas está errada.
- **O `gbrain-pack.yaml` apagado ou diferente do esperado volta** na gravação seguinte, numa base markdown ou gbrain.
- **`archlens serve --no-auth <base>` e `--open <base>`** tomavam a base como valor da opção e mostravam o uso.

## [1.0.0-alpha.0] — 2026-12-25

### Mudado

- **Abertura da linha 1.0.** A 1.0.0 passa a ser construída na branch `next`, em pré-versões; a 0.x continua na `main` e recebe só
  correções, que também chegam aqui. Esta primeira pré-versão tem o mesmo conteúdo da 0.7.0. Para experimentar as pré-versões:
  `claude plugin marketplace add expersoft/archlens@next`.

## [0.7.0] — 2026-12-25

### Adicionado

- **GUI: página inicial e árvore da arquitetura (P20).** A base abre numa página com quatro portas: a pergunta em texto (e até
  duas perguntas prontas), o panorama com as unidades, as pastas da árvore e as visões prontas. A aba **Árvore da arquitetura**
  organiza a base por unidade de negócio (com **Usa de outras unidades**) e por camada, com filtro, seletor de unidade e
  teclado; dois cliques abrem o gráfico principal do nó. O cartão do elemento ganha a seção **Gráficos**. Com duas ou mais
  unidades marcadas, **Ver o que cruza** mostra o que as liga e o que depende de duas delas, só por relações diretas. Veja o
  [guia da GUI](docs/GUI.md#entender-a-base-página-inicial-árvore-e-visões) e a [medição](docs/desempenho/medicao-3.md).
- **GUI: identidade visual própria (P19, corte 1).** Nova paleta clara e escura, com contraste conferido, fonte Atkinson Hyperlegible
  servida pela própria GUI, ícones e marca novos, e anel de foco visível nos controles. O cartão do elemento abre flutuando sobre o diagrama e pode ser
  fixado; a barra do diagrama ganha o menu **Exportar**, a trilha da visão e um modo compacto para telas estreitas. O tema do diagrama
  acompanha o da interface até você escolher outro.
- **GUI: diagrama de uma pasta da árvore.** Dois cliques (ou `Enter`) numa categoria, como Dados ou Ofertas, abrem o diagrama de tudo o que há
  nela e do que se liga direto a isso; em Sistemas e nas camadas, dos elementos e das ligações entre eles.
- **Mapa resumido para visões grandes (P05).** Uma visão grande demais para desenhar aparece como mapa: uma caixa por unidade e
  o número de ligações entre elas. Na GUI, dá para abrir uma unidade ou várias juntas, e **Desenhar tudo mesmo assim** tenta a visão completa por
  até 5 minutos, com **Cancelar**. Sem unidades para mapear, aparece a lista de sistemas. Uma visão que demora mais de 2 s mostra o mapa
  enquanto é desenhada. Vale também para a página de diagramas salvos e para `render`, `deliver` e `build`, onde `--full` desenha por inteiro.
  Veja o [guia da GUI](docs/GUI.md#visões-grandes-o-mapa-resumido) e o [da linha de comando](docs/GUIA.md#visões-grandes-demais).
- **Medição de desempenho (P05).** `npm run bench` gera bases sintéticas de 50 a 1 000 sistemas, em `json` e
  `markdown`, mede os gestos da GUI (no servidor e no navegador) contra os orçamentos e os da CLI, e grava o resultado em
  `bench/resultados/`, com uma tabela do que estourou. Veja [Medir desempenho](CONTRIBUTING.md#medir-desempenho)
  e o [antes e depois deste ciclo](docs/desempenho/medicao-2.md).
- **Release em um passo e documentação por público (P14).** O workflow "Preparar versão" (Actions) sobe a versão,
  regrava os manifestos do plugin, regenera o archlens-ask, fecha esta seção do changelog e abre o PR; na promoção para a
  `main`, a tag e o release do GitHub saem sozinhos. O mesmo trabalho roda à mão com `npm run release`. O README ficou
  curto; a configuração da GUI foi para [`docs/GUI.md`](docs/GUI.md), o fluxo de contribuição e de release para o
  [`CONTRIBUTING.md`](CONTRIBUTING.md), e a referência da CLI é gerada em [`docs/cli.md`](docs/cli.md). O CI confere os
  links e os comandos citados na documentação.
- **Segurança da GUI e do HTML gerado (P07).** O diagrama da GUI roda isolado da página (iframe sem origem): um
  script dentro dele não lê a interface, o armazenamento nem a API. O HTML gerado por `render` e `build` declara uma
  política de conteúdo (CSP) em que só o script do próprio archlens roda e a página não fala com a rede; o servidor da
  GUI envia CSP e cabeçalhos de segurança em toda resposta. Nenhum uso mudou: tema, exportações, apresentação e
  atalhos seguem iguais. Novo [`SECURITY.md`](SECURITY.md) e [modelo de ameaças](docs/modelo-de-ameacas.md).
- **GUI: Agrupar na barra, notação estável, espera por visão e etapas do Aplicar.** O diagrama ganha **Agrupar** na
  barra. A notação fica estável: o menu e o clique duplo respeitam a notação da visão, e o clique duplo
  em ArchiMate abre camadas aninhadas. Enquanto uma visão carrega, a barra e a linha de status mostram a espera (com
  **Cancelar**) e a edição fica em pausa; o texto em edição é preservado, e a visão nova não desmarca mais o nó. O
  **Aplicar** da GUI abre uma janela com o checklist das etapas e grava num worker. Na CLI, `archlens apply` imprime
  `✓ Conferindo o plano com a base atual`, `✓ Gravando a base (…)` e `✓ Gerando o ARCHITECTURE.md`, e `archlens build`
  imprime `visão k de n` na checagem visual. A skill `archlens-apply` passa a mostrar um checklist com esses passos.
- **GUI: Navegar editável, editor ampliado, logo e avisos.** Com o Planejar ligado, `Editar` no painel do nó do Navegar
  leva ao Planejar (aba **Nó**) com a mudança no Delta, somada ao rascunho existente, com exclusão mútua com o chat e a
  gravação. O editor da documentação ganha janela ampliada com sumário, **Lado a lado**, formatação, `Esc`/`Ctrl+Enter`
  e foco preso, e uma versão só de leitura. A aba **Nó** ganha o ícone "i"; o archlens ganha logo (lente) e favicon
  novos; o bloco `brand` do `archlens-gui.json` troca a marca do topo pelo logo da empresa (versão para o tema escuro,
  título da aba com o nome). Os avisos da visão saem da faixa e viram um selo ⚠ com painel e ações (agrupar, focar,
  camada, apresentar); `alerts` segue igual para a CLI e o `embed`.
- **GUI, rodapé de cada chamada:** na consulta e no Planejar, uma linha discreta com início, fim, duração e tokens
  (entrada, saída e cache, como o provedor informa). Vale também para chamadas que terminam em erro, e no Planejar fica
  salva com a conversa.
- **GUI, modo Planejar** (`archlens serve … --plan` ou `plan` no `archlens-gui.json`; desligado por padrão, exige LLM com
  ferramentas): chat que monta o delta e o plano, decisões por botões, prévia (diagrama, delta e plano), **Aplicar** com
  confirmação que regrava a base, o `ARCHITECTURE.md` e os diagramas, e rascunho das notas de interpretação. Rascunho no
  navegador, com `Abrir` e `Salvar`; anexar um repositório por URL git (um por rascunho), com token do git preso aos
  hosts de `plan.gitTokenHosts` (obrigatório com `plan.gitTokenEnv`) e `file://` só com `plan.allowFileUrls`. Aplicar usa
  o Chromium do servidor para os diagramas; sem ele a base é gravada e a GUI avisa. Com o modo ligado e fora de
  `localhost`, o terminal avisa que qualquer um que alcance a porta pode aplicar.
  Na tela: painel **Delta** na lateral direita (`Ctrl+Alt+B` ou `Ctrl+Shift+B`) com o que muda campo a campo;
  **ArchiMate | C4** e menu de contexto/clique duplo navegando sobre a base com o delta; largura dos painéis por ícones;
  `Ctrl+Enter` ou botão para enviar e **Limpar** (`/limpar`) para começar uma conversa nova. O teto `plan.maxTokens`
  vale por mensagem.
- **Limites do chat de planejamento:** o agente não tem ferramenta de gravar, de executar nem de rede; só planeja
  arquitetura, com frase fixa de recusa. Avaliação dos limites com `npm --prefix apps/gui run eval -- --plan-limits`
  (`--dry` sem chave), mais testes de servidor e ponta a ponta (`apps/gui/e2e/plan.test.mjs`).

- **Documentação do nó** (base `markdown` ou `gbrain`): `docs` no delta escreve o texto livre da página, com a diferença
  linha a linha no plano e pergunta `keep`/`take` ao trocar texto existente; a operação de store `putDoc` grava o texto e
  a rodada registra quais nós mudaram (`doc N` no resumo), sem copiar o texto. Base `json` recusa com `E_STORE_DOC`.
- **Documentação no painel do nó:** aba Documentação ao lado de Detalhes no HTML gerado e cartão Documentação no painel da GUI. O modo Planejar lê e edita o
  texto, com a diferença no painel Delta. A documentação também aparece no cartão de `query --element`, na busca com LLM
  e na seção `Documentação dos nós` do `ARCHITECTURE.md`.
- **`archlens query <base> --element <id> --doc`:** imprime o texto como está na página, títulos e wikilinks intactos,
  para editar sem perda.
- **`where` nas visões:** filtro por valor de propriedade, com os ancestrais como moldura (`references/views.md`). Sem
  resultado, a resposta diz que nenhum nó da visão tem o valor e quantos o têm fora dela. Um `where` malformado numa
  visão salva é erro em `validate`, `check` e `plan` (`E_VIEW_WHERE`).
- **GUI, painel do nó e edição no Planejar:** o painel do nó (Navegar e Planejar) vira cartões recolhíveis, com o
  cabeçalho na cor da camada, tetos e "Mostrar mais". No Planejar, a lateral direita ganha as abas **Delta** e **Nó**;
  propriedades (alterar, adicionar, remover) e documentação se editam pela tela, com `Confirmar`/`Cancelar` e tela cheia.
  As edições entram no Delta com o selo **tela** (ou **chat**) e **desfazer**, ficam numa camada própria do rascunho
  (sobrevivem a recarregar, `Salvar`/`Abrir` e `set_delta`) e, se o chat quiser mudar o mesmo valor, um aviso pede
  **Manter o seu** ou **Usar o do chat**. Rotas `/plan/edit` e `/plan/element`.
- **Delta:** `null` em `properties` remove a propriedade (com pergunta de conflito no merge).

### Mudado

- **GUI: a base não abre mais no panorama.** Abre na página inicial, e o panorama fica a um clique, em **Panorama da empresa**.
- **GUI: o Explorador deu lugar a duas abas, Visões e Árvore da arquitetura.** Um clique num elemento da árvore seleciona e
  mostra o cartão, sem trocar o diagrama; o diagrama abre com dois cliques, `Enter` ou pela seção **Gráficos**. O gráfico
  principal respeita a notação em uso: em ArchiMate, um sistema abre em camadas, e não no Contexto (C4).
- **GUI: as relações, o pai e os filhos no cartão são botões.** Dá para ir de um elemento ao outro só com o teclado, e nomes longos quebram
  a linha em vez de sair do cartão.
- **GUI: em base JSON, o cartão Documentação diz por que não há texto.** Antes a seção sumia sem explicação.
- **Cada visão é desenhada por si (P05).** Em `render`, `deliver`, `build` e no **Aplicar** da GUI, uma visão que falha fica fora da página, com um aviso
  que diz qual e por quê, e não impede as outras. A CLI sai com código 1 nesse caso. Com `--strict`, a página incompleta é recusada: código 3, e a
  anterior fica no lugar.
- **Desenho mais rápido (P05).** Diagramas C4 com mais de 60 caixas ou 120 linhas usam um posicionamento mais rápido: podem ficar mais largos e correr de
  cima para baixo. Os menores não mudam. Em ArchiMate, `layout.style: "auto"` deixa de testar `bands-flow` quando isso custaria caro demais; quem pede o estilo
  continua a recebê-lo. O `ARCHITECTURE.md` de bases grandes também é gerado mais depressa, com o mesmo conteúdo.
- **GUI: os diagramas são calculados fora do servidor de pedidos (P05)**, em threads com limite de tempo e de memória: um diagrama pesado não prende mais a interface. A
  base só é relida quando algum arquivo dela muda.
- **GUI, mudança de comportamento no clone:** o servidor recusa clonar de endereços de rede interna (`localhost`,
  redes privadas, link-local). Para clonar de um Git interno, declare o host em `plan.gitHosts`; os hosts que já estão
  em `plan.gitTokenHosts` continuam valendo. Com `plan.gitHosts` definido, só os hosts listados são clonados.
- **GUI: erro inesperado do servidor** (incluindo erros do sistema, como arquivo sem permissão) responde "erro interno
  do servidor"; o detalhe fica no log do servidor. Nas demais mensagens, o caminho absoluto de um arquivo vira só o
  nome dele.
- **Imagens na documentação de um nó:** com a política de conteúdo, só imagens `https` (e embutidas) aparecem; imagem
  por `http` ou por caminho relativo deixa de carregar.
- **`archlens check`:** a mensagem de documento desatualizado agora manda rodar `archlens build` e cita a documentação de
  um nó entre as causas.
- **Núcleo:** aplicar, documentar e construir os diagramas viraram funções do núcleo (`scripts/lib/apply-flow.mjs` e
  `scripts/lib/build.mjs`), usadas pela CLI e pela GUI; o comportamento da CLI não muda.

### Corrigido

- **Remover relações paralelas podia apagar a relação errada.** Com três ou mais relações iguais (mesmas pontas e mesmo tipo)
  gravadas **sem `id`**, um delta que removia duas podia apagar uma que ninguém pediu e manter outra. Se você já removeu mais de
  uma paralela na mesma rodada, numa base cujas relações não têm `id`, confira as que ficaram (o git mostra o antes e o
  depois). A prévia também passa a marcar a relação certa.
- **Trocar uma relação por duas paralelas numa rodada só.** O delta que remove a antiga e traz as duas novas não gera mais um
  conflito falso, e a prévia mostra uma removida e duas novas.
- **Sistemas sem ligações nas visões ArchiMate com `granularity`.** A relação de um container ou componente escondido sobe
  para o sistema ou container visível, com ou sem âncora, como relação derivada. As setas que pulavam o sistema somem.
- **Planejado e inferido não se confundem mais.** O inferido tem a marca `⚠︎`; o tracejado fica só para o ciclo de vida, também
  no esboço da prévia, e a legenda explica os dois.
- **A prévia mostra as decisões sobre a própria visão**, numa etiqueta no canto do diagrama. No Planejar da GUI, uma visão
  salva que só muda na definição passa a entrar na prévia.
- **Panorama e matriz de impacto em bases grandes (P05).** Numa base de 200 sistemas a GUI abria sem diagrama nenhum, e aplicar uma edição gravava a base sem
  atualizar os diagramas; com 1 000 sistemas, a matriz de impacto podia derrubar o servidor. Agora o que não cabe vira mapa resumido.
- **gbrain (modo git) com git 2.56 ou mais novo:** o `apply` voltou a deixar intactas as branches de acompanhamento
  do clone do usuário (`origin/<branch>`). A partir do git 2.56, um push pela URL também move a branch de
  acompanhamento do remote que usa aquela URL; o conector agora a devolve ao valor anterior logo depois do push.
- **`check-docs`:** confere o destino de badges (`[![img](...)](destino)`), aceita parênteses no destino
  (`notas(1).md`), só fecha um bloco de código com a mesma cerca, sem texto e de tamanho igual ou maior (CommonMark), e
  recusa link relativo que sai do repositório.
- **Workflow "Preparar versão":** se o PR da versão abrir e o CI não for disparado, o job termina com um aviso e o
  comando para rodar o CI à mão, em vez de ficar vermelho sem caminho de retomada.
- **`ARCHITECTURE.md` com aplicação ou oferta `retired`:** o documento volta a ser gerado (antes parava com
  `E_VIEW_STATUS`). A "Rastreabilidade" deixa de fora o que está `retired` e o que está dentro dele; o elemento
  aposentado continua em "Ciclo de vida". Uma visão salva ancorada nele fica fora da página, com aviso, até ser ajustada.

## [0.6.0] — 2026-11-03

### Adicionado

- **Comando `archlens`** (`bin/archlens` e `bin/archlens.cmd`, #30): acha o Node (`ARCHLENS_NODE` ou o do PATH), confere a
  versão mínima e roda a CLI; as skills, as referências e os guias passam a usá-lo.
- **GUI, fase 1** (`apps/gui/`, #24): interface web local e somente leitura sobre a base. Diagrama no centro; conversa e
  histórico, Explorador (visões salvas e sugeridas, árvore por camada, filtro) e Detalhes ("Nesta visão" e "Na base");
  menu do botão direito, duplo clique, trilha, notação ArchiMate | C4, tema, busca por nome (`Ctrl+K`) e seletor de
  base. Teste ponta a ponta em Chromium (`npm --prefix apps/gui run test:e2e`).
- **`archlens serve <base> [--port N] [--host H] [--open]`** (ou `--config archlens-gui.json`, com várias bases) abre a GUI.
- **Núcleo:** modo `embed` do HTML (ponte `postMessage` com a GUI, sem a moldura da página) e `buildView`, que monta a
  visão a partir de uma especificação, devolvendo também o `viewData`.
- **GUI, fase 2** (#26): busca em texto com LLM (opt-in): agente com ferramentas e modo sem ferramentas (JSON) para gateways
  que não as suportam; Anthropic, OpenAI, OpenRouter e gateways compatíveis (URL, autenticação, cabeçalhos e parâmetros
  configuráveis); chave só por ambiente ou `.env`; tetos de rodadas e de tempo; respostas em visão, cartão de elemento,
  tabela ou esclarecimento; conversa com cancelamento da pergunta anterior; telemetria sem o texto da pergunta por
  padrão.
- **`archlens serve --llm anthropic|openai [--model M] [--endpoint URL] [--env-file PATH]`** liga a busca em texto. Sem a chave, `--llm` impede a subida; o `llm` do `archlens-gui.json` só
  desliga a busca, com aviso no terminal e na caixa de pergunta.
- **Avaliação da busca** (`npm --prefix apps/gui run eval`): roda as perguntas do archlens-ask contra o gabarito, com
  `--dry` para conferir o encanamento sem chave.
- **`nesting.except` na view spec** (#26): aninha ou desaninha elementos um a um, no sentido contrário ao do `nesting` da
  visão. A GUI ganha `Agrupar tudo`/`Desagrupar tudo` no diagrama e `Agrupar aqui dentro`/`Desagrupar` no menu do
  elemento.
- **`llm.maxHistory`** no `archlens-gui.json` (#29): quantas perguntas anteriores vão junto com a nova (0 a 50,
  padrão 4).
- **Exemplo com OpenRouter** (#28): `examples/loja-online/archlens-gui.json` e `.env.example`, com o modelo DeepSeek flash.

### Mudado

- **GUI, tema** (#29): o tema da interface e o do diagrama são independentes; o diagrama ganha o próprio botão ☀/☾ e o
  `T` dentro dele troca só o diagrama.

### Corrigido

- **GUI com base remota** (#25): o menu do botão direito abre na hora (o cartão sai do snapshot em memória, sem reler o
  conector) e a conferência da base remota roda numa worker thread, sem travar o servidor.
- **GUI, botão de agrupar** (#28) no padrão dos demais botões da barra.

### Segurança

- **GUI, ferramentas de desenvolvimento** (#27): `vite` 5.4.21 → 6.4.5 e `vitest` 2.1.9 → 4.1.12, fechando os alertas do
  `npm audit` (`tinypool`, `@vitest/mocker`, `esbuild`). Nada muda no que o `archlens serve` executa; rodar os testes
  da GUI passa a pedir Node 20 ou mais novo.

## [0.5.0] — 2026-10-28

### Adicionado

- **archlens-ask** (`portable/archlens-ask/`, #21): pacote de texto puro para consultar a base no gbrain a partir de
  assistentes sem execução de código (M365 Copilot, Claude Desktop), via MCP. Responde em markdown e/ou Mermaid
  (ArchiMate em `flowchart` com as cores do archlens; C4 na sintaxe C4 do Mermaid) com a seleção da `archlens-query`.
  `REFERENCE.md` e o gabarito de validação são gerados por `npm run ask`; `npm run check-ask` avisa quando o pacote
  fica para trás (fora do `npm test`). `AGENTS.md`/`CLAUDE.md` pedem que toda mudança no archlens avalie e atualize o
  pacote no mesmo PR.
- **Versão por objeto** (#18): o plano final guarda em `objects` a versão de cada objeto que altera e de cada objeto em que suas
  decisões se apoiaram; o `apply` só recusa (`E_STORE_CONFLICT`, com os objetos pelo nome e o `plan --answers`) se algum
  deles mudou. Applies de domínios que não se cruzam passam em paralelo. `markdown` e `gbrain` versionam por objeto; `json`
  continua com a versão da base inteira.
- **Duplicata criada em paralelo**: o `apply` refaz a busca de possíveis duplicatas para os elementos que o plano cria; um
  candidato que não estava na base do plano é conflito (`reason: "possible-duplicate"`).
- **`archlens init <pasta> --store json|markdown|gbrain`**: cria a base com o repositório escolhido no `archlens.json`
  (sem credenciais) e o `.gitignore` de `.archlens/`.
- **Conector `gbrain`** (#18), com a base inteira (elementos, manifesto, visões, notas e histórico) em páginas legíveis sob um
  `prefix`: **modo git** (o CLI lê a ponta remota numa worktree destacada e grava um commit com push por apply; o clone do
  usuário não muda) e **modo MCP** (o agente chama as ferramentas do gbrain a partir de pedidos do CLI, que mantém um
  espelho local em `.archlens/mirror/`).
- **`archlens remote <base> pull`** (sincroniza o espelho do modo MCP, vendo também páginas removidas) e **`remote <base>
  check`** (confere a sessão do MCP e se gravar está liberado).
- **`apply` no modo MCP**: releitura do conjunto de leitura (`--read-check`), gravação com `expected_revision` e
  `request_id`, conferência dos recibos (`--receipts`, com o pedido de seguimento das tags), `--resume` e `--undo` a partir
  do registro do apply em `.archlens/applies/`.
- **`store convert` para o gbrain** (`--to gbrain --mode git|mcp`) e de volta (`--to json|markdown`), levando o texto das
  pessoas e `notes/removidos/`.
- **`npm run test:gbrain`**: integração com um gbrain real (0.60.304) num ambiente temporário (PGLite, sem embeddings, nada
  global), fora do `npm test`.
- **Exemplo `loja-online-gbrain`** (#19): a loja-online como base compartilhada num gbrain local.

### Mudado

- **Container de tópico como evento** (#20): `c4.kind: container` aceita também `application-event`, para um tópico aparecer
  como evento nas visões ArchiMate e como fila/tópico no C4 (antes, `E_C4_TYPE`; a migração de bases 1.x com o override
  `archimate: application-event` em `c4:container` era recusada).
- **Rodada do histórico numerada ao gravar** (#18): o id `<data>-<seq>` é atribuído pelo `apply`, contando as rodadas que já estão
  no histórico; o `entry.id` do plano é provisório. Acrescentar a rodada nunca causa conflito.

### Corrigido

- **Skills instaladas por link simbólico** (#17, `ln -s <repo>/skills/archlens-* ~/.claude/skills/`): o CLI e as referências
  eram citados como `$SKILL_DIR/../..`, que o Node e a leitura de arquivos resolvem como `~/.claude` (o `..` é cortado antes
  de seguir o link). As skills agora definem `ARCHLENS="$(realpath "$SKILL_DIR/../..")"` e usam `$ARCHLENS`; um teste
  instala uma skill por link e roda o CLI por ele.

## [0.4.0] — pré-release

### Mudado (incompatível)

- **O `SKILL.md` da raiz saiu** (#15): a skill única virou três (`skills/archlens-plan`, `archlens-apply`, `archlens-query`).
  Quem tem `~/.claude/skills/archlens → <repo>` troca o link: instale o plugin ou use
  `ln -s <repo>/skills/archlens-* ~/.claude/skills/`.
- **Formato canônico 2.0** (#13): a base guarda tipos ArchiMate, o perfil C4 em `c4.kind`, uma lista plana com `parent` e só
  relações ArchiMate. `c4:*`, `uses` e `children` continuam aceitos na entrada (prompt, delta, scan) e são traduzidos.
  Bases 1.x são recusadas com `E_STORE_FORMAT`; `archlens migrate <base>` converte, conferindo que o modelo não muda
  de sentido. Bancos de dados passam a ser `application-component` com a tag `database`.

### Adicionado

- **`archlens plan` / `apply` / `show`** (#15): `plan` compara o delta com a base e grava um plano (aberto, com perguntas, ou
  final); `plan --answers` reaproveita as respostas; `apply` grava um plano final; `show` imprime o relatório. O **plano
  final carrega as operações do store** e a versão da base, e o `apply` recusa se a base mudou. `merge` segue como atalho.
- **`archlens query`** (#15): responde em markdown (padrão) ou JSON (`--format`) a uma visão ou spec, e `--element <id>` dá o
  cartão do elemento (pai, filhos, relações, fontes, rodadas; `--depth` inclui o que está em volta).
- **Prévia de plano final**: `render`/`deliver`/`build`/`resolve`/`views` com `--plan <plano.json>` desenham a base com o plano, aberto ou final, já aplicado. `render` e `deliver` não gravam nada; `build` grava os diagramas em `architecture/diagrams/` (a base não muda).
- **Plugin com três skills** (#15; `archlens-plan`, `archlens-apply`, `archlens-query`) em `.claude-plugin/`; exemplo em
  `examples/telemedicina/plano-02*.json`.
- **Versão do plugin sincronizada**: `npm version` regrava `.claude-plugin/plugin.json` e `marketplace.json` a partir do
  `package.json` (`scripts/sync-plugin.mjs`); um teste recusa manifestos fora de sincronia. README com atualização e publicação.
- **Conector `markdown`** (#14): a base vira um vault (uma pasta por tipo ArchiMate, um `.md` por elemento) que abre no Obsidian;
  escolhido por `store.kind` no `archlens.json`. Exemplo em `examples/loja-online-vault/`.
- **Contrato de conector** (#14) com gravação por operações atômicas e versão do conteúdo (`E_STORE_CONFLICT` quando a base muda
  entre o plano e o `--apply`); os conectores `json` e `markdown` dão a mesma versão para a mesma base.
- `archlens store convert <base> --to markdown|json`: troca o conector da base na mesma pasta, sem mudar a versão nem
  apagar arquivos que a base não possui.
- **Schema pack do gbrain** (`gbrain-pack.yaml`) gerado na base `markdown`.
- Propriedades do usuário com listas de texto e catálogo opcional no `archlens.json` (`W_PROPERTY`).
- C4 gerado de modelos ArchiMate: setas derivadas através de serviços, interfaces e funções de aplicação.
- Aninhamento visual nas visões ArchiMate (`"nesting": "nested"`, com `depth`).

## [0.3.0] — pré-release

### Adicionado

- **Leitura de repositórios** (`archlens scan`, #10): pasta local ou URL git vira um delta com proveniência
  (`kind: repo`, `ref <url|caminho>@commit`, arquivo e linha). Lê docker-compose, Kubernetes, Helm (opcionalmente
  renderizado com `--helm-render`), Terraform, OpenAPI, AsyncAPI, manifestos de build e a saída do graphify
  (módulos, fluxos, conceitos de negócio e comunidades). O papel do repositório é sempre perguntado: serviço
  (container / application component) ou sistema com os deployáveis como containers; a base vem de `--base`, e o
  sistema nunca é presumido pelo nome do repositório.
- Correlação entre repositórios: produtor e consumidor de um tópico viram fluxo; placeholders `ext.*` criados por
  um repositório são assumidos pela leitura do repositório real; nova leitura não duplica e acompanha o commit
  mais recente; o que sumiu vira pergunta.

## [0.2.0] — pré-release

A base de conhecimento passa a evoluir por rodadas, sem ser refeita a cada prompt, e ganha uma fonte de verdade
separada do documento.

### Adicionado

- **Evolução incremental da base** (#5): cada informação nova vira um delta que passa por
  `merge --plan` → perguntas → `merge --apply`. Inclui casamento de entidades (id, alias, nome parecido), conflitos
  campo a campo, proveniência por item (`sources`), ciclo de vida (`planned`, `active`, `deprecated`, `retired`) e
  histórico de rodadas.
- **Rascunho e prévia** (#6): status `draft` com notação de esboço à mão (rough.js, hachura no estilo Sketch do
  draw.io) e diagramas gerados a partir de um delta ou plano ainda não aplicado, com marcadores `+ ~ − ?` e itens
  removidos como fantasmas. A prévia nunca grava a base.
- **Agrupamentos e molduras** (#8): elemento `grouping` com membros pelo campo `group`; visões recortadas por
  agrupamento (`groups.only`, `crossOnly`); molduras no C4 e no ArchiMate (uma por grupo e camada), ligadas ou
  desligadas pela visão.

### Mudado

- **Modelo canônico fora do `ARCHITECTURE.md`** (#7): a fonte de verdade fica na pasta `architecture/` (manifesto,
  `model.json` ou `model/*.json`, visões, histórico, notas), atrás de uma camada de armazenamento. O
  `ARCHITECTURE.md` passa a ser 100% gerado e determinístico. Novos comandos `archlens migrate` (converte bases no
  formato antigo) e `archlens check` (documento em dia, para CI e pre-commit). Bases antigas continuam legíveis.
- Exemplos `loja-online` e `telemedicina` migrados para `architecture/`.

## [0.1.0] — 2026-10-04

Primeira versão: arquitetura como modelo (ArchiMate 3.2 com perfil C4), diagramas como consultas.

### Adicionado

- Entrada em texto livre ou DSL JSON; `ARCHITECTURE.md` como base de conhecimento.
- Visões C4 (landscape, context, container, component, dynamic) com `focus`/`depth`, elevação de relações,
  notação de mensageria e `expand` multi-sistema (#1).
- Visões ArchiMate por camada, travessia de suporte, matriz de impacto, derivação e granularidade C4; layouts
  ortogonais `flow`, `bands`, `bands-flow` com escolha automática (#4).
- Relações explicadas em português, HTML animado num arquivo único, checagem visual com screenshots.
- `\n` força quebra de linha em nomes; `expand` no schema da visão (#2). Zoom/pan na tela inteira (#3).

[Não lançado]: https://github.com/expersoft/archlens/compare/v1.0.0-alpha.0...HEAD
[1.0.0-alpha.0]: https://github.com/expersoft/archlens/compare/v0.7.0...v1.0.0-alpha.0
[0.7.0]: https://github.com/expersoft/archlens/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/expersoft/archlens/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/expersoft/archlens/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/expersoft/archlens/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/expersoft/archlens/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/expersoft/archlens/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/expersoft/archlens/releases/tag/v0.1.0
