# Empacotamento e operação do servidor

- **Data:** 2027-01-01
- **Brief:** [P08, parte A](../roadmap-produto/P08-empacotamento-e-operacao.md)
- **Linha:** v1 (`next`). Três entregas, cada uma com plano e PR próprios.

## Intenção

Um administrador põe o archlens no ar para o time de arquitetura em menos de uma hora, com HTTPS e o login da empresa, em Docker ou em
Kubernetes, e consegue saber se o servidor está saudável.

O login e as permissões existem desde o P06, mas pôr o servidor no ar ainda é trabalho manual: clonar o repositório, instalar o Node, compilar a
tela e montar o proxy. Sem isso, o time não testa o archlens com o login real antes da 1.0.0.

## Decisões do dono

1. **O servidor é o dono da base.** O time altera pela tela. As skills e a CLI esperam a API: consultam e gravam no servidor a partir do P17-2, e
   assistentes por MCP no P17-3 (leitura) e no P17-4 (escrita).
2. **Docker, Docker Compose e Kubernetes** (EKS, AKS e on-premises) já nesta parte, com um chart Helm.
3. **Provedores de login:** Cognito, Entra ID, Okta e Keycloak.

O resto deste documento são propostas a partir delas.

## Metas

1. Uma imagem que serve, sem mudança, ao Docker, ao Compose e ao Kubernetes.
2. Um comando sobe um exemplo completo: archlens, HTTPS e login.
3. Saúde, logs e métricas que as ferramentas comuns leem sem adaptação.
4. Copiar e restaurar uma base em uso sem pegar uma gravação pela metade.
5. Um guia que leva do zero ao servidor no ar, e um arquivo pronto por provedor de login.

## Fora do escopo

- **Várias cópias do servidor,** escala automática e atualização sem pausa: P08-B, que depende do PostgreSQL (P12).
- **Base em git com `pull` e `push` pelo servidor.** O git vira réplica no P16. O gbrain no modo git continua como é hoje fora do contêiner;
  dentro dele não é preparado nem testado, porque pede clone, identidade do git e chave de gravação próprios. O guia diz isso.
- **Baixar a base e abrir na tela um arquivo de mudança das skills.** O dono preferiu esperar a API.
- **Segredos e chave de LLM por organização,** coletor de medição com consulta: P08-B e P18.
- **Criar a infraestrutura** (cluster, DNS, certificado, conta no provedor de login) e recursos de uma nuvem só.
- **Instalar o Keycloak no Kubernetes.** O chart aponta para um emissor que já existe.

## Anti-metas

- **Um exemplo inseguro que alguém leva para produção.** Segredo de exemplo fica só na pasta do exemplo, marcado como público; o chart não tem
  segredo padrão e recusa subir sem ele.
- **Dado da base ou de pessoa em métrica.** Nos logs, só o que o registro de acesso já traz hoje.
- **Dizer que foi testado o que não foi.** O guia separa o que o CI confere do que veio da documentação do fornecedor.
- **Mudar o uso local.** `archlens serve architecture` continua igual, sem nada novo para configurar.

## Abordagens consideradas

**Como entregar para o Kubernetes**

| | A favor | Contra |
|---|---|---|
| **1. Chart Helm (escolhida pelo dono)** | Um pacote; EKS, AKS e on-premises são arquivos de valores | Mais uma peça para manter |
| 2. Manifestos com Kustomize | Só o `kubectl` | Cada empresa copia e adapta |
| 3. Só Docker e um guia | Menos trabalho | Cada administrador escreve o seu |

**Como as skills alteram a base do servidor até a API:** baixar e abrir arquivos pela tela, gravar direto na pasta do servidor, ou esperar. O dono
escolheu esperar.

## O que o código mostra hoje

- **Encerramento:** `SIGTERM` já espera a gravação em curso. Falta só dar tempo a ele no Compose e no Kubernetes.
- **Host:** com login, o servidor recusa (403) qualquer `Host` que não seja o público. A verificação de saúde do Kubernetes chega pelo IP e
  seria recusada.
- **Respostas longas:** as respostas do chat vão em linhas, sem nada no meio enquanto o modelo pensa. Muitos proxies fecham uma conexão parada por
  60 segundos. Os desenhos demorados já mandam um sinal a cada 15 segundos.
