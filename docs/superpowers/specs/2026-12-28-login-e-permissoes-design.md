# Login e permissões por base

- **Data:** 2026-12-28
- **Brief:** [P06](../roadmap-produto/P06-autenticacao-e-autorizacao.md)
- **Linha:** v1 (`next`). Três ciclos, cada um com plano e PR próprios.

## Intenção

Um time de arquitetura de uma empresa usa o mesmo servidor archlens. Cada pessoa entra com o login que a empresa já tem,
vê só as bases que lhe cabem e consulta ou altera conforme a permissão. Toda mudança na arquitetura diz quem a fez.

Hoje o servidor não sabe quem usa. Quem alcança a porta lê as bases, gasta a cota do LLM e, com o Planejar ligado, grava e
clona repositórios com as credenciais do servidor. A documentação manda pôr um proxy com login na frente.

## Metas

1. Entrar com Entra ID, Okta, Cognito, Keycloak ou outro emissor OIDC mudando só a configuração.
2. Dar a cada grupo da empresa um papel em cada base.
3. Saber quem gravou cada rodada, na própria base.
4. Impedir que uma pessoa gaste sozinha a cota do LLM.
5. Manter o uso local como é: sem login e sem configurar nada.

## Fora do escopo

- **Permissão por parte da base** (domínio, unidade, elemento). Decisão do dono: quem altera uma base altera ela toda. O que
  é sigiloso fica em base separada, porque impacto, matriz e panorama atravessam a base inteira.
- **Revisão pelo dono do domínio, aprovação e propostas:** P09.
- **Login da CLI, tokens pessoais e servidor MCP:** P17. A CLI continua usando o acesso direto ao conector.
- **Várias organizações, chave de LLM por cliente e cobrança:** P17 e P18. A seção "Lugar reservado" diz o que fica pronto.
- **SAML dentro do archlens.** Quem só tem SAML usa um emissor que o receba e entregue OIDC (Entra, Okta, Cognito, Keycloak).
- **Tela de administração** e cadastro de usuário e senha.
- **Contêiner, saúde e logs estruturados:** P08.

## Anti-metas

- **Falhar aberto.** Dúvida sobre quem é a pessoa ou o que ela pode resulta em menos acesso, nunca em mais.
- **Código próprio de criptografia ou de protocolo.** OIDC, assinatura e cifra ficam com bibliotecas.
- **Esconder na tela e deixar aberto na API.** A tela só reflete o que o servidor já impõe.
- **Código por provedor.** Diferença entre provedores é configuração e guia.

## Abordagens consideradas

**Quem faz o login**

| | Como | Troca |
|---|---|---|
| **1. O archlens (escolhida)** | Fala OIDC com um emissor e mantém a sessão | Uma dependência nova no servidor; serve de base para a CLI e os assistentes do P17 |
| 2. Um proxy na frente | O proxy autentica e repassa a identidade num cabeçalho | Menos código, porém mais uma peça, e quem alcança o servidor sem passar pelo proxy se passa por qualquer um |

O dono escolheu a 1. Aceitar identidade de um proxy fica de fora; quem já usa um proxy com login desliga o login do archlens
(ver "Recusar configuração insegura").

**Onde ficam as permissões:** no arquivo de configuração do servidor (escolhida). Uma tela de administração exigiria guardar
dados no servidor e pode vir depois, atrás da mesma interface.

**Onde fica a sessão:** num cookie cifrado (escolhida), porque o servidor não guarda nada, reinicia sem derrubar ninguém e
pode ter várias cópias (decisão D8). A alternativa, sessão guardada no servidor, permitiria derrubar uma pessoa na hora, mas
pede um banco que ainda não existe. A troca está em "Riscos aceitos".

## O que os provedores mostram

Conferido na documentação em 2026-12-28.

