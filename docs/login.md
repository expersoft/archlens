# Login e permissões da GUI

Num servidor usado por um time, cada pessoa entra com o login da empresa e, em cada base, vê e faz só o que o papel dela
permite. O archlens fala **OIDC** (OpenID Connect), que Entra ID, Okta, Amazon Cognito e Keycloak oferecem. Sem o bloco `auth` na
configuração nada disso existe: o uso local, em `localhost`, continua como sempre foi.

- [Ligar](#ligar) · [Papéis](#papéis) · [Provedores](#provedores): [Keycloak](#keycloak-exemplo-pronto),
  [Entra ID](#microsoft-entra-id), [Okta](#okta), [Cognito](#amazon-cognito), [só SAML](#a-empresa-só-tem-saml)
- [Repositórios anexados](#repositórios-anexados) · [Limite por pessoa](#limite-por-pessoa) · [No servidor](#no-servidor) · [Sair](#sair-e-computador-compartilhado) ·
  [Quando algo dá errado](#quando-algo-dá-errado)

## Ligar

1. No provedor, registre um aplicativo **web confidencial** (com segredo), com código de autorização, e o endereço de retorno
   `https://archlens.empresa.com.br/auth/callback`.
2. Guarde os dois segredos no ambiente do servidor, ou num `.env` ao lado do arquivo de configuração:

   ```bash
   ARCHLENS_CLIENT_SECRET=…   # o segredo do aplicativo, do provedor
   ARCHLENS_SESSION_KEY=…     # openssl rand -base64 32
   ```

3. No `archlens-gui.json`:

   ```json
   {
     "bases": [
       { "id": "varejo", "path": "bases/varejo/architecture" },
       { "id": "corporativo", "path": "bases/corporativo/architecture" }
     ],
     "auth": {
       "issuer": "https://login.empresa.com.br/realms/empresa",
       "clientId": "archlens",
       "clientSecretEnv": "ARCHLENS_CLIENT_SECRET",
       "sessionKeyEnv": "ARCHLENS_SESSION_KEY",
       "publicUrl": "https://archlens.empresa.com.br"
     },
     "access": {
       "*": { "arquitetura-corporativa": "editor" },
       "varejo": { "arquitetura-varejo": "editor", "tecnologia": "analista", "*": "leitor" }
     }
   }
   ```

   O bloco pronto do seu provedor está em [`deploy/login/`](../deploy/login/): troque o que está entre `<` e `>`.

4. Confira antes de abrir para o time:

   ```bash
   archlens login-check --config archlens-gui.json
   ```

   Ele não entra no provedor nem mostra segredos. Diz se o emissor responde e é o configurado, se as variáveis existem, se toda base tem
   alguém e quais endereços registrar. O que só um login mostra: o segredo certo, o retorno registrado e os grupos no token.

5. Suba com `archlens serve --config archlens-gui.json --host 0.0.0.0`. O terminal mostra o endereço público, o emissor e avisa se
   alguma base ficou sem ninguém com acesso.

| Campo de `auth` | Padrão | O que é |
|---|---|---|
| `issuer` | obrigatório | Endereço do emissor, `https` (`http` só em `localhost`). Tem de ser idêntico ao que o provedor publica |
| `clientId` | obrigatório | O aplicativo registrado no provedor |
| `clientSecretEnv` | obrigatório | **Nome** da variável com o segredo do aplicativo, nunca o valor |
| `sessionKeyEnv` | obrigatório | **Nome** da variável com a chave que cifra a sessão, de 32 bytes ou mais |
| `publicUrl` | obrigatório | O endereço que as pessoas abrem, sem caminho. `https`, ou `http` só em `localhost` |
| `scopes` | `openid profile email` | Escopos pedidos no login |
| `groupsClaim` | `groups` | Campo do token de identidade com os grupos ou papéis |
| `sessionHours` | `8` | Validade da sessão desde o login, de 1 a 24 |
| `logoutUrl` | o que o emissor publicar | Endereço completo de saída, para provedor com parâmetros próprios (Cognito) |

`auth` e `access` andam juntos: um sem o outro é erro ao iniciar, assim como um papel desconhecido ou uma base que não existe.

## Papéis

| Papel | Pode |
|---|---|
| `leitor` | Ver visões, elementos e documentação, buscar pelo nome e exportar. À direita, só a aba **Detalhes** |
| `analista` | O mesmo, e fazer perguntas ao modelo de linguagem, na aba **Conversa** |
| `editor` | O mesmo, e planejar, editar, gravar e atualizar os arquivos salvos, com a aba **Mudanças** |

`access` diz, por base, o papel de cada grupo do provedor.

- `"*"` no lugar da **base** vale para todas. Quem tem mais de um papel numa base fica com o maior.
- `"*"` no lugar do **grupo** vale para qualquer pessoa que entrou. **Cuidado:** num provedor que aceita cadastro aberto, isso é
  qualquer pessoa da internet.
- A permissão vale para a base inteira. Para separar o que cada área pode ver, separe em bases.
- Quem não tem papel numa base não a vê: para essa pessoa, é como se a base não existisse.

**Quando uma mudança vale.** Tirar alguém de um grupo no provedor vale no próximo login da pessoa, até `sessionHours` depois. Mudar o
`access` vale ao reiniciar o servidor; se a mudança cita um grupo novo, cada pessoa dele precisa entrar de novo. **Para derrubar
todas as sessões na hora,** troque a chave de sessão e reinicie.

## Provedores

Os passos abaixo citam as páginas oficiais, lidas em 2027-01-01. As telas dos provedores mudam: na dúvida, vale a página deles.

| Provedor | Bloco pronto | Situação |
|---|---|---|
| Keycloak | [`keycloak.json`](../deploy/login/keycloak.json) | Testado a cada mudança do archlens |
| Microsoft Entra ID | [`entra.json`](../deploy/login/entra.json) | Escrito pela documentação, não testado |
| Okta | [`okta.json`](../deploy/login/okta.json) | Escrito pela documentação, não testado |
| Amazon Cognito | [`cognito.json`](../deploy/login/cognito.json) | Escrito pela documentação, não testado |

### Keycloak: exemplo pronto

[`docs/login/keycloak/`](login/keycloak/) traz um Keycloak em contêiner, já com grupos e pessoas de exemplo. **Os segredos e as senhas
desses arquivos são públicos: servem só para experimentar.**

```bash
docker compose -f docs/login/keycloak/compose.yaml up -d
export ARCHLENS_CLIENT_SECRET=segredo-de-exemplo
export ARCHLENS_SESSION_KEY="$(openssl rand -base64 32)"
bin/archlens serve --config docs/login/keycloak/archlens-gui.json
```

Abra <http://localhost:5180> e entre com uma destas contas:

| Usuário | Senha | Grupo | O que pode |
|---|---|---|---|
| `edi` | `edi-exemplo` | `arquitetura` | Editar as duas bases |
| `ana` | `ana-exemplo` | `analistas` | Ver e perguntar, só na Loja Online |
| `leo` | `leo-exemplo` | `leitura` | Ver, só na Loja Online |
| `sem` | `sem-exemplo` | nenhum | Entra, mas não vê base nenhuma |

Para perguntar e planejar de fato, ligue também um modelo de linguagem ([GUI.md](GUI.md)).

No seu Keycloak, o aplicativo precisa de um mapeador **Group Membership** no token de identidade, com o nome `groups` e o
caminho completo desligado (`full.path: false`); senão os grupos chegam como `/arquitetura`.

### Microsoft Entra ID

Bloco: [`entra.json`](../deploy/login/entra.json). Use **papéis de aplicativo** em vez de grupos. Com grupos, o token traz identificadores no lugar dos nomes, e
[acima de 200 grupos](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference) a lista não vem.

1. Em **App registrations**, registre o aplicativo com o retorno `https://…/auth/callback` (plataforma Web) e crie um segredo.
2. Em **App roles**, [crie os papéis](https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps). O campo
   **Value**, sem espaços, é o que vai no `access`.
3. Em **Enterprise apps → o aplicativo → Users and groups**, dê os papéis a pessoas ou grupos.

No `issuer`, use o [identificador do diretório](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc) (o GUID),
não o domínio nem `common`: ele tem de ser igual ao emissor que vem no token.

### Okta

Bloco: [`okta.json`](../deploy/login/okta.json), para o servidor de autorização da organização. Crie um aplicativo OIDC do tipo Web, com o retorno `https://…/auth/callback`, e inclua os grupos no token de identidade
([guia do Okta](https://developer.okta.com/docs/guides/customize-tokens-groups-claim/main/)):

- **Servidor de autorização da organização** (`issuer` `https://empresa.okta.com`): na aba **Sign On** do aplicativo, acrescente a
  declaração `groups` com um filtro. O bloco já pede o escopo `groups`.
- **Servidor de autorização próprio** (`https://empresa.okta.com/oauth2/default`, por exemplo): em **Security → API → Claims**,
  acrescente `groups` ao **ID Token**, sempre, do tipo Groups. Troque o `issuer` e tire `groups` de `scopes`, a menos que o servidor tenha esse escopo.

Filtre só os grupos que o `access` cita, em vez de `.*`.

### Amazon Cognito

Bloco: [`cognito.json`](../deploy/login/cognito.json).

- O token de identidade traz os [grupos do user pool](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-user-groups.html)
  em `cognito:groups`.
- A [saída do Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/logout-endpoint.html) tem parâmetros próprios, por
  isso o `logoutUrl`. O `logout_uri` tem de estar entre as URLs de saída permitidas do aplicativo. Ela não encerra a sessão do
  provedor que o Cognito federa.
- **Grupos que vêm de outro provedor** (SAML ou OIDC) não viram grupos do Cognito sozinhos: quem entra por ele cai no grupo
  `<id do pool>_<nome do provedor>`. Para levar os grupos da empresa, use um
  [gatilho Lambda de pré-geração de token](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-pre-token-generation.html),
  que devolve `groupsToOverride`.

### A empresa só tem SAML

O archlens não fala SAML. Ponha no meio um agregador que receba SAML e emita OIDC: o Keycloak, ou o
[Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-saml-idp.html). O archlens só conhece o agregador.
Entra ID e Okta falam os dois: registre o archlens neles como aplicativo OIDC, mesmo que os outros sistemas usem SAML.

## Repositórios anexados

Com login, anexar um repositório na conversa não dá acesso a tudo o que o servidor consegue clonar. As credenciais do servidor (o
token do git, as chaves ssh) só servem aos repositórios que você libera para aquela base:

```json
"plan": {
  "repositories": {
    "*": ["https://github.com/empresa/padroes"],
    "varejo": ["https://github.com/empresa/varejo-api", "https://github.com/empresa/loja-*", "git@git.interno:varejo/app"]
  }
}
```

- `"*"` no lugar da base vale para todas. `*` no fim do endereço vale para o que começa assim, e precisa vir depois da barra do host.
- O endereço liberado e o anexado têm de usar o mesmo protocolo: liberar `https://…` não libera `ssh`. Em `git@host:pasta/app`, uma
  barra depois dos dois pontos (`git@host:/pasta/app`) é outro endereço.
- **Fora da lista,** o servidor só lê repositório público, por `https`, sem credencial nenhuma.
- `gitHosts`, `gitTokenHosts` e a recusa de rede interna continuam valendo ([GUI.md](GUI.md#planejar-pela-gui)).

## No servidor

O que o proxy e a rede precisam ter está no [guia do administrador](servidor.md#9-rede). Só do login:

- **Sem login, só em `localhost`.** Escutar em outro endereço sem `auth` é erro ao iniciar. Se um proxy já faz o login na frente, diga
  isso com `--no-auth` ou `"auth": false`; aí todos que passam pelo proxy podem tudo.
- **Telemetria.** `GET /api/telemetry` é recusado com o login ligado. Quem administra lê o `telemetry.file`.
- **Várias cópias do servidor** aceitam a sessão umas das outras se usarem a mesma chave.

## Quem gravou

Cada plano aplicado pela GUI guarda, na rodada do histórico, o **nome** de quem o aplicou. Ele aparece em "Fontes e rodadas" do elemento, no
Histórico do `ARCHITECTURE.md`, no `archlens query` e na página de histórico do gbrain. O nome vem do provedor, nunca do que o navegador
envia.

- **O email não entra na base,** que pode ser repassada. Se o provedor manda o email como nome, fica só o que vem antes do `@`; se o manda junto do
  nome, ele sai.
- **Gbrain em modo git:** a pessoa também vira a autora do commit, com nome e email. Quem grava o commit continua sendo o servidor. Sem
  email no token, o autor do commit é o servidor.
- **Notas e arquivos salvos** não criam rodada: quem os gravou fica só no registro do servidor e, no caso das notas, no commit do gbrain.
- **Pela CLI,** `archlens apply <base> plano.json --author "Ana Souza"` faz o mesmo. É opcional, e leva só o nome.

O histórico informa, não prova: quem altera os arquivos da base direto, ou usa a CLI, pode pôr qualquer nome.

### Registro do servidor

Com login, o servidor escreve uma linha JSON a cada entrada, saída, recusa e gravação. Sem configurar nada, elas vão para a saída do
processo. Para um arquivo, relativo à pasta do `archlens-gui.json`:

```json
{ "audit": { "file": "logs/acesso.jsonl" } }
```

```json
{"at":"2026-12-29T13:02:11.000Z","event":"login","id":"8f2c…","name":"Ana Souza","result":"ok"}
{"at":"2026-12-29T13:05:40.000Z","event":"write","id":"8f2c…","name":"Ana Souza","base":"varejo","action":"apply","result":"ok","round":"2026-12-29-01"}
```

| `event` | Quando | `result` |
|---|---|---|
| `login`, `logout` | A pessoa entrou ou saiu | `ok` |
| `login-refused` | O login não terminou; não se sabe de quem | `recusado`, `expirado`, `indisponivel` ou `invalido` |
| `denied` | A pessoa pediu algo que o papel dela não permite, ou uma base a que não tem acesso; `action` é a permissão pedida | `E_GUI_FORBIDDEN` ou `E_GUI_BASE` |
| `write` | Aplicou um plano (`apply`), gravou notas (`notes`) ou atualizou os arquivos salvos (`outputs`) | `ok`, `sem-mudanca`, `erro`, `incerto` (parou no meio e pode ter entrado: confira a base) ou o código da recusa |

- **O que nunca entra:** token, cookie, email, pergunta nem conteúdo da base. Se o provedor manda o email no lugar do nome, a linha sai só com o `id`.
- Recusas iguais no mesmo minuto viram uma linha só. Entradas e gravações nunca são omitidas.
- Com [`log.format: "json"`](GUI.md#operar-num-servidor) e sem `audit.file`, estas linhas saem junto das outras na saída do processo; as daqui são as que trazem `login`, `logout`, `login-refused`, `denied` ou `write` em `event`.
- Se não der para escrever, o terminal avisa e o trabalho das pessoas continua.
- Quem opera o servidor cuida de girar, guardar e proteger o arquivo. Ele nasce legível só para o usuário do processo.

## Limite por pessoa

`llm.dailyTokens` diz quantos tokens cada pessoa pode gastar por dia, somando perguntas e planejamento, em todas as bases:

```json
{
  "llm": { "provider": "anthropic", "dailyTokens": 1000000 },
  "usage": { "file": "logs/uso.jsonl" }
}
```

- **O que conta:** a entrada que não veio do cache do provedor, a que foi gravada nele e a saída. O que foi **lido** do cache custa
  pouco e fica de fora. A conta é a mesma na Anthropic e nas APIs compatíveis com a da OpenAI. É a mesma do `plan.maxTokens`.
- **Perto do limite**, a partir de 80%, a conversa mostra quanto já foi usado e a hora em que ele volta: meia-noite UTC, no
  horário de quem lê.
- **Ao atingir**, a conversa é recusada. O resto continua: navegar, buscar, editar na tela e aplicar um
  plano que já está pronto. Responder a uma decisão do plano chama o modelo e por isso espera. Um planejamento em curso para e devolve
  o rascunho como está.
- **`usage.file`** (relativo à pasta do `archlens-gui.json`) guarda uma linha por chamada ao modelo. O servidor a relê ao subir e
  retoma a conta do dia. Sem ele, a conta recomeça do zero a cada reinício, e o terminal avisa.

```json
{"at":"2026-12-29T13:02:11.000Z","org":"default","user":"8f2c…","base":"varejo","kind":"ask","input":812,"output":164,"cacheRead":5120,"cacheWrite":0}
```

`user` é o identificador da pessoa no provedor, o mesmo `id` do [registro](#registro-do-servidor); `kind` é `ask` ou `plan` (para quem planeja,
uma chamada conta como `ask` até a mensagem mexer no rascunho). Nome, email, pergunta,
resposta e conteúdo da base nunca entram. `"estimated": true` marca o que o provedor não informou.

**Como escolher o teto:** configure só o `usage.file`, sem `dailyTokens`, por alguns dias. O servidor mede sem limitar. Some por pessoa e
por dia e escolha um valor acima do uso normal.

**O que ele não garante:**

- O limite é conferido antes de cada chamada, e não durante. Cada pedido em curso pode passá-lo por uma chamada.
- Quando o provedor não informa o gasto, ou a pessoa cancela no meio, o archlens estima pelo tamanho do texto: um token a cada três
  caracteres. A estimativa costuma dar um pouco mais do que o real, e não desconta o cache.
- Uma chamada que falha não conta: erro do provedor, conexão que cai ou resposta ilegível. Nem a primeira tentativa, quando a biblioteca da
  Anthropic repete a chamada sozinha.
- A conta é de um processo. Dois servidores não a dividem: dê a cada um o seu `usage.file`.
- O arquivo não é girado nem apagado pelo archlens, e quem o edita muda a conta. Ao girá-lo, faça isso logo depois da meia-noite UTC.

## Sair e computador compartilhado

**Sair** apaga a sessão do archlens e leva à saída do provedor. O que acontece com a sessão **do provedor** depende dele: o Keycloak
pede uma confirmação e a encerra; outros podem mantê-la, e então entrar de novo não pede senha. Num computador compartilhado,
confira se o provedor pediu a senha outra vez, ou feche a sessão dele também.

O rascunho e a conversa ficam no navegador, separados por pessoa: a tela de uma não mostra os da outra. Eles não são
cifrados, então quem controla o navegador consegue lê-los. Use **Descartar** antes de sair de um computador que não é seu.

Quando a sessão vence com a tela aberta, aparece um aviso com **Entrar de novo**. O login abre em outra aba; ao voltar, o que você
escrevia continua lá. Quando alguém sai, ou outra pessoa entra, as outras abas abertas deste navegador recomeçam.

## Quando algo dá errado

| O que aparece | O que conferir |
|---|---|
| "O login foi recusado pelo provedor da empresa." | A pessoa desistiu, ou o aplicativo não está atribuído a ela no provedor |
| "O login demorou demais ou foi aberto em outra aba." | Entrar de novo. Se for sempre, o endereço aberto é diferente de `publicUrl` |
| "Não consegui falar com o provedor de login." | A rede do servidor até o `issuer` e o endereço do `issuer`. Quem já entrou continua trabalhando |
| "O provedor respondeu, mas o login não pôde ser confirmado." | O segredo do aplicativo, o `issuer` idêntico ao do token e o relógio do servidor. O terminal traz o motivo |
| "Sua conta não tem acesso a nenhuma base." | A página lista os grupos reconhecidos, que são só os citados no `access`. "Nenhum": o log do servidor (`login-no-access`) diz se a lista faltou, veio vazia, veio incompleta ou trouxe só grupos que o `access` não cita. Se faltou, confira `groupsClaim` e se o provedor manda os grupos no token de identidade |
| "O provedor não enviou todos os seus grupos." | Gente com grupos demais. Use papéis de aplicativo, ou um filtro de grupos no provedor. Até lá, valem só as regras de `"*"`, e a tela avisa |
| "você atingiu o limite de uso de hoje" | O teto de `llm.dailyTokens`. Ele volta à meia-noite UTC; para liberar antes, aumente o valor e reinicie o servidor |

O que o login protege, e o que não protege: [modelo de ameaças](modelo-de-ameacas.md).