- **Tamanho dos pedidos:** o rascunho viaja no corpo, até cerca de 8,3 MB. O limite padrão do nginx é 1 MB.
- **Primeira subida:** com `--config`, o servidor encerra se nenhuma base abrir. Num volume vazio, ele nunca subiria.
- **Gravação:** os arquivos são trocados um a um, sem trava. Copiar a pasta no meio pode misturar versões.
- **Chromium:** desenhar na tela não o usa. Ele só confere os diagramas salvos em arquivo, que são opcionais.

## Entrega 1: servidor e imagem

### Porta interna

Uma segunda porta, separada da que as pessoas usam, responde saúde e métricas. Fica **desligada por padrão**; liga com
`"internal": { "port": 9464, "host": "127.0.0.1" }` no `archlens-gui.json` ou com `ARCHLENS_INTERNAL_PORT` e `ARCHLENS_INTERNAL_HOST`, que ganham do
arquivo. A imagem já vem com a 9464 em `0.0.0.0`. Não tem login nem confere o `Host`, não responde nada da base, e a porta pública não conhece
estas rotas.

| Rota | Responde |
|---|---|
| `GET /healthz` | 200 enquanto o processo atende. É a verificação de vida: falhar faz o Kubernetes reiniciar o servidor |
| `GET /readyz` | 200 quando a primeira carga acabou e ao menos uma base abriu; 503 antes disso e ao encerrar. O corpo traz, por base, `id` e `ok`, `loading` ou `error` (só o código) |
| `GET /metrics` | Formato de texto do Prometheus |

Problema no modelo de linguagem ou no emissor do login **não** tira o servidor do ar: consultar continua possível para quem já entrou. Os dois
aparecem nas métricas. Uma base com erro entre várias também não.

A porta interna abre antes de as bases carregarem e fecha por último. Porta ocupada é erro ao iniciar.

**Nenhuma base abriu:** com a porta interna ligada, o servidor **fica de pé**, com `/readyz` em 503, e tenta de novo como já faz com uma base com erro. Assim o
administrador entra no contêiner para trazer ou restaurar a base, em vez de encontrar o servidor reiniciando sem parar. Sem a porta interna, encerra como hoje.

### Métricas

| Métrica | Rótulos |
|---|---|
| `archlens_http_requests_total`, `archlens_http_request_duration_seconds` | `method`, `route` (o padrão da rota, nunca o endereço real), `status` |
| `archlens_errors_total` | `code` (`E_*`, ou `interno`) |
| `archlens_base_up` | `base` |
| `archlens_writes_total` | `base`, `result` |
| `archlens_llm_calls_total`, `archlens_llm_duration_seconds` | `provider`, `outcome` |
| `archlens_llm_tokens_total` | `provider`, `kind` (`input`, `output`, `cache_read`, `cache_write`) |
| `archlens_logins_total` | `result` |
| `archlens_backup_last_success_timestamp_seconds` | `base` |
| `archlens_build_info` e as métricas padrão do processo | `version` |

Nenhum rótulo traz pessoa, pergunta, elemento ou mensagem de erro. Usa a biblioteca `prom-client`. Resposta contínua conta a duração até o fim.

### Logs

`"log": { "format": "json" }` ou `ARCHLENS_LOG_FORMAT=json` troca o texto de hoje por uma linha JSON na saída do processo, com `at`, `level`, `msg` e,
quando houver, `event`, `request`, `base`, `code` e `stack`. O padrão segue `text`; a imagem usa `json`.

- **Por pedido de `/api` e `/auth`,** uma linha com método, rota padrão, status, duração, identificador do pedido e o `id` da pessoa, nunca nome ou
  email. Só no formato `json`. Arquivos da tela não geram linha.
- **Identificador do pedido:** criado pelo servidor e devolvido em `X-Request-Id`. Um cabeçalho recebido é ignorado. Um erro interno mostra esse
  identificador na tela, para a pessoa informar ao administrador.
- **Registro de acesso (`audit`):** mesmos campos de hoje, com uma correção: alguns emissores, como o Entra, mandam um email no lugar do nome, e um nome
  com `@` deixa de ser escrito, ficando só o `id`. Sem `audit.file`, sai na mesma saída, também em JSON.
- Tudo que o servidor escreve hoje com `console` passa por um lugar só.

### Respostas longas

