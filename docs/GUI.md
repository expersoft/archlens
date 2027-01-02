# GUI: configurar e operar o `archlens serve`

Configuração e operação da GUI web: o servidor, a pergunta em texto, o planejamento e a edição pela tela. Para usar a GUI no
dia a dia, veja o [guia](GUIA.md#planejar-pela-gui). Para instalar e manter um servidor para um time, veja o [guia do administrador](servidor.md).

Uma interface web local para **explorar** a base: a página inicial ou o diagrama no centro, à esquerda a conversa e o
histórico, as visões ou a árvore da arquitetura, e o cartão do elemento à direita. Veja
[Entender a base](#entender-a-base-página-inicial-árvore-e-visões).

```bash
npm run gui:build                                  # uma vez: instala e compila o front (apps/gui/dist)
bin/archlens serve architecture --open   # [--port N] [--host H]; padrão 127.0.0.1:5180
bin/archlens serve --config archlens-gui.json   # várias bases
```

```json
{ "bases": [{ "id": "loja", "name": "Loja online", "path": "examples/loja-online/architecture" }] }
```

Os `path` do `archlens-gui.json` valem a partir da pasta do próprio arquivo, não de onde o comando roda; cada base
precisa de `id` único e `path`.

O endereço sai na hora, e as bases carregam em segundo plano. Quem abre a página antes vê "Carregando a base…", e ela entra
sozinha assim que puder; com várias bases, as que já carregaram podem ser usadas enquanto as outras carregam. Uma base única que
não abre encerra o servidor com o erro (código 1); com `--config`, ele só encerra se nenhuma abrir. Falta de contato não encerra: o servidor avisa e
continua tentando.

**Mudanças feitas por fora** (num editor, pela CLI, por outra pessoa) aparecem sem reiniciar, na primeira ação depois delas: ao usar uma base, a GUI confere se
ela mudou, se a última conferência tem mais de 2 segundos (30 num gbrain no modo git, e aí quem mostra a mudança é a ação seguinte). Recarregue a
página, ou navegue, para ver a versão nova. Uma base que ninguém usa não é conferida, e depois de 30 minutos sai da memória; o uso seguinte a lê de
novo, o que numa base grande leva alguns segundos.

**Sem contato com a base** (a rede, o disco ou o remoto do gbrain caiu): a GUI continua com a última leitura. Uma faixa acima do diagrama diz desde
quando. Ver, buscar e editar o rascunho funcionam; **Aplicar** espera. Quando o contato volta, a faixa some sozinha. Uma chave vencida
ou um endereço errado do gbrain aparecem do mesmo jeito: se não voltar, `archlens validate` diz o motivo. Se o contato já faltava quando a
base ia ser aberta, não há leitura para mostrar: a tela diz isso, e a base abre sozinha depois. Uma base que responde, mas não serve (um arquivo
quebrado, a pasta errada), sai do ar com o erro, como sempre.

**Para encerrar,** `Ctrl+C`. Se uma gravação está em curso, o servidor espera ela terminar; um segundo `Ctrl+C` sai na hora.

> **Em equipe:** escutar fora de `localhost` (`--host 0.0.0.0`) exige o login da empresa, com permissões por base: veja
> [Login e permissões](login.md). Sem ele o servidor não sobe, a não ser com `--no-auth` (ou `"auth": false`), para quem já tem um
> proxy com login na frente: aí **todos que alcançam a porta podem tudo**.

O que faz:

- **Navega** pelas visões: botão direito no elemento abre o menu de visões (contexto, containers, componentes,
  suporte, impacto…), duplo clique expande, a trilha e o histórico voltam a qualquer passo. A notação alterna entre
  ArchiMate e C4; o tema da interface (botão da barra do topo) e o do diagrama (o mesmo botão ☀/☾ na barra do diagrama, ou `T`
  no diagrama) são escolhidos em separado; o painel esquerdo (`Ctrl+B`) e o direito (`Ctrl+Alt+B` ou `Ctrl+Shift+B`) seguem o seu gosto.
- **Uma tela só** para consultar e mudar; veja [A tela](#a-tela).
- **Cartão** do elemento: **Gráficos**, "Nesta visão" (tipo C4 e ArchiMate, papel, distância, relações como frases) e "Na base"
  (apelidos, pai, filhos, propriedades, fontes e rodadas). Em base `markdown` ou `gbrain`, o cartão Documentação do painel do nó traz o
  texto do nó; em base `json`, ele avisa que a base não guarda documentação.
- **Mostra um mapa resumido** quando a visão é grande demais para desenhar; veja [Visões grandes](#visões-grandes-o-mapa-resumido).
- **Busca por nome** (`Ctrl+K`), seletor de base, e a troca de base reinicia o histórico e abre a página inicial da outra.

- **Agrupar e desagrupar** (visões ArchiMate com elementos aninháveis): os botões `Agrupar tudo` e `Desagrupar tudo`
  da barra do diagrama aninham ou desaninham todos os elementos de uma vez, e o menu de contexto do elemento traz
  `Agrupar aqui dentro` e `Desagrupar` para um elemento só. Por baixo, a view spec ganha `nesting.except`, a lista dos
  elementos que ficam no sentido contrário ao padrão da visão.
- **Busca em texto** (opcional, com LLM): a caixa de pergunta da conversa transforma uma pergunta em linguagem natural
  numa visão, no cartão de um elemento ou numa pergunta de esclarecimento. Veja a seção seguinte.

O que não faz: **sem o planejamento ligado, só lê** e nunca grava a base (mudanças continuam em `archlens-plan` e
`archlens-apply`); veja "Planejar pela GUI" abaixo. O teste ponta a ponta, em Chromium real, é
`npm --prefix apps/gui run test:e2e`.

## Operar num servidor

Instalar, atualizar, copiar e resolver problemas estão no [guia do administrador](servidor.md); aqui, os campos do `archlens-gui.json` que
servem a isso. Todos são opcionais: sem eles, `archlens serve` funciona como no seu computador. Cada base deve
ter um servidor só.

```json
{
  "bases": [{ "id": "loja", "name": "Loja online", "path": "/data/loja/architecture", "create": "json" }],
  "log": { "format": "json" },
  "internal": { "port": 9464 },
  "backup": { "dir": "/backups", "everyHours": 24, "keep": 14 }
}
```

- **`create`** (`json` ou `markdown`): se a pasta da base não existe ou está vazia, o servidor cria a base ao subir. Uma pasta com qualquer
  coisa dentro nunca é tocada.
- **`databases` e `store`**: uma base num PostgreSQL, sem pasta ([como preparar e migrar](servidor.md#12-postgresql)):

  ```json
  {
    "databases": { "principal": { "urlEnv": "ARCHLENS_DB_URL", "adminUrlEnv": "ARCHLENS_DB_ADMIN_URL", "caFile": "banco-ca.crt" } },
    "bases": [{ "id": "loja", "name": "Loja online", "store": { "kind": "postgres", "database": "principal", "base": "loja" }, "create": true }]
  }
  ```

  | Campo | O que é |
  |---|---|
  | `urlEnv` | O **nome** da variável com o endereço, `postgres://usuario:senha@servidor:5432/banco`. O endereço escrito aqui é recusado |
  | `adminUrlEnv` | Idem, para o dono das tabelas. Só os comandos `archlens db` o leem; não é preciso defini-la no servidor |
  | `caFile` | O certificado da autoridade que assina o do banco, se ela não for pública |
  | `tls: "off"` | Desliga a cifra. Sem ele, o certificado é conferido, menos num banco na própria máquina |
  | `store.base` | O nome da base no banco. Sem ele, vale o `id` |
  | `create: true` | Se a base não existe no banco, nasce vazia quando o servidor a encontra pela primeira vez |

  A tela é a mesma; só o `ARCHITECTURE.md` e os diagramas gerados não existem numa base do banco.
- **`log.format: "json"`** (ou `ARCHLENS_LOG_FORMAT=json`): uma linha JSON por mensagem e por pedido, para quem coleta a saída de contêineres.
  Só um erro que impede o servidor de subir continua em texto. Quando a tela diz "informe o código X a quem administra", procure
  esse código no campo `request`. Nenhuma linha traz token, cookie, email, pergunta nem conteúdo da base.
- **`internal`** (ou `ARCHLENS_INTERNAL_PORT` e `ARCHLENS_INTERNAL_HOST`): uma segunda porta, desligada por padrão, para quem opera. Ela não pede login: não a
  exponha às pessoas. Sem `host`, escuta só em `127.0.0.1`.

  | Endereço | Responde |
  |---|---|
  | `/healthz` | 200 enquanto o processo atende; é a que decide reiniciar |
  | `/readyz` | 200 quando a primeira carga terminou e ao menos uma base está aberta ou só sem contato; senão, 503, também ao encerrar |
  | `/metrics` | pedidos, erros por código, gravações, logins, uso do modelo, bases abertas, bases sem contato e hora da última cópia, no formato do Prometheus |

  Com ela ligada, o servidor não encerra quando nenhuma base abre: fica de pé, diz 503 em `/readyz` e volta sozinho assim que
  uma abrir.
- **`backup`**: copia cada base para `dir` a cada `everyHours` horas (padrão 24) e guarda as `keep` mais recentes de cada uma (padrão 14). A
  primeira cópia sai logo após a carga, se a última já passou do prazo. Se uma cópia falha, o servidor avisa no log e tenta de novo em 15 minutos. Uma base fora do ar ou sem contato não é copiada, e o log diz quando ela sai e quando volta. Base num gbrain
  não entra: quem a guarda é o repositório dela.

**Copiar e restaurar à mão**, com o servidor no ar ou parado:

```bash
archlens backup architecture --out copias --keep 14
archlens restore copias/<nome>-<data> architecture --replace
```

`archlens backup --config archlens-gui.json --out copias` copia todas as bases da configuração, as do banco também; `--base` escolhe uma. Uma cópia volta para o
banco com [`archlens store copy`](servidor.md#cópias-de-uma-base-do-banco).

`--replace` guarda ao lado a base que estava lá. O servidor percebe a troca no uso seguinte. Uma cópia tem tudo que a base tem: guarde-a com o
mesmo cuidado.

## A tela

O diagrama fica no centro. À esquerda, o que há na base; à direita, o elemento, a conversa e as mudanças.

| Onde | O que tem |
|---|---|
| Topo | Seletor de base, busca (`Ctrl+K`), **ArchiMate \| C4** e o tema |
| Faixa esquerda | **Início**, **Árvore da arquitetura**, **Visões** e **Histórico** |
| Faixa direita | **Detalhes** do elemento, **Conversa** e **Mudanças**, com o número do que muda |

Cada pessoa vê só o que pode usar. Sem modelo de linguagem, a **Conversa** só explica por que ninguém responde. Sem o planejamento ligado, não há **Mudanças**, e a conversa
só responde perguntas. Com [login](login.md), quem é `leitor` vê só **Detalhes**.

**A coluna direita.** Ao clicar num elemento com a coluna fechada, o cartão flutua sobre o diagrama; o alfinete o fixa ao lado. Abrir
**Conversa** ou **Mudanças** abre a coluna, com as três abas. A borda dela muda a largura. Em janelas estreitas ela cobre o diagrama e fecha com `Esc`.
Com a coluna aberta em outra aba, clicar num elemento só avisa quem está selecionado, com o botão **Ver detalhes**: a conversa não sai da frente.

**Gravado, Com mudanças, Lado a lado.** Enquanto há um rascunho com mudanças, uma barra acima do diagrama escolhe o que a tela inteira mostra
(o diagrama, a árvore, a busca e os detalhes):

- **Gravado:** a base como está. Nada do rascunho aparece.
- **Com mudanças:** a base como o rascunho a deixa, com `+`, `~` e `−` no que entra, muda ou sai, e a barra em âmbar. Cada mudança nova
  passa a tela para cá.
- **Lado a lado:** os dois desenhos da mesma visão. A árvore e os detalhes seguem o rascunho.

Se a visão aberta não mostra alguma mudança, a barra diz quantas e oferece **Ver o que muda**. **O que muda** é uma visão que se refaz a cada
mudança. Ela mostra todos os elementos que o rascunho cria, altera ou tira; quando o C4 não consegue mostrar todos, abre em ArchiMate. Uma visão que só existe por
causa do rascunho diz isso em **Gravado**, com o botão para voltar a **Com mudanças**.

## Entender a base: página inicial, árvore e visões

Há quatro caminhos para entender a arquitetura: a pergunta em texto, as visões prontas, o panorama de cima para baixo e a
navegação pelos nós. A base abre numa **página inicial** que oferece os quatro, sem desenhar nenhum diagrama.

A faixa de ícones à esquerda tem **Início**, **Árvore da arquitetura**, **Visões** e **Histórico**. Início age no
centro; os outros três abrem ou fecham a lateral (`Ctrl+B`). Sem preferência guardada, a lateral abre na árvore.

### Página inicial

O título é "Por onde você quer entender *nome da base*?", com o total de unidades, ofertas e sistemas. Abaixo vêm:

- **A pergunta em texto.** Com LLM, o campo "Pergunte sobre a arquitetura" envia para a Conversa. Sem LLM, o campo "Buscar
  elemento pelo nome" só busca pelo nome.
- **Até duas perguntas prontas**, montadas da base e respondidas sem LLM: "O que sustenta *oferta*?" e "Quem depende de
  *sistema*?". São a oferta e o sistema (não externo) com mais relações diretas, sem contar o que está aposentado. Aqui a
  oferta é um produto; numa base sem produtos, um serviço de negócio.
- **De cima para baixo:** **Panorama da empresa**, a um clique, e as unidades de negócio (as 8 primeiras; **Ver todas na
  árvore** leva às demais). Clicar numa unidade abre o gráfico principal dela.
- **Pelos nós:** as pastas da árvore, com a contagem. Clicar abre a árvore naquela pasta.
- **Visões prontas:** até 6, as salvas primeiro, marcadas "salva" ou "sugerida". **Ver todas** abre a aba Visões.

O que não existe na base não aparece. Uma base sem elementos mostra só o título e "Esta base ainda não tem elementos."
Uma unidade aposentada ou sem elementos entra no total e na árvore, mas não na lista: não há o que abrir.

**Início** volta à página inicial de qualquer ponto. Ele limpa a seleção e guarda o histórico: **Voltar para …** reabre a
última visão, e os passos do Histórico continuam valendo. Se um plano foi aplicado nesse meio-tempo, a última visão é pedida de
novo antes de aparecer; os passos mais antigos continuam como foram desenhados. No Início não há visão, então o seletor **ArchiMate | C4** fica
desabilitado.

### Aba Visões

As visões salvas na base e as sugeridas (marcadas "Sugerida"), separadas em **C4** e **ArchiMate**.

### Aba Histórico

As visões e os elementos por onde você passou, com o que levou a cada um. Clicar volta àquele passo, no estado atual da base e do rascunho. A trilha acima do diagrama
mostra os mesmos passos.

### Árvore da arquitetura

De cima para baixo:

- **Unidades de negócio** (os agrupamentos da base; sem unidades, a pasta não aparece). Dentro de cada unidade ficam os
  elementos dela, por tipo, e **Usa de outras unidades**: os elementos de outra unidade que sustentam diretamente algum
  elemento desta, separados pela unidade de origem.
- **As camadas**, com pastas por tipo. Em **Negócio**: Ofertas, Serviços, Processos e funções, Pessoas e papéis,
  Informações. Em **Aplicação**: Sistemas, Serviços e funções de aplicação, Dados. Em **Tecnologia e física**: Nós e
  software, Serviços de tecnologia, Redes, Artefatos. As outras camadas têm uma pasta por tipo que existir.

Containers e componentes ficam dentro do sistema deles, e a unidade de cada elemento aparece como etiqueta. A pasta de uma
camada e **Usa de outras unidades** mostram o total das subpastas. A contagem não inclui o que está dentro de outro elemento
(os containers, dentro dos sistemas, não entram). Elementos aposentados aparecem com a etiqueta "aposentado".

Acima da árvore, **Filtrar a árvore** busca por nome ou id, sem distinguir acento nem maiúscula: no lugar da árvore vem uma
lista com tipo e unidade (os 100 primeiros; "Mais N elementos" diz quantos ficaram de fora). O seletor **Todas as unidades**
deixa escolher uma: aí ficam só as camadas, com os elementos dela.

| Gesto | Efeito |
|---|---|
| Um clique num elemento ou numa unidade | Seleciona e mostra o cartão. **Não troca o diagrama**; se o nó está na visão aberta, ele é destacado |
| Dois cliques ou `Enter` | Abre o gráfico principal |
| Um clique numa pasta, ou na seta de um elemento ou unidade | Abre ou fecha |
| Dois cliques numa pasta, ou `Enter` | Abre o diagrama do que há nela |
| `←` `→` | Abre, fecha, vai ao pai ou ao primeiro filho |
| `↑` `↓`, `Home`, `End` | Anda pela árvore |
| `Espaço` | O mesmo que um clique; numa unidade, também marca ou desmarca |

O **gráfico principal** depende do nó e respeita a notação em uso: a da visão na tela ou, na página inicial, a da última visão
aberta. Numa base recém-aberta, vale C4.

| Nó | Em C4 | Em ArchiMate |
|---|---|---|
| Unidade | Abrir grupo | Abrir grupo em camadas (aninhado) |
| Unidade sem sistema nem pessoa | Abrir grupo em camadas | Abrir grupo em camadas |
| Sistema | Contexto (C4) | Ver em ArchiMate (camadas) |
| Container ou componente | O do pai, com foco no nó | Ver em ArchiMate (camadas) |
| Tecnologia e física | Quem depende (só existe em ArchiMate) | Quem depende |
| Os demais | Do que depende (só existe em ArchiMate) | Do que depende |

Quando o nó não tem o gráfico da tabela (ninguém depende dele, por exemplo), abre **Ver em ArchiMate (camadas)**.
Uma unidade sem elementos ou aposentada não tem gráfico: a barra de cima diz por quê, e a tela não muda.

O **diagrama de uma pasta** junta todos os elementos dela, menos os aposentados:

| Pasta | O que aparece |
|---|---|
| Uma categoria (Dados, Ofertas, Serviços…) | Os elementos e o que se liga direto a eles, para mostrar, por exemplo, quem usa cada dado |
| Sistemas, ou uma camada inteira (Negócio, Aplicação…) | Só os elementos e as ligações entre eles; em ArchiMate, os containers aparecem dentro dos sistemas |
| Usa de outras unidades | Os elementos usados e quem os usa na unidade |
| Unidades de negócio | Os sistemas, nas molduras das unidades |

Dentro de uma unidade, ou com uma unidade escolhida no seletor, a pasta traz só o que é dela, mais as ligações diretas. O diagrama
abre em C4 quando essa é a notação em uso e o C4 mostra a pasta inteira (só sistemas e pessoas); nos demais casos, em ArchiMate. Uma
categoria pode trazer mais elementos do que a contagem na árvore, porque inclui os que ficam debaixo de outro nó (uma tabela
dentro do banco, por exemplo). Se a pasta é grande demais para desenhar, aparece o [mapa resumido](#visões-grandes-o-mapa-resumido).

O **cartão**, à direita, traz a seção **Gráficos**, com as mesmas ações do menu do nó no diagrama; o gráfico principal vem
primeiro. O cartão também aparece sobre a página inicial. As relações, o pai e os filhos listados nele são botões: com `Tab` e `Enter`
você passa de um elemento ao outro sem o mouse, e o foco vai para o título do novo elemento.

### O que cruza entre unidades

Marque a caixa de duas ou mais unidades e clique em **Ver o que cruza (N unidades)**. A seleção anterior é limpa, para o cartão
não cobrir o resultado; uma edição não confirmada pergunta antes. A visão "*A* e *B*: o que cruza" traz:

- os elementos das unidades marcadas ligados a elementos de outra unidade marcada;
- os elementos de outra unidade (ou sem unidade) sustentados por elementos de pelo menos duas das marcadas, com quem os
  sustenta.

Só entram **relações diretas**, e não entram aposentados. Onde só os sistemas têm unidade, as ofertas costumam ficar de fora,
porque raramente se ligam direto a um sistema: para elas, use **Do que depende**. Sem nada a mostrar, a visão não muda e a
árvore diz "Nada cruza entre *A* e *B*". Em C4 aparecem só os sistemas e pessoas; se não houver nenhum, a troca para C4 fica
desabilitada. Uma unidade aposentada não pode ser marcada.

## Visões grandes: o mapa resumido

Uma visão com centenas de caixas pode levar minutos para ser desenhada, ou nem terminar. No lugar dela, a GUI mostra um **mapa
resumido**: uma caixa por unidade (os agrupamentos da base), com o número de sistemas, e uma linha entre duas unidades com o número de
ligações entre elas. A barra acima do diagrama diz que é um resumo e dá os números da visão completa: `Mapa resumido: a visão completa tem 406 caixas e 865
ligações`. O mapa aparece em dois casos:

- **A visão não cabe.** O archlens calcula isso pelo tamanho, antes de desenhar: cabe a que deve sair em até 20 s. Os limites e as
  medidas estão em [calibracao-limites.md](desempenho/calibracao-limites.md).
- **A visão cabe, mas é pesada e passa de 2 s.** O mapa ocupa a tela enquanto a completa é desenhada, e o diagrama toma o lugar dele sozinho. Se o
  desenho passar de 30 s ou da memória, o mapa fica e a barra diz o motivo.

O que dá para fazer no mapa:

- **Abrir uma unidade:** clique na caixa dela. A visão abre recortada naquela unidade e entra no histórico.
- **Quando a visão tem um elemento em foco** (**Focar no selecionado**, a visão "O que muda"), a unidade abre junto com ele, porque ela mostra só o
  que se liga ao foco. A barra diz o que vem junto.
- **Abrir várias:** marque as unidades na barra e clique em **Abrir seleção**, para ver as unidades e as ligações entre elas.
- **Sem unidade:** o que não pertence a nenhuma fica numa caixa própria. Ela não se marca: clicar nela abre a lista dos sistemas
  sem unidade.
- **Desenhar tudo mesmo assim:** tenta a visão completa por até 5 minutos, com o tempo decorrido e o botão **Cancelar**. Se outro desenho desses
  estiver na frente, este espera a vez, e a espera não conta nos 5 minutos. O mapa continua utilizável; abrir
  outra visão, trocar de base ou ir para **Com mudanças** cancela o desenho. Se não der, a barra diz se faltou tempo ou memória, ou se houve erro.
- **Matriz de impacto:** a tabela continua no botão **Matriz** da barra do diagrama.

**Quando não há unidades para mapear** (nenhuma, ou uma só), aparece no lugar a **lista de sistemas** da visão, do mais ligado para o menos, com filtro por
nome. Clicar num sistema abre o contexto dele. Numa visão sem sistemas, a lista traz os elementos.

Em **Com mudanças** o mapa também aparece quando a visão não cabe, com as unidades e a lista. **Desenhar tudo mesmo assim** só existe em **Gravado**.

Ao **Aplicar**, os diagramas salvos seguem a mesma regra, e o resultado diz quais visões entraram como mapa resumido e quais ficaram fora da página. Para gravá-los
por inteiro, use `archlens build --full` (veja o [guia](GUIA.md#visões-grandes-demais)).

## Busca em texto (LLM)

A busca é **opt-in**: sem `llm` na configuração (nem `--llm` no `serve`), nada sai da máquina e a caixa de pergunta
mostra como ligar.

```bash
export ANTHROPIC_API_KEY=...        # ou ponha a chave num .env (abaixo)
bin/archlens serve architecture --llm anthropic [--model claude-haiku-5-5] [--env-file .env]
```

**A chave** vem do ambiente ou de um arquivo `.env`, nunca do `archlens-gui.json`, e nunca chega ao navegador nem
aparece em erro, log ou telemetria. O ambiente do processo vence o `.env`. O `.env` fica, por padrão, ao lado do
`archlens-gui.json` (ou na pasta atual em `serve <base>`); `--env-file` (ou `envFile` no JSON) aponta outro. Se o
arquivo não estiver no `.gitignore`, o `serve` avisa, porque os segredos dele poderiam ir para o repositório.

**Sem a chave:** com `--llm` na linha de comando, o `serve` não sobe e diz qual variável falta. Com o `llm` vindo do
`archlens-gui.json` (que o time pode versionar), a GUI sobe com a busca desligada: o terminal avisa e a caixa de
pergunta diz qual variável definir; diagramas e navegação seguem normais. Um `llm` malformado no arquivo continua
impedindo a subida.

**Logo da empresa.** O bloco `brand` do `archlens-gui.json` troca a marca do archlens no topo pelo logo da empresa
(com um traço e "archlens" discreto ao lado); a aba do navegador passa a ter o título `<name> · archlens`:

```json
{ "brand": { "name": "Acme", "logo": "marca/acme.svg", "logoDark": "marca/acme-claro.svg" } }
```

`logo` é obrigatório; `logoDark` (opcional) vale no tema escuro; `name` serve de texto alternativo e título. Os caminhos
são relativos à pasta do `archlens-gui.json` e precisam ficar dentro dela; só `.svg`, `.png` e `.webp`, até 1 MB. Com
`serve <base>` (sem arquivo de configuração) não há marca.

O bloco `llm` (e `telemetry`) do `archlens-gui.json`:

```json
{
  "bases": [{ "id": "loja", "path": "examples/loja-online/architecture" }],
  "llm": { "provider": "anthropic", "model": "claude-haiku-5-5", "effort": "low", "maxRounds": 4, "maxHistory": 4, "timeoutMs": 45000 },
  "telemetry": { "file": "telemetria.jsonl", "questions": false }
}
```

| Destino | `llm` |
|---|---|
| Anthropic | `{ "provider": "anthropic" }` (padrão `claude-haiku-5-5`; chave em `ANTHROPIC_API_KEY`) |
| OpenAI | `{ "provider": "openai", "model": "gpt-..." }` (chave em `OPENAI_API_KEY`) |
| OpenRouter | `{ "provider": "openai", "endpoint": "https://openrouter.ai/api/v1", "model": "...", "apiKeyEnv": "OPENROUTER_API_KEY" }` |
| Gateway compatível com OpenAI | `{ "provider": "openai", "endpoint": "https://gw.exemplo.com/v1", "model": "...", "apiKeyEnv": "GW_KEY" }` |
| Gateway compatível com Anthropic | `{ "provider": "anthropic", "endpoint": "https://gw.exemplo.com", "apiKeyEnv": "GW_KEY" }` |
| Azure OpenAI | `{ "provider": "openai", "endpoint": "https://x.openai.azure.com/openai/deployments/d", "model": "d", "auth": { "header": "api-key" }, "query": { "api-version": "2024-10-21" } }` |

Exemplo pronto com OpenRouter: `examples/loja-online/archlens-gui.json`. Copie `examples/loja-online/.env.example` para
`.env` na mesma pasta, preencha a chave e rode `bin/archlens serve --config examples/loja-online/archlens-gui.json --open`.

- `endpoint` (barras finais são ignoradas): no `openai`, a URL até a base da API, **com** o `/v1` quando o gateway o exige
  (a busca acrescenta `/chat/completions`); no `anthropic`, **sem** `/v1` (o SDK acrescenta `/v1/messages`). `auth` é
  `"x-api-key"`, `"bearer"`, `"none"` ou `{ "header": "nome" }`; `headers` põe cabeçalhos fixos e `query` parâmetros de
  URL.
- Segredos em cabeçalhos extras vão em `headersEnv` (`{ "x-tenant-key": "NOME_DA_VARIAVEL" }`), lidos do ambiente ou
  do `.env`, nunca escritos no JSON.
- `tools: false` para gateways que não fazem chamada de ferramentas: a busca passa ao modo sem ferramentas (o catálogo
  e as relações vão no prompt e o modelo responde um objeto JSON).
- **Tetos:** `maxRounds` (padrão 4 rodadas de modelo) e `timeoutMs` (padrão 45 s) por pergunta; ao bater o teto, a GUI
  mostra o melhor resultado obtido, com aviso.
- **Limite por pessoa:** com login, `dailyTokens` é o teto de tokens de cada pessoa por dia, somando perguntas e planejamento
  ([docs/login.md](login.md#limite-por-pessoa)).
- **Histórico da conversa:** `maxHistory` (padrão 4, de 0 a 50) diz quantas perguntas anteriores da conversa vão junto
  com a pergunta nova, para o modelo entender continuações ("e quem usa ele?"); `0` manda cada pergunta isolada.
- **O que sai da máquina:** o catálogo da base (elementos, tipos, visões) e a pergunta, somente para o provedor
  configurado. A telemetria (`GET /api/telemetry` e, se houver `telemetry.file`, uma linha JSON por pergunta) guarda só
  tempos e contagens; o texto da pergunta só entra com `telemetry.questions: true`. Com login, a rota é recusada: fica só o arquivo.
- **Proteção dos POSTs:** os POSTs da API exigem `Content-Type: application/json` e recusam `Origin` de outro site.
  Atrás de um proxy reverso, preserve o cabeçalho `Host` original.

**Avaliação.** `node apps/gui/eval/run.mjs [--provider anthropic|openai] [--model M] [--mode tools|json]
[--config archlens-gui.json] [--repeat 3] [--only id,id] [--dry]` roda as perguntas de `portable/archlens-ask/eval/perguntas.json` contra o
gabarito (mesma seleção de nós e arestas) e grava `apps/gui/eval/results/<data>-<modelo>-<modo>.{md,json}` com acerto,
P50/P90 e fração em uma rodada. `--config` reusa o bloco `llm` e o `.env` da GUI (endpoint, autenticação, cabeçalhos e chave), para medir o gateway que
será usado; sem `--config` a chave vem só do ambiente do processo, e `--provider`/`--model`/`--mode` sempre prevalecem.
`--dry` confere o encanamento sem chave. `--agent plan` faz as mesmas perguntas ao agente que também planeja, e `--compare` as faz aos dois, três
vezes cada, e diz se ele pode ocupar o lugar do de consulta: ele não acerta menos no total, não erra sempre algo que o outro
acerta sempre e não mexe no rascunho. Tempo ou tokens acima de 1,5 vez não reprovam; aparecem para decisão. Metas: P50 ≤ 15 s e P90 ≤ 60 s (alvo ~5 s);
o acerto vem antes da velocidade.

## Planejar pela GUI

O planejamento leva o fluxo da `archlens-plan` e da `archlens-apply` para a GUI, na mesma tela da consulta: você descreve a mudança na
**Conversa**, o agente monta o delta e o plano e pergunta as decisões por botões, o diagrama mostra como fica e, só quando você clica em
**Aplicar**, a base é gravada.

É **desligado por padrão**. Editar pela tela não usa modelo de linguagem; pedir mudanças pela **Conversa** exige um **com ferramentas** (veja "Busca em texto"; `tools: false` não serve).
Liga-se com `--plan` na linha de comando ou com `plan` no `archlens-gui.json`; desligado, as rotas de planejamento
respondem 404 e a GUI continua só de leitura.

```bash
bin/archlens serve architecture --llm anthropic --plan
```

```json
{
  "bases": [{ "id": "loja", "path": "examples/loja-online/architecture" }],
  "llm": { "provider": "anthropic" },
  "plan": {
    "maxRounds": 40, "timeoutMs": 600000, "maxTokens": 400000,
    "gitTokenEnv": "GITHUB_TOKEN", "gitTokenHosts": ["github.com"], "gitUser": "x-access-token",
    "cloneTimeoutMs": 120000, "cloneMaxMb": 200, "allowFileUrls": false,
    "gitHosts": ["github.com", "git.interno.empresa.com.br"]
  }
}
```

`"plan": true` liga com os padrões acima. Sem `llm`, sem a chave dele ou com um modelo sem ferramentas, a edição pela tela, a
prévia, **Mudanças** e **Aplicar** continuam; só a Conversa não aceita pedidos de mudança, e o motivo aparece nela e no terminal. A
exceção é `--plan` na linha de comando com um `llm` sem chave, que impede a subida: quem o pediu ali quer o modelo. Numa base gbrain no modo MCP o
planejamento é recusado com mensagem clara; use a skill `archlens-plan`.

- **Tetos de uso:** `maxRounds` (rodadas de modelo, 1 a 100), `timeoutMs` (10 s a 30 min) e `maxTokens`, todos por
  mensagem. O `maxTokens` conta a entrada que não veio do cache do provedor, a gravada nele e a saída. Ao bater um teto o agente para e a GUI mostra o rascunho como está, com aviso.
- **Anexar repositório:** o botão "Anexar repositório" do chat recebe uma URL git (`https://…` ou ssh) e, opcional, um
  ref. O servidor faz um clone raso e o agente lê **só dentro dele** (`scan_repo`, `read_file`, `grep`), recusando
  `.env*`, chaves, `.git/` e links que saem do clone. **Um repositório por rascunho:** aplique ou descarte o atual
  antes de anexar outro. `cloneTimeoutMs` e `cloneMaxMb` limitam o clone.
- **De onde o servidor clona:** antes de clonar, o servidor resolve o host e **recusa endereços de rede interna**
  (`localhost`, redes privadas, link-local como `169.254.169.254`), para não servir de ponte para a rede dele.
  `gitHosts` (opcional) é a lista de hosts permitidos: com ela, **só** esses hosts são clonados, e um host listado
  vale mesmo em rede interna (um Git local, por exemplo). Os hosts de `gitTokenHosts` também valem em rede interna, e
  com `gitHosts` definido têm de estar nela. Atrás de um proxy HTTPS (`HTTPS_PROXY`), um nome que o servidor não resolve é
  deixado para o proxy; para restringir os destinos nesse caso, use `gitHosts`.
- **Token do git (repositório privado):** `gitTokenEnv` é o **nome** da variável (ambiente ou `.env`, nunca o valor no
  JSON) e **`gitTokenHosts` é obrigatório junto com ele**: o token só é entregue aos hosts listados (`gitUser`
  é o usuário, padrão `x-access-token`), não importa que URL alguém anexe, e redirecionamentos do git são desligados.
  URL com credencial embutida (`https://usuário:token@…`) é recusada.
- **Credenciais da máquina do servidor:** URLs `https` de hosts fora de `gitTokenHosts` e URLs `ssh` são clonadas com
  as credenciais e a configuração git da máquina do servidor (credential helper, chaves e agente ssh, `~/.gitconfig`).
  Com [login](login.md#repositórios-anexados), o token e essas credenciais só servem aos repositórios que `plan.repositories`
  libera para a base; fora da lista, só repositório público por `https`. Com `--no-auth`, quem alcança a porta consegue ler os
  repositórios (e os hosts internos) que o servidor alcança.
- **`file://` e caminhos locais** são recusados, a não ser com `plan.allowFileUrls: true` (útil em testes e em
  máquina de confiança); sem isso só `https` e `ssh`.
- **Rascunho:** o delta, as respostas e o repositório ficam no navegador (localStorage, por base e, com login, por pessoa) e voltam depois de
  recarregar a página. `Salvar` grava o rascunho num arquivo e `Abrir` o restaura em outro navegador ou máquina; ao
  abrir, o servidor o valida e **replaneja** contra a base de agora. `Descartar` apaga o rascunho atual e a conversa
  (depois de confirmar), inclusive um rascunho salvo que o servidor não aceita mais.
- **O plano sai da base que está na tela.** Uma mudança feita por fora entra no plano depois da próxima conferência, feita no uso (2 segundos depois
  da última numa base local, 30 num gbrain). Isso não arrisca a gravação: Aplicar sempre lê a base de novo e, se o plano mudou, não grava e
  mostra o plano novo para você confirmar.
- **Aplicar grava só a base.** O servidor replaneja, confere que o plano é o que você confirmou e grava. O que você vê na
  GUI sai da base, então já aparece atualizado. Se o `ARCHITECTURE.md` ou os diagramas salvos existem e ficaram para
  trás, a GUI diz quais e de que revisão são, e **Atualizar arquivos salvos** os refaz (nunca cria um que não existe).
- **Arquivos sempre em dia:** com `"outputs"` no `archlens.json` da base ([guia](GUIA.md#manter-o-architecturemd-em-dia)),
  Aplicar também refaz os que a opção pede. Se um deles falhar, a **base continua gravada** e a GUI avisa.
- **Chromium no servidor:** só os diagramas salvos o usam, para as medidas e os screenshots (`npx playwright install
  chromium`, na máquina do servidor).
- **Depois de aplicar:** as marcas somem e a visão aberta é redesenhada com a base nova, assim como a página inicial, a árvore e as visões.
  **O que muda** vira uma visão comum do que a rodada tocou e continua no Histórico.
- **Quem pode:** com [login](login.md), só quem é `editor` da base vê **Mudanças**, edita e grava. Sem login e com `--host` diferente de
  `localhost`/`127.0.0.1` (`--no-auth`), o terminal avisa que qualquer um que alcance a porta pode aplicar.

**A mesma conversa responde perguntas.** Pergunte sobre a base ou sobre o rascunho ("o que depende da loja?", "como fica com essa mudança?"): a
resposta vem como visão, elemento ou texto, e **uma pergunta não muda o rascunho**. A visão abre no centro; se você já foi para outro lugar quando ela
chega, fica só o botão **Abrir visão** na mensagem. Quando a pergunta pede uma lista ou uma análise, ou o rascunho ainda não muda nada, a mensagem
traz também a tabela e **Copiar markdown**. A tabela não é guardada no navegador: ao recarregar, fica só o texto. Uma pergunta aqui usa os tetos do
`plan`, não os do `llm`; sem o planejamento, valem os do `llm`.

`Enter` envia e `Shift+Enter` quebra a linha. Uma mensagem nova cancela a resposta em andamento.

**O chat só trata da arquitetura desta base.** A barreira não é o prompt, é o que o servidor deixa o agente fazer: ele não tem
ferramenta de gravar, de rodar comando nem de acessar a rede; lê só a base, `references/` e o clone anexado; tudo o
que ele produz passa pelas validações do núcleo; conteúdo lido (README, textos da base) vai ao modelo marcado como dado, não
como ordem; chave e token nunca entram no prompt. Pedidos fora do escopo recebem uma frase fixa de recusa. A
avaliação desses limites roda sem chave no `gui:test` e, com um LLM real:

```bash
node apps/gui/eval/run.mjs --plan-limits [--config archlens-gui.json] [--provider P] [--model M] [--dry]
```

## Editar o nó pela tela

Com o planejamento ligado, com ou sem modelo de linguagem, clicar num nó do diagrama põe uma **barra** junto dele, em ArchiMate e em C4. A barra acompanha o zoom e o arrasto. Num
diagrama C4, o título da moldura do sistema também se escolhe.

| Botão | Tecla | O que faz |
|---|---|---|
| **Editar nome e descrição** | `F2` | Abre o cartão com os dois campos. Se já houver outro elemento com o nome, ou um parecido, o cartão diz qual e deixa seguir se for outro |
| **Ciclo de vida** | | Em discussão, Planejado, Ativo, Obsoleto ou Aposentado. Aposentar pede confirmação e mostra o que muda |
| **Novo** | | Cria um elemento dentro do escolhido ou, quando nada cabe dentro dele, na unidade que você indicar. **Criar e adicionar outro** mantém o cartão aberto |
| **Ligar** | `C` | Escolhe a quem o elemento se liga ([abaixo](#ligar-e-excluir-ligações)). Uma unidade não se liga |
| **Excluir** | `Delete` | Mostra antes o que sai junto, em vermelho no diagrama, e as visões salvas afetadas. Oferece **Aposentar no lugar** |

`Enter` confirma, `Esc` fecha o cartão, e as setas andam pela barra. As mesmas ações estão no botão direito do nó e em **Detalhes**; na árvore, `F2`, `C` e `Delete` valem para a linha ativa. O nó excluído continua na tela, marcado, com
**Desfazer a exclusão**. O que você cria pode não aparecer na visão aberta (falta uma ligação, por exemplo): a tela diz por quê e onde ele está, e oferece **Ligar**.

Para criar sem escolher um nó, use **Novo** na barra de cima, em qualquer tela, inclusive na página inicial e com a base vazia. Dentro de um sistema em C4, o cartão já vem para criar nele; **Dentro de** e
**Unidade** mudam o lugar.

Os tipos que o cartão **Novo** oferece vêm do servidor: em ArchiMate, por camada; em C4, os que cabem no nível. Cada tipo aparece com o seu símbolo, sobre a cor da camada. Nada disso chama o modelo de linguagem.

### Ligar e excluir ligações

**Ligar.** Comece pela barra, pela tecla `C`, por **Ligar a…** no botão direito ou no `⋯` da árvore, ou por **Detalhes**. Escolha então o destino: clique nele no diagrama ou
na árvore, ou procure pelo nome, que acha também quem não está na visão (com nomes iguais, escreva também onde ele está: "api loja"). `Esc` desiste. O cartão oferece só frases que valem para o par ("usa", "envia dados para",
"realiza"…), da mais comum à menos.

**Ou arraste.** Puxe um dos pontos nos lados do nó escolhido, ou o próprio botão **Ligar**, e solte sobre o destino, no diagrama ou na árvore. Com o mouse, uma linha da árvore também se puxa, até
outra linha ou até um nó. O destino acende antes de você soltar, e o cartão é o mesmo: nada entra no rascunho até você confirmar. Soltar no vazio ou apertar `Esc` desiste. Os pontos
não aparecem num nó pequeno demais na tela: aproxime o desenho ou use o botão. Arrastar o corpo do nó continua movendo o desenho.

No cartão:

- **Mais tipos** mostra todas as relações aceitas entre os dois, e **Inverter** troca o sentido; **Detalhes** guarda a descrição e a tecnologia, opcionais.
- **Vai gravar** diz, por extenso, a relação que entra no rascunho e o que ela muda na análise de impacto.
- Se os dois já têm ligação, o cartão diz qual. Refazer uma que você acabou de excluir a traz de volta como estava; com outro acesso, descrição ou tecnologia, entra a nova
  no lugar dela.
- Se a visão aberta não mostra a ligação criada, um aviso diz isso e leva a **O que muda**.

**Ver e excluir.** Clique numa linha para ler o que ela diz; em **Detalhes**, o `⋯` ao lado de cada relação abre o mesmo cartão. Quem pode editar vê também o que está gravado
por trás dela:

| A linha é | O cartão |
|---|---|
| Uma relação | **Excluir** direto |
| Várias relações somadas | A lista, desmarcada: escolha quais saem |
| Derivada, que resume um caminho | As relações do caminho, desmarcadas |
| Só do desenho | Nada a excluir |

Antes de excluir, o cartão avisa quem fica **sem nenhuma ligação**. Uma relação que uma visão salva usa como passo, pelo id, não sai pela tela: o cartão diz qual é a visão. O
que se cria e o que se exclui aparece em **Mudanças**, com **Desfazer a ligação** e **Desfazer a exclusão**. Se o chat quiser de volta o que você excluiu, ou propuser a mesma
ligação com outro texto, a tela pergunta.

**Detalhes** tem ainda `Editar` nas propriedades e na documentação. Toda mudança entra no rascunho, junto do que veio da conversa, e a tela passa
a **Com mudanças**, sem trocar de visão. Editar a partir de **Gravado** começa sempre do nó como o rascunho o deixa.

- **Propriedades:** `Editar` no cartão abre uma linha por propriedade, onde você altera valores, adiciona outras e
  remove. O tipo original (número, booleano, lista) é preservado; uma lista se edita como texto separado por vírgula.
  `Confirmar` põe a edição no rascunho, `Cancelar` descarta.
- **Documentação** (base `markdown` ou `gbrain`; em base `json` o cartão só avisa que a base não guarda documentação): `Editar` abre uma caixa de
  markdown redimensionável, com `Tela cheia`, que abre o **editor ampliado**: sumário dos títulos (clicar leva à seção e
  a destaca), **Lado a lado** (texto e prévia) como padrão, ou só Escrever ou só Prévia, barra de formatação que insere
  markdown (título, negrito, itálico, listas, citação, código, link, tabela), `Esc` fecha devolvendo o texto à caixa,
  `Ctrl+Enter` confirma, **Cancelar** pergunta antes de descartar e o foco fica preso na janela. Sem a edição, a mesma janela abre só para ler. Trocar o texto pela tela não abre a pergunta com a
  diferença do chat.
- **Origem, em Mudanças:** cada mudança leva o selo **chat** ou **tela**. O que você fez pela tela se desfaz **campo a campo** (nome, ciclo de vida, uma propriedade,
  a documentação), e volta ao que o chat deixou ou ao que está na base. O que sai junto de uma exclusão aparece dentro dela e volta com ela.
- **Perguntas abertas:** as do plano que têm resposta pronta (manter o da base, é o mesmo, confirmar…) se respondem em **Mudanças**, sem a conversa.
- **O que não se perde:** as edições da tela ficam numa camada própria do rascunho, que sobrevive a recarregar a
  página, a `Salvar`/`Abrir` e a um `set_delta` do agente que não cita o nó.
- **Conflito com o chat:** se o chat quiser mudar o que você editou, mexer dentro do que você excluiu ou excluir o que você mudou, abre um aviso que diz o que cada escolha deixa:
  **Manter o seu** ou **Usar o do chat**. Se o nome que você deu já foi tomado na base, o aviso pede outro nome ou desfaz a criação; o **Aplicar** fica bloqueado até a resposta.
- **Enquanto o chat roda**, as edições da tela ficam travadas.
- Mover um elemento de lugar e trocar o tipo ainda são só pela conversa ou pela CLI.

Durante uma rodada do chat ou uma gravação o `Editar` fica desabilitado (`Aguarde o chat terminar para editar`, `Aguarde a gravação terminar`), e
um rascunho salvo ilegível não é sobrescrito: o erro aparece. O nó que o rascunho remove diz isso e não oferece `Editar`. Trocar de aba não perde o texto em
edição; trocar de elemento, de base ou do que a tela mostra pergunta antes.

**Avisos da visão.** Uma visão grande demais para a tela, ou com nota de layout, mostra um selo **⚠ n** ao lado das
ferramentas do diagrama em vez de uma faixa sobre o diagrama. O painel do selo
explica cada aviso e oferece só as ações que se aplicam: agrupar, focar no selecionado, mostrar só uma camada e
apresentar com zoom. A CLI e o `embed` continuam imprimindo os mesmos textos de `alerts`.

### Criar pela árvore

Aponte uma linha da árvore, ou ande até ela com as setas, para ver o `+` (criar ali) e o `⋯` (editar, ciclo de vida e excluir, também de quem não está na visão aberta).

| Onde está o `+` | O que cria |
|---|---|
| Unidades de negócio | Uma unidade |
| Uma unidade | Pergunta a pasta, inclusive as que ela ainda não tem, e cria nela |
| Uma pasta, como **Sistemas** ou **Processos e funções** | Os tipos daquela pasta |
| Um sistema | Um contêiner ou um banco de dados dentro dele |
| Um contêiner | Um componente |

A linha de criação abre no lugar. `Enter` cria e já espera o próximo nome, sem esperar o servidor; `Esc` encerra. Colar uma lista cria um elemento por linha, até 50 de uma vez.
O nome que já existe, é o nome antigo de alguém ou se parece demais com outro vai para **Não criados**, embaixo da árvore, com o motivo; o igual e o parecido podem ser criados mesmo assim em **É outro, criar**; o nome antigo pede outro nome.

Pelo teclado: `Insert` ou `+` na linha ativa abre a criação, e `Shift+F10` abre o `⋯`. Com o filtro ligado, só o `⋯` aparece. **Outros lugares**, embaixo da árvore, cria em camadas que
ainda não têm nada, como Motivação e Estratégia. Numa base vazia, a árvore já mostra as unidades e as camadas principais, para começar por elas.