- **Entra ID:** o campo `groups` traz por padrão o identificador do grupo, não o nome. Acima de 200 grupos (contando os
  aninhados) o campo não vem, e no lugar há um sinal (`hasgroups` ou `_claim_names`). Os papéis de aplicativo chegam no campo
  `roles`, com o valor que a empresa definir, e evitam os dois problemas.
  ([papéis e grupos](https://learn.microsoft.com/en-us/security/zero-trust/develop/configure-tokens-group-claims-app-roles),
  [opções do campo](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims))
- **Okta:** o campo de grupos é configurado no aplicativo e vai no token de identidade.
  ([guia](https://developer.okta.com/docs/guides/customize-tokens-groups-claim/main/))
- **Cognito:** o campo é `cognito:groups` e lista os grupos do próprio Cognito. Para grupos vindos de SAML, a AWS descreve
  copiá-los com um gatilho Lambda. A página de saída usa parâmetros próprios (`client_id` e `logout_uri`).
  ([token](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-id-token.html),
  [SAML e grupos](https://aws.amazon.com/blogs/security/role-based-access-control-using-amazon-cognito-and-an-external-identity-provider/),
  [saída](https://docs.aws.amazon.com/cognito/latest/developerguide/logout-endpoint.html))

Por isso o nome do campo, os valores e o endereço de saída são configuráveis.

## Configuração

Dois blocos novos no `archlens-gui.json`:

```json
{
  "auth": {
    "issuer": "https://login.microsoftonline.com/<tenant>/v2.0",
    "clientId": "…",
    "clientSecretEnv": "ARCHLENS_OIDC_SECRET",
    "sessionKeyEnv": "ARCHLENS_SESSION_KEY",
    "publicUrl": "https://archlens.empresa.com",
    "groupsClaim": "roles"
  },
  "access": {
    "*":           { "arquitetura-corporativa": "editor" },
    "corporativo": { "*": "leitor" },
    "varejo":      { "time-varejo": "editor", "diretoria": "analista" }
  }
}
```

**`auth`**

| Campo | Padrão | Sentido |
|---|---|---|
| `issuer`, `clientId`, `publicUrl` | obrigatórios | Emissor (um só), aplicativo e endereço que as pessoas abrem |
| `clientSecretEnv`, `sessionKeyEnv` | obrigatórios | **Nomes** das variáveis (ambiente ou `.env`), nunca o valor |
| `scopes` | `openid profile email` | Escopos pedidos |
| `groupsClaim` | `groups` | Campo do token de identidade com os grupos ou papéis |
| `sessionHours` | 8 | De 1 a 24 |
| `logoutUrl` | o que o emissor publicar | Endereço completo de saída, para emissor com parâmetros próprios (Cognito) |

**`access`**: base → grupo → papel. `"*"` no lugar da base vale para todas. `"*"` no lugar do grupo vale para quem entrou.
Tendo mais de um papel numa base, vale o maior.

- `publicUrl` só pode ser `http` em `localhost`. O endereço de retorno é `<publicUrl>/auth/callback`.
- A chave de sessão tem no mínimo 32 bytes; a mensagem de erro diz como gerar uma.
- São erro ao iniciar, com o nome do campo: `auth` sem `access` ou o contrário, papel desconhecido, base de `access` que não
  existe, segredo ausente. Base sem ninguém com acesso gera aviso.
- `groupsClaim` aceita lista de textos ou um texto (um grupo só). Outra forma conta como sem grupos.

## Papéis

| Papel | Pode |
|---|---|
| `leitor` | Ver visões, elementos, documentação, busca por nome, matriz e exportar |
| `analista` | O mesmo, e perguntar ao LLM |
| `editor` | O mesmo, e planejar, gravar e atualizar os arquivos salvos |

Por dentro, os papéis são conjuntos de quatro capacidades: `ver`, `perguntar`, `planejar` e `aplicar`. As rotas pedem
capacidades, não papéis. Assim o P09 pode criar quem planeja e não grava sem mexer nas rotas.

## Ciclo 1: entrar e ver só o que é seu

**Login.** Código de autorização com PKCE, `state` e `nonce`, com a biblioteca `openid-client` (MIT, certificada pela OpenID
como cliente). Ela entra só no pacote da GUI; o núcleo segue sem dependência. Os dados do login em curso ficam num cookie
cifrado de 10 minutos. Depois de entrar, a pessoa volta ao servidor; o endereço de volta só aceita caminho do próprio servidor.

**Sessão.** Cookie cifrado e autenticado com a chave de sessão: `HttpOnly`, `Secure` (menos em `localhost`), `SameSite=Lax`,
caminho `/`. Guarda emissor, identificador, nome, email, validade e, dos grupos da pessoa, só os que a configuração cita, para
caber no cookie. Vale `sessionHours` desde o login, sem renovação. O papel é calculado a cada pedido com a configuração atual.

**Grupos incompletos.** Se o emissor sinaliza que não mandou todos os grupos, a pessoa entra só com o que o grupo `"*"` dá, e a
tela diz que a lista não veio e que o administrador deve usar papéis de aplicativo.

**Emissor fora do ar.** O servidor sobe mesmo assim. Quem já entrou continua; quem tenta entrar vê uma mensagem clara, e a
próxima tentativa consulta o emissor de novo.

**Rotas.** `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout` (com a conferência de origem que os POST já têm) e
`GET /auth/me`. A última diz se há login no servidor e quem é a pessoa; é a única que responde sem sessão.

**Autorização.** Fica no ponto por onde todo pedido passa, antes de a rota rodar.

- Toda rota de `/api` declara a capacidade que exige, ou que basta ter entrado. O tipo obriga a declaração: rota nova não
  compila sem ela.
- Sem sessão válida: 401, `E_GUI_LOGIN`.
- Base a que a pessoa não tem acesso: 404, com a mesma resposta de uma base que não existe. Hoje a base desconhecida responde 400;
  passa a 404, separada de "ainda carregando" e "com erro".
- Base visível sem a capacidade pedida: 403, `E_GUI_FORBIDDEN`.
- `GET /api/bases` lista só as bases da pessoa e diz as capacidades dela em cada uma.
- `GET /api/telemetry` responde 403 com o login ligado: mostra perguntas de todos, e quem administra tem o arquivo.
- Um pedido longo (perguntar, planejar, gravar) é conferido no começo e termina mesmo que a sessão vença no meio.
- Os arquivos da interface continuam públicos: não trazem dado de base nenhuma.

| Capacidade | Rotas |
|---|---|
| ter entrado | `info`, `bases`, `brand` |
| `ver` | `catalog`, `find`, `view`, `elements/*`, `crossing`, `folder`, `flip` |
| `perguntar` | `ask` |
| `planejar` | `plan`, `plan/open`, `plan/preview`, `plan/actions`, `plan/flip`, `plan/edit`, `plan/element` |
| `aplicar` | `plan/apply`, `plan/notes`, `plan/outputs` |

**Host e origem.** Com o login ligado, o servidor só aceita o host de `publicUrl` (e `localhost`, quando `publicUrl` é local),
mesmo escutando em `0.0.0.0`. A conferência de origem dos POST usa `publicUrl`. Cabeçalhos `X-Forwarded-*` são ignorados.

**Repositórios anexados ao Planejar.** Hoje o servidor clona qualquer endereço com as credenciais dele. Com permissão por base isso
seria um atalho: quem edita "varejo" anexaria o repositório onde mora "corporativo" e o leria. Com o login ligado:

- As credenciais do servidor (token e chaves da máquina) só são usadas em repositórios que a configuração libera para aquela base:
  `"plan": { "repositories": { "varejo": ["https://github.com/empresa/varejo-api", "https://github.com/empresa/loja-*"] } }`.
  `"*"` no lugar da base vale para todas; `*` no fim do endereço vale para o que começa assim.
- Fora da lista, o clone é anônimo: só funciona com repositório público, por `https`. `ssh` e `file://` são recusados.
- `plan.gitHosts`, `gitTokenHosts` e a recusa de rede interna continuam valendo por cima.

**Sair.** Apaga o cookie e leva ao endereço de saída do emissor, com `client_id` e o endereço de volta, sem guardar o token de
identidade, que não cabe no cookie. Conforme o emissor, ele pede confirmação ou mantém a própria sessão; nesse caso, entrar de novo
pode não pedir senha. O guia diz o que cada um faz e avisa sobre computador compartilhado.

**Tela.**

- Sem sessão: uma página com "Entrar com o login da empresa". Não redireciona sozinha, para a saída não virar nova entrada.
- Com sessão: nome da pessoa e "Sair" na barra do topo.
- O que a pessoa não pode não aparece: sem `perguntar`, some a conversa; sem `planejar`, some o Planejar.
- Sem acesso a nenhuma base: a página diz isso, mostra com que conta a pessoa entrou e os grupos reconhecidos.
- Sessão vencida no meio do uso: um aviso com "Entrar de novo". O rascunho do plano continua no navegador.
- O rascunho e a conversa, que ficam no navegador por base, passam a ser também por pessoa: num computador compartilhado, um não
  vê o do outro. No uso local, a chave não muda e nada se perde.

**Recusar configuração insegura.** Escutar fora de `localhost` sem `auth` passa a ser erro ao iniciar, com a explicação e a
saída: `--no-auth` na linha de comando ou `"auth": false` no arquivo, para quem tem um proxy com login na frente. É mudança
incompatível com a 0.x e entra no `CHANGELOG.md`.

**Guia.** `docs/login.md`, com o passo a passo de Entra ID, Okta, Cognito e Keycloak: criar o aplicativo, o endereço de
retorno, o campo de grupos, a saída e o caso de quem só tem SAML. Traz um exemplo com Keycloak em contêiner. O
`docs/modelo-de-ameacas.md` e o `docs/GUI.md` acompanham.

## Ciclo 2: quem gravou

- **No histórico da base:** cada rodada ganha o campo opcional `author`, com o **nome** da pessoa. O email não entra, porque a
  base pode ser repassada. Sem nome no token, usa o nome de usuário e, na falta dele, o identificador.
- O autor vem sempre da sessão. O que o pedido disser sobre isso é ignorado.
- **Gravações sem rodada** (notas de interpretação, documento e diagramas salvos) não mudam a arquitetura e não ganham autor na base;
  ficam no registro do servidor e, no gbrain em modo git, no autor do commit.
- **CLI:** `archlens apply --author "Nome"`, opcional. Sem a opção, a rodada fica sem autor, como hoje.
- **Conectores:** json, markdown e gbrain gravam e leem o campo. No gbrain em modo git, a pessoa também vira a autora do commit
  (nome e email); quem grava continua sendo o servidor. Sem email no token, o commit fica como hoje.
- **Onde aparece:** rodadas no cartão do elemento, histórico do `ARCHITECTURE.md` e `query`. Rodada sem autor não muda de
  aparência.
- **Compatibilidade:** a 0.x lê e preserva o campo; ele entra em `tests/fixtures/compat-v0/delta-v1.json` ou no teste ao lado.
- **Registro do servidor:** `audit.file` na configuração recebe uma linha JSON por entrada, saída, login recusado, acesso negado e
  gravação, com horário, identificador, nome, base e resultado. Nunca traz token, cookie, pergunta ou conteúdo da base. Sem o
  arquivo, essas linhas vão para a saída do processo. Falha ao escrever o registro avisa e não impede o pedido.

## Ciclo 3: limite do LLM por pessoa

- `llm.dailyTokens` na configuração: teto de tokens por pessoa e por dia, somando perguntas e planejamento. Conta a entrada que não
  veio do cache, a gravada no cache e a saída. A leitura do cache custa pouco e fica só no evento. A conta é igual nos dois provedores,
  que hoje informam esses números de formas diferentes. Sem o campo, não há teto. Só vale com o login ligado.
- **No começo do pedido,** quem já passou do teto recebe 429, `E_GUI_QUOTA`, dizendo quando o limite volta. **Durante o pedido,** a
  conferência é a cada rodada com o modelo: a que passa do teto termina, e o pedido para ali como no teto por mensagem de hoje,
  mantendo o rascunho parcial. O dia vira à meia-noite UTC.
- **Medição:** cada chamada ao modelo gera um evento `{at, org, user, base, kind, input, output, cacheRead, cacheWrite}`.
  Gravações e logins já estão no registro do ciclo 2. Os eventos vão para `usage.file`, quando configurado. Ao reiniciar, o servidor relê o dia corrente desse arquivo; sem o arquivo,
  a contagem recomeça do zero, e o servidor avisa isso ao subir.
- Provedor que não informa o uso: conta-se uma estimativa pelo tamanho do texto, e o evento sai marcado como estimado.
- A tela mostra quanto resta quando passar de 80% do teto.

## Lugar reservado

Para o P08, o P17 e o SaaS não refazerem isto, quatro peças são interfaces com uma implementação cada: quem é a pessoa num pedido,
o que ela pode (`{org, base, capacidade}`), para onde vai o registro e para onde vai a medição. A organização existe nesses dados
com o valor fixo `default`. Nada além disso é feito agora: nem organização no endereço, nem configuração por organização.

## Riscos aceitos

1. **Tirar alguém do grupo vale no próximo login,** até `sessionHours` depois. Para derrubar todos na hora, troca-se a chave de
   sessão. Tirar o papel do grupo na configuração vale ao reiniciar o servidor;
   citar um grupo novo vale para cada pessoa no próximo login dela.
2. **Sair apaga o cookie do navegador,** mas uma cópia roubada dele valeria até vencer. `HttpOnly`, `Secure` e a CSP reduzem a
   chance.
3. **`"*"` como grupo depende do emissor.** Num que aceite cadastro aberto, "quem entrou" é qualquer um. O guia avisa.
4. **O limite do ciclo 3 é por processo.** Com várias cópias do servidor, cada uma conta a sua, até o P08 trazer um lugar comum.

## Testes

- **Matriz capacidade × rota:** toda rota de `/api`, com cada papel, sem sessão e com base alheia, incluindo as de resposta
  contínua. O teste percorre a própria tabela de rotas, para uma rota nova não ficar de fora.
- **Fluxo de login** contra um emissor de teste que roda no próprio teste: sucesso, `state` e `nonce` trocados, código repetido,
  token vencido, de outro emissor ou de outro aplicativo, grupos ausentes e incompletos, retorno para outro site, emissor fora
  do ar.
- **Repositórios:** a base sem o repositório liberado não o clona com credencial; as credenciais da máquina não vazam para o clone
  anônimo.
- **Sessão:** cookie alterado, vencido, cifrado com outra chave.
- **Navegador:** entrar, ver só as próprias bases, sair, sessão vencida com rascunho preservado, leitor sem Planejar.
- **Emissor de verdade:** um teste no CI contra Keycloak em contêiner, com um grupo por papel.

## Critérios de aceite

1. O mesmo servidor funciona com o Keycloak do exemplo e com o provedor da empresa trocando só o bloco `auth`. O segundo é
   conferido pelo dono, porque depende de uma conta real.
2. Com o login ligado, nenhuma rota de `/api` responde dado sem sessão.
3. Quem só tem acesso a "varejo" não descobre, por rota nenhuma, que "corporativo" existe, nem lê o
   repositório dele anexando-o ao Planejar.
4. Leitor não pergunta nem planeja; analista não planeja. Vale chamando a API direto.
5. Uma gravação pela GUI aparece com o nome da pessoa no histórico, e a 0.x continua lendo a base.
6. Passado o teto do dia, a pessoa é recusada e as outras continuam.
7. `archlens serve architecture --open` funciona como hoje, sem configurar nada.

## O que fica para quem constrói

Nome e divisão dos módulos em `apps/gui/server/`, o formato interno do cookie, a versão da `openid-client`, o emissor de teste
usado na suíte e o texto das mensagens (em português, como as demais).

## Impacto

- **Formato:** `author` opcional na rodada; nada novo no topo do `model.json`.
- **archlens-ask:** avaliar no ciclo 2 (o histórico do documento e o `query` ganham o autor); `npm run ask` e `check-ask`.
- **GUI:** servidor e tela nos três ciclos. A ponte com o diagrama não muda.
- **Roadmap:** o P06 passa a ter estes três ciclos; tokens da CLI vão para o P17; organizações e chave de LLM por cliente, para o
  P17 e o P18.