Toda resposta em linhas passa a mandar uma linha vazia a cada 15 segundos parados, que o leitor da tela ignora. O guia e os exemplos configuram os
proxies para não guardar a resposta, aceitar corpo de 10 MB e esperar ao menos 120 segundos.

O tempo limite do próprio archlens para o modelo não muda: 45 segundos por chamada, ajustável em `llm.timeoutMs`. O guia diz quando aumentá-lo.

### Base nova num volume vazio

Uma base do `archlens-gui.json` pode trazer `"create": "json"` ou `"create": "markdown"`. Se a pasta dela não existe ou está vazia, o servidor a cria
ao iniciar, com o `name` da configuração. Uma pasta com qualquer conteúdo nunca é tocada, e o erro de hoje continua. Sem `create`, nada muda.

### Copiar e restaurar

- `archlens backup <base> --out <pasta>` grava uma cópia em `<pasta>/<nome>-<data e hora UTC>/`, com um arquivo que diz a versão da base e a do
  archlens. `--config archlens-gui.json` copia todas, com o `id` no lugar do nome. `--keep N` apaga as cópias mais antigas daquela base, só depois de a
  nova ficar pronta, e só pastas que têm esse arquivo.
- **Sem versão misturada:** compara tempos e tamanhos dos arquivos antes e depois de copiar e, se mudaram, começa de novo, até cinco vezes. Depois,
  abre a cópia e confere a versão. Só então ela recebe o nome final; uma cópia interrompida nunca parece completa.
- `archlens restore <cópia> <pasta da base>` confere a cópia e recusa uma pasta que já tem conteúdo. Com `--replace`, a atual fica ao lado, com a
  data no nome, e a pasta restaurada entra por uma troca de nome, no mesmo volume. Pode rodar com o servidor no ar, que vê a base em segundos. Uma
  gravação que estivesse no meio falha e pede para repetir; no fim, o comando confere a versão de novo e avisa se algo mudou. O guia recomenda restaurar sem
  ninguém editando.
- **No servidor:** `"backup": { "dir": "/backups", "everyHours": 24, "keep": 14 }` faz o mesmo sozinho. A primeira cópia sai logo após a carga se a última
  tiver mais que o intervalo. Falha vai ao log e não derruba o servidor; a métrica deixa de avançar.
- **gbrain:** nos modos git e MCP a base mora fora. Os comandos explicam isso e recusam; o agendamento avisa ao subir e a pula.

Agendar dentro do servidor evita um segundo contêiner lendo o mesmo volume, o que discos comuns do Kubernetes só permitem na mesma máquina.

### Imagem

- **Conteúdo:** Node 22 sobre Debian enxuto, git, cliente ssh, o archlens com a tela compilada e só as dependências de produção. **Sem Chromium:** numa
  base com `outputs: ["diagrams"]`, os arquivos saem sem a conferência visual, e o aviso deixa de mandar instalar um navegador.
- **Segurança:** usuário sem privilégio (UID e GID 10001), sistema de arquivos só para leitura. Escreve apenas em `/data` (bases, uso), `/backups` e `/tmp`
  (clones).
- **Uso:** lê `/config/archlens-gui.json`, atende na 5180 e a interna na 9464. O mesmo ponto de entrada aceita qualquer comando da CLI. `/config/.env`
  também vale, para segredo em arquivo montado.
- **Arquiteturas:** amd64 e arm64.
- **Verificação de saúde** embutida, pela porta interna.
- **Publicação:** `ghcr.io/expersoft/archlens`, **pública**, como o repositório, com a versão exata. `latest` só para versão estável. Sai do mesmo fluxo que cria a tag, e uma falha nela pode
  ser repetida sem refazer o release.
- **Licenças:** a imagem leva as dos componentes incluídos.

Certificado de uma autoridade da empresa: `NODE_EXTRA_CA_CERTS` com o arquivo montado, para o emissor e o modelo; para o git, `GIT_SSL_CAINFO`. Quem constrói
confere que os dois chegam ao clone, que hoje roda com ambiente reduzido.

## Entrega 2: Compose e guia

### Exemplo

`deploy/compose/` traz archlens, Caddy (HTTPS) e Keycloak, com a base de exemplo e as pessoas do exemplo de hoje. `docker compose up` e abrir
`https://archlens.localhost`. O certificado é de uma autoridade local do Caddy: o navegador avisa na primeira vez, e o archlens confia nela por
`NODE_EXTRA_CA_CERTS`.

Quem administra não precisa do repositório: cada release traz `archlens-compose.tar.gz`, com os arquivos, a base de exemplo e a versão da imagem já escrita. O CI
usa os mesmos arquivos, trocando a imagem pela recém-construída com `ARCHLENS_IMAGE`.

O ponto delicado é o endereço do emissor, que precisa ser o **mesmo** para o navegador e para o contêiner. Os dois usam `https://login.localhost`, que na rede
do Compose aponta para o Caddy. Quem constrói prova isso antes do resto; se o contêiner não resolver nomes `.localhost`, usa outro nome e uma linha no
`hosts`.

Um segundo arquivo, `compose.producao.yaml`, não tem Keycloak nem base de exemplo: domínio real, certificado automático do Caddy ou arquivo próprio, segredos
num `.env` fora do repositório, volumes nomeados e cópia agendada. Os dois dão 120 segundos para encerrar.

O `docs/login/keycloak/` de hoje continua, para experimentar sem a imagem.

### Guia do administrador

`docs/servidor.md`, com o que hoje está espalhado entre `docs/GUI.md` e `docs/login.md`, que passam a apontar para ele:

1. Escolher entre Docker, Compose e Kubernetes, e o que pedir de máquina (medido no contêiner com a base média, não estimado).
2. Instalar em cada um, do zero à primeira pessoa dentro.
3. Trazer uma base que já existe ou criar uma nova.
4. Segredos: onde ficam, como trocar cada um e o que a troca derruba.
5. Modelo de linguagem e repositórios anexados.
6. Saúde, métricas com alertas sugeridos, e logs.
7. Copiar, restaurar e **ensaiar** a restauração.
8. Atualizar e voltar à versão anterior.
9. Rede: o que o servidor precisa alcançar e quem precisa alcançá-lo. A porta interna nunca é publicada.
10. Quando algo dá errado, por sintoma.

## Entrega 3: Kubernetes e login

### Chart

`deploy/helm/archlens/`, publicado em `oci://ghcr.io/expersoft/charts/archlens` com a versão do archlens.

- **Uma cópia, de propósito:** `replicas: 1` fixo e troca do tipo `Recreate`, com pausa curta ao atualizar. O chart não oferece o número como opção.
- **Volumes:** um para `/data` e um para `/backups`, `ReadWriteOnce`, com a classe de armazenamento configurável ou um volume que já existe. Ficam quando o chart é
  desinstalado. O guia recomenda disco em bloco.
- **Configuração:** o `archlens-gui.json` sai dos valores; mudá-lo reinicia o servidor.
- **Segredos:** o chart **só cita** um `Secret` que já existe, pelo nome, e serve a cofres externos que criam `Secret`. Nunca recebe segredo nos valores.
- **Entrada:** `Ingress` **ou** `HTTPRoute` (Gateway API), ou nenhum. Os dois são necessários: o Ingress NGINX da comunidade
  [foi aposentado em março de 2026](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/), e o NGINX gerenciado do AKS
  [teve correções só até novembro de 2026](https://learn.microsoft.com/en-us/azure/aks/app-routing), com a Gateway API no lugar.
- **Saúde:** vida, prontidão e início pela porta interna, que só aparece num `Service` próprio, para a coleta de métricas. `ServiceMonitor` opcional.
- **Segurança:** usuário sem privilégio, raiz só para leitura, sem acesso à API do Kubernetes. Atende ao perfil `restricted`.
- **Encerramento:** 120 segundos.
- **Valores conferidos** por esquema, com erro que diz o campo.

| Exemplo | Entrada | Disco |
|---|---|---|
| `values-eks.yaml` | Balanceador da AWS (ALB) com certificado do ACM, espera de 120 s e verificação pela porta interna | EBS `gp3` |
| `values-aks.yaml` | Gateway API do AKS | Disco gerenciado |
| `values-onprem.yaml` | `Ingress` com a classe do cluster, `cert-manager` e autoridade da empresa | A classe do cluster |

Quem constrói confere na documentação atual os nomes exatos das anotações e das classes, e anota no arquivo a data da leitura.

### Login por provedor

`deploy/login/` traz, para Cognito, Entra ID, Okta e Keycloak, o bloco `auth` e `access` pronto, com os campos a trocar marcados, e o mesmo bloco nos valores do
chart. O passo a passo continua em `docs/login.md`. Um comando ajuda a acertar antes de abrir para o time:

`archlens login-check --config archlens-gui.json` confere, **sem entrar**: o emissor responde e publica o endereço igual ao configurado, as variáveis dos segredos existem,
`publicUrl` é válido e toda base tem alguém no `access`. Mostra o endereço de retorno a registrar no provedor. Nunca mostra um segredo.

Erros de login já vão ao log sem token. Quando a pessoa entra e não tem acesso a nada, o log passa a dizer
**quantos** grupos vieram e se a lista faltou ou veio incompleta, sem dizer quais: é o erro mais comum em Entra, Okta e Cognito.

## Riscos aceitos

1. **Atualizar tem pausa.** Uma cópia só; a nova sobe depois de a antiga encerrar.
2. **Um servidor morto à força** (falta de energia, `SIGKILL`) pode deixar uma gravação pela metade, como hoje. A saída é restaurar a cópia. O banco do P12 resolve.
3. **O rascunho mora no navegador** e sobrevive ao reinício. Uma conversa em curso se perde e precisa ser pedida de novo.
4. **Métricas e saúde não têm login.** Quem alcança a porta interna vê os `id` das bases e números de uso. Por isso ela não é publicada.
5. **EKS, AKS, Cognito, Entra ID e Okta exigem contas reais** que o CI não tem.

## Testes

| O quê | Onde |
|---|---|
| Porta interna, métricas (nomes e rótulos, e que nenhum traz pessoa nem conteúdo), logs, sinais nas respostas longas, `create` | Suíte do servidor |
| Cópia com a base sendo gravada ao mesmo tempo, interrompida, `--keep`, restauração e recusa | Suíte da raiz |
| Construir a imagem, subir com raiz só para leitura e sem privilégio, saúde, uma visão, aplicar um plano, `SIGTERM` durante um `apply` | CI, em todo PR que toca a imagem, o servidor ou o núcleo |
| Compose de exemplo com login de ponta a ponta pelo HTTPS | CI |
| `helm lint`, esquema, manifestos dos três exemplos conferidos contra os do Kubernetes | CI |
| Chart num Kubernetes local (kind): instalar, abrir uma visão, atualizar a versão e a base continuar lá | CI |
| arm64 | Construção na publicação; teste só de início |

## Critérios de aceite

1. Com Docker instalado, `docker compose up` no exemplo leva a uma visão da base de exemplo, com HTTPS e login, sem editar arquivo.
2. A imagem roda com raiz só para leitura e sem privilégio, e aplica uma mudança pela tela.
3. Encerrar durante um `apply` deixa a base como antes ou com a mudança inteira.
4. Com a única base corrompida, o servidor em Kubernetes fica de pé e não pronto, e volta sozinho depois do `restore`.
5. O chart instala num cluster novo, cria uma base vazia, e a base continua lá depois de atualizar.
6. Uma cópia feita durante gravações seguidas abre sem erro, e restaurada é igual à base daquela versão.
7. Com `llm.timeoutMs` em três minutos, uma conversa em que o modelo fica dois minutos sem responder termina pela entrada do exemplo, sem cair.
8. Nenhuma métrica ou linha de log traz token, cookie, pergunta, email ou conteúdo da base.
9. `archlens serve architecture --open` funciona como hoje.
10. **Conferido pelo dono,** porque depende de contas reais: login num dos provedores da empresa e instalação em EKS ou AKS. Até lá, o guia diz "escrito pela
   documentação, não testado".

## O que fica para quem constrói

Divisão dos módulos, versões exatas das imagens e ferramentas, cotas padrão de CPU e memória do chart (medidas), formato do arquivo que acompanha a cópia e texto
das mensagens.

## Impacto

- **Formato da base:** nenhum. `create`, `internal`, `log` e `backup` são do `archlens-gui.json`.
- **CLI:** comandos novos `backup`, `restore` e `login-check`; ajuda e `docs/cli.md`.
- **archlens-ask:** sem impacto.
- **GUI:** servidor e leitor de respostas; a tela ganha só o identificador no erro interno.
- **Modelo de ameaças:** a porta interna e a imagem entram em `docs/modelo-de-ameacas.md`.
- **Roadmap:** o chart Helm e a imagem para Kubernetes passam da parte B para a A; a B fica com várias cópias, segredos por organização e coletor.
