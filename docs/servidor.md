# Guia do administrador do servidor

Para pôr o archlens no ar para um time: instalar, guardar, atualizar e resolver problemas. Quem usa a tela lê o [guia](GUIA.md); os
campos do `archlens-gui.json` estão em [GUI.md](GUI.md), e o login em [login.md](login.md).

1. [Escolher como rodar](#1-escolher-como-rodar) · 2. [Instalar](#2-instalar) · 3. [Trazer ou criar uma base](#3-trazer-ou-criar-uma-base) ·
4. [Segredos](#4-segredos) · 5. [Modelo de linguagem e repositórios](#5-modelo-de-linguagem-e-repositórios) ·
6. [Saúde, métricas e logs](#6-saúde-métricas-e-logs) · 7. [Copiar e restaurar](#7-copiar-restaurar-e-ensaiar) ·
8. [Atualizar e voltar atrás](#8-atualizar-e-voltar-atrás) · 9. [Rede](#9-rede) · 10. [Quando algo dá errado](#10-quando-algo-dá-errado) ·
11. [Kubernetes](#11-kubernetes) · 12. [Antes de abrir para o time](#12-antes-de-abrir-para-o-time)

Os comandos das partes 2 a 10 são os do Docker Compose. Os do Kubernetes estão na [parte 11](#11-kubernetes).

Três regras valem sempre:

- **Um servidor só por base.** Dois servidores na mesma pasta podem desfazer a gravação um do outro.
- **A porta interna (9464) nunca sai da rede do servidor.** Ela não pede login.
- **Uma cópia que nunca foi restaurada não é garantia.** [Ensaie](#7-copiar-restaurar-e-ensaiar).

## 1. Escolher como rodar

| | Quando |
|---|---|
| **Docker Compose** | Uma máquina para o time. É o caminho mais curto: já traz HTTPS, cópia diária e as proteções. Testado a cada mudança do archlens |
| **Docker** | Você já tem um proxy com HTTPS e quer só o contêiner |
| **[Kubernetes](#11-kubernetes)** | A empresa já tem um cluster. Um chart Helm, com uma cópia do servidor. Testado a cada mudança num cluster de verdade, mas não no EKS nem no AKS |

**A máquina.** Medido no contêiner, numa máquina de 4 núcleos, com bases sintéticas em `json`:

| | 2.800 elementos | 14.000 elementos |
|---|---|---|
| Parado | 115 MB | 135 MB |
| 5 pessoas abrindo uma visão nova a cada 3 s | 350 MB, 0,1 núcleo | 670 MB, 0,3 núcleo |
| Uma pessoa editando e aplicando sem parar | 470 MB, 0,2 núcleo | 1,2 GB, 0,8 núcleo |
| Uma cópia da base | 0,9 MB | 4,2 MB |

Reserve **2 GB de memória e 2 núcleos** para o contêiner, ou 4 GB se houver mais de uma base do tamanho da maior. A sobra é para os picos e para os repositórios anexados na conversa: o clone, de até 200 MB cada
(`plan.cloneMaxMb`), fica em `/tmp`, que aqui é memória.

## 2. Instalar

### Experimentar antes

Cada [versão lançada](https://github.com/expersoft/archlens/releases) traz `archlens-compose.tar.gz`, com tudo que é preciso além do Docker com o Compose 2.

```bash
tar xzf archlens-compose.tar.gz
cd archlens-compose/exemplo
docker compose up -d --wait
```

Abra <https://archlens.localhost> no mesmo computador. O navegador avisa do certificado, porque quem o assina é uma autoridade criada ali: aceite. Entre como
`edi`, com a senha `edi-exemplo`; `ana` só pergunta, `leo` só vê, e a senha segue o mesmo formato.

- `docker compose down` para e guarda o que você mudou; `docker compose down -v` apaga tudo.
- **Porta 80 ou 443 ocupada:** `ARCHLENS_HTTPS_PORT=8443 ARCHLENS_HTTP_PORT=8080 docker compose up -d --wait`, e abra
  <https://archlens.localhost:8443>. Repita as duas em cada `up`, ou guarde-as num `.env` ao lado do `compose.yaml`.
- **O navegador não acha `archlens.localhost`:** acrescente `127.0.0.1 archlens.localhost login.localhost` ao arquivo `hosts` do computador.
- **Os segredos e as senhas daqui são públicos.** Por isso o exemplo só atende no próprio computador, e o archlens recusa esses segredos em qualquer outro endereço.

### Docker Compose, para o time

Você precisa de um nome (`archlens.empresa.com.br`) que aponte para a máquina e de um aplicativo registrado no provedor de login.

1. **No provedor,** registre um aplicativo web com segredo e o endereço de retorno `https://archlens.empresa.com.br/auth/callback`. O passo a
   passo de cada um está em [login.md](login.md#provedores). O Keycloak é testado a cada mudança; **Entra ID, Okta e Cognito foram escritos
   pela documentação deles e não foram testados**.
2. **Preencha os segredos:**

   ```bash
   cd archlens-compose/producao
   cp .env.exemplo .env && chmod 600 .env
   openssl rand -base64 32      # a ARCHLENS_SESSION_KEY
   ```

3. **Ajuste o `archlens-gui.json`:** `publicUrl` (o mesmo nome do `.env`, com `https://`), `issuer`, `clientId` e, em `access`, os
   [grupos do provedor e seus papéis](login.md#papéis). A base `corporativo` já vem configurada para nascer vazia; veja a [parte 3](#3-trazer-ou-criar-uma-base).
4. **O certificado.** Se a máquina é alcançada da internet pelas portas 80 e 443, ele sai sozinho, do Let's Encrypt. Senão, siga o comentário do `Caddyfile`
   para usar o da empresa.
5. **Suba:**

   ```bash
   docker compose up -d --wait --wait-timeout 180
   ```

   Confira o login com `docker compose exec archlens archlens login-check --config /config/archlens-gui.json`, abra o endereço e entre. Falta algo no `.env`? O Docker Compose diz qual variável e não sobe. Se o comando falhar depois de criar os contêineres, o archlens recusou a
   configuração: `docker compose logs archlens` diz o campo.

**Depois de mudar o `archlens-gui.json`,** rode `docker compose restart archlens`: `up -d` não percebe a mudança nesse arquivo. Depois de mudar o `.env`, é `up -d`.

### Docker, com o seu proxy

```bash
docker run -d --name archlens --restart unless-stopped --stop-timeout 120 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v "$PWD/archlens-gui.json:/config/archlens-gui.json:ro" --env-file .env \
  -v archlens_data:/data -v archlens_backups:/backups \
  -p 127.0.0.1:5180:5180 ghcr.io/expersoft/archlens:<versão>
```

O `archlens-gui.json` e o `.env` podem ser os de `producao/`. O proxy precisa do que está em [Rede](#9-rede). Nos comandos abaixo, troque
`docker compose exec archlens` por `docker exec archlens`, e `docker compose run --rm --no-deps … archlens` por
`docker run --rm -v archlens_data:/data … ghcr.io/expersoft/archlens:<versão>`.

### A imagem

`ghcr.io/expersoft/archlens:<versão>`, para amd64 e arm64, sai com cada versão. `latest` é a última estável; em produção, fixe a versão.

- **Configuração** em `/config/archlens-gui.json`, e segredos no ambiente ou em `/config/.env`. Como a imagem atende fora de `localhost`,
  ela exige o [login](login.md) ou `"auth": false`.
- **Roda sem privilégio,** como o usuário 10001, com a raiz só de leitura. Escreve em `/data` (as bases e o arquivo de uso), `/backups` e
  `/tmp`. Uma pasta sua montada ali precisa aceitar a escrita desse usuário.
- **Já vem** com o log em JSON e a porta interna 9464 ligados, e com a verificação de saúde.
- **Não traz o Chromium:** os diagramas salvos saem sem a checagem visual.
- **Para construir a sua,** `docker build -t archlens .` no repositório.

## 3. Trazer ou criar uma base

**Uma base nova** nasce sozinha: ponha-a em `bases`, com `"create": "json"` (ou `"markdown"`), dê acesso a alguém em `access` e reinicie. Uma pasta
com qualquer coisa dentro nunca é tocada.

**Uma base que já existe** vai para dentro do volume antes de entrar na configuração. Com a pasta `architecture` ao lado do `compose.yaml`:

```bash
docker compose run --rm --no-deps --entrypoint sh -v "$PWD/architecture:/trazer:ro" archlens \
  -c 'mkdir -p /data/varejo && cp -R /trazer /data/varejo/architecture'
docker compose exec archlens archlens validate /data/varejo/architecture
```

Depois, acrescente a base e reinicie:

```json
{ "id": "varejo", "name": "Varejo", "path": "/data/varejo/architecture" }
```

Use `run`, como acima, e não `docker compose cp`: este deixa os arquivos com outro dono, e o archlens não consegue gravar.

A partir daí, **quem grava é o servidor**. Para usar as skills ou a CLI sobre a base, trabalhe numa [cópia](#7-copiar-restaurar-e-ensaiar).

## 4. Segredos

Ficam no `.env` (ou no cofre que preencha o ambiente), nunca no `archlens-gui.json`, que só cita o **nome** da variável. O servidor não os escreve no log.

| Segredo | Como trocar | O que a troca derruba |
|---|---|---|
| `ARCHLENS_SESSION_KEY` | Gere outro com `openssl rand -base64 32` | Todas as sessões: as pessoas entram de novo. O rascunho, que fica no navegador, continua |
| `ARCHLENS_CLIENT_SECRET` | Crie o novo no provedor, troque aqui e só depois apague o antigo | Nada, se os dois valerem por um tempo |
| Chave do modelo de linguagem | Idem | A pergunta em curso |
| Token do git | Idem | O clone em curso |

Para valer, `docker compose up -d`. Um valor com `$` precisa de aspas simples no `.env`. Com `docker run --env-file` é o contrário: as aspas iriam junto
com o segredo.

## 5. Modelo de linguagem e repositórios

Sem modelo, as pessoas navegam, buscam e editam pela tela; só a conversa fica desligada. Para ligar, a chave vai no `.env` e isto no `archlens-gui.json`:

```json
{ "llm": { "provider": "anthropic" } }
```

- **Outros provedores e gateways da empresa:** a tabela em [GUI.md](GUI.md#busca-em-texto-llm).
- **O que sai da rede,** para o provedor escolhido, a cada pergunta: o catálogo da base (todos os elementos, com tipo e nome, e as visões), a pergunta e as
  anteriores da conversa. Num pedido de mudança, também o rascunho e o que o modelo ler do repositório anexado.
- **Um modelo lento:** cada pergunta tem 45 segundos. Se ele costuma passar disso, aumente `llm.timeoutMs`, até 300000 (cinco minutos).
- **Gasto:** dê um [limite por pessoa](login.md#limite-por-pessoa). Aponte `usage.file` para `/data/uso.jsonl`, ou a conta do dia recomeça a cada reinício.
- **Repositórios anexados na conversa:** `plan.gitTokenEnv` diz a variável com o token do servidor, `plan.gitTokenHosts` (obrigatório com ele) em quais
  endereços usá-lo, e `plan.repositories` [quais repositórios cada base pode ler com ele](login.md#repositórios-anexados).

## 6. Saúde, métricas e logs

A porta interna, 9464, só responde na rede dos contêineres:

| Endereço | Responde |
|---|---|
| `/healthz` | 200 enquanto o processo atende; é a que decide reiniciar |
| `/readyz` | 200 quando a primeira carga terminou e ao menos uma base está aberta; senão, 503, também ao encerrar. Uma base sem contato conta como pronta: a pessoa chega à tela e lê o aviso |
| `/metrics` | Pedidos, erros, gravações, logins, uso do modelo, bases abertas, bases sem contato e hora da última cópia, no formato do Prometheus |

Para ver à mão:

```bash
docker compose exec archlens node -e "fetch('http://127.0.0.1:9464/readyz').then(async r => console.log(r.status, await r.text()))"
```

Para coletar, ponha o Prometheus na rede `archlens_default` e aponte para `archlens:9464`. **Não publique essa porta na máquina.** Comece por estes alertas:

| O quê | Expressão | Por quanto tempo |
|---|---|---|
| Uma base não abre | `archlens_base_up == 0` | 5 min |
| Uma base responde pela última leitura, sem contato | `archlens_base_stale == 1` | 15 min |
| A cópia parou | `time() - archlens_backup_last_success_timestamp_seconds > 2 * 24 * 3600` (dois intervalos) | na hora |
| A base nunca foi copiada (uma em gbrain nunca é: tire-a) | `archlens_base_up unless on(base) archlens_backup_last_success_timestamp_seconds` | 1 h |
| Erro do archlens, não de quem usa | `increase(archlens_errors_total{code="interno"}[10m]) > 0` | na hora |
| O modelo está falhando | `sum(increase(archlens_llm_calls_total{outcome!~"ok\|E_LLM_ABORT\|E_LLM_REFUSAL"}[15m])) > 5` | 15 min |

**Logs:** uma linha JSON por mensagem e por pedido, na saída do contêiner. Quando a tela diz "informe o código X a quem administra", procure o código:

```bash
docker compose logs --no-log-prefix archlens | grep X
```

Nenhuma linha traz token, cookie, email, pergunta nem conteúdo da base. Entradas, recusas e gravações, com o nome de quem fez, são o
[registro do servidor](login.md#registro-do-servidor). O Docker não limita o tamanho dos logs sozinho: configure a
[rotação](https://docs.docker.com/engine/logging/drivers/json-file/) na máquina.

## 7. Copiar, restaurar e ensaiar

**Copiar.** O servidor copia cada base para `/backups` a cada 24 horas e guarda as 14 últimas (`backup` no `archlens-gui.json`). A primeira sai logo ao
subir. Se uma cópia falha, ele avisa no log e tenta de novo em 15 minutos. Uma base em gbrain não entra: quem a guarda é o repositório dela.
(O gbrain dentro do contêiner não foi preparado nem testado.)

Esse volume está na **mesma máquina**. Leve as cópias para fora dela, todo dia:

```bash
docker compose cp archlens:/backups/. ./copias
```

- Uma cópia tem tudo que a base tem: guarde-a com o mesmo cuidado.
- Não aponte dois servidores para a mesma pasta de cópias. Com uma base de mesmo `id`, um apaga as do outro.
- Para uma cópia fora de hora: `docker compose exec archlens archlens backup /data/corporativo/architecture --out /backups`.

**Ensaiar.** Uma vez por mês, e antes de cada atualização. Nada da base em uso é tocado:

```bash
docker compose exec archlens ls /backups
docker compose exec archlens sh -c 'archlens restore /backups/<cópia> /tmp/ensaio && archlens validate /tmp/ensaio; rm -rf /tmp/ensaio'
```

Tem de terminar em "modelo válido".

**Restaurar de fato,** com o servidor no ar:

```bash
docker compose exec archlens archlens restore /backups/<cópia> /data/corporativo/architecture --replace
```

A tela mostra a base restaurada em segundos. A que estava lá fica ao lado, com `.antes-` no nome: apague-a quando tiver certeza.

**Numa máquina nova,** instale como na [parte 2](#2-instalar), traga a cópia como se fosse uma base e use-a no `restore`:

```bash
docker compose run --rm --no-deps -v "$PWD/copias:/trazer:ro" archlens \
  restore /trazer/<cópia> /data/corporativo/architecture --replace
```

## 8. Atualizar e voltar atrás

1. Leia o que mudou no [CHANGELOG](../CHANGELOG.md) e [ensaie uma restauração](#7-copiar-restaurar-e-ensaiar).
2. Faça uma cópia de cada base, para ter para onde voltar: `docker compose exec archlens archlens backup /data/corporativo/architecture --out /backups`.
3. Ponha a versão nova no `.env` e suba:

   ```bash
   echo 'ARCHLENS_IMAGE=ghcr.io/expersoft/archlens:<versão nova>' >> .env
   docker compose pull archlens && docker compose up -d --wait --wait-timeout 180
   ```

A tela sai do ar por alguns segundos: o servidor espera a gravação em curso terminar, por até 120 segundos, e o novo sobe. Quem estava editando
não perde o rascunho; uma conversa em curso precisa ser pedida de novo.

**Para voltar,** ponha a versão anterior no mesmo lugar e rode o mesmo comando. Dentro da v1 a base abre nos dois sentidos. Se o CHANGELOG avisar que não, restaure
a cópia do passo 2.

**O Caddy** e as proteções vêm do `compose.yaml`, que não muda sozinho. De tempos em tempos, compare o seu com o do pacote novo e traga as mudanças.

## 9. Rede

```text
pessoas ──https──▶ proxy (Caddy) ──http──▶ archlens:5180 ──https──▶ provedor de login, modelo, git
                                           archlens:9464 ◀── só o seu Prometheus
```

**O archlens precisa alcançar,** por `https`: o emissor do login; o provedor do modelo, se houver; e os servidores git dos repositórios anexados.

**As pessoas alcançam só o proxy.** Se usar o seu no lugar do Caddy:

- O `https` termina nele, e o cabeçalho `Host` original tem de chegar: com login, o servidor só aceita o host de `publicUrl`. Cabeçalhos
  `X-Forwarded-*` são ignorados.
- **Corpo de até 10 MB.** O nginx aceita 1 MB por padrão.
- **Pelo menos 60 segundos parado.** Uma resposta pode levar minutos; o servidor manda um sinal a cada 15 segundos para a conexão não cair.
  Recomendamos 120.
- **Sem guardar a resposta** para mandar de uma vez: ela chega aos poucos.

No nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:5180;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_buffering off;
  proxy_read_timeout 120s;
  client_max_body_size 10m;
}
```

Com o Compose, tire o serviço `caddy` e publique `127.0.0.1:5180:5180` no `archlens`.

**Certificado de uma autoridade da empresa** no login, no modelo ou no git: tire o comentário das duas linhas do `compose.yaml` que citam `ca.crt`. Vale para
os três.

**Login feito pelo proxy, e não pelo archlens:** `"auth": false`. Aí todos que passam pelo proxy podem tudo.

## 10. Quando algo dá errado

Comece por `docker compose ps` e `docker compose logs --no-log-prefix --tail 50 archlens`.

| O que se vê | O que é | O que fazer |
|---|---|---|
| `port is already allocated` ou `address already in use` ao subir | Outro programa usa a 80 ou a 443 | Pare-o, ou ponha o archlens atrás dele ([Rede](#9-rede)). No exemplo, [troque as portas](#experimentar-antes) |
| O `up` falha ou fica esperando; `docker compose ps` mostra `Restarting` | O archlens recusou a configuração: um segredo curto ou o do exemplo, um campo errado | `docker compose logs archlens` diz o campo. Corrija e suba de novo |
| O navegador recusa o certificado | O Let's Encrypt não alcançou a máquina pela 80 ou pela 443, ou o nome não aponta para ela | `docker compose logs caddy` diz qual. Numa rede fechada, use o certificado da empresa |
| `Host não permitido: …` (403) | O endereço aberto não é o de `publicUrl`, ou o proxy não repassa o `Host` | Iguale `publicUrl` e `ARCHLENS_DOMAIN`, e reinicie |
| "Não consegui falar com o provedor de login.", e no log `o emissor do login não respondeu` | O contêiner não chega ao emissor, ou não confia no certificado dele | O log traz o motivo. `CERT` ou `SSL` nele pede o [certificado da empresa](#9-rede) |
| O provedor recusa o endereço de retorno | O cadastrado lá não é `publicUrl` + `/auth/callback` | Iguale, letra por letra |
| A pessoa entra e volta ao login | O relógio da máquina está errado, a chave de sessão é outra a cada subida, ou ela abre um endereço diferente do de `publicUrl` | Acerte o relógio (NTP) e deixe a chave fixa no `.env` |
| A pessoa entra e não vê base | Nenhum grupo dela está no `access` | [Quando algo dá errado no login](login.md#quando-algo-dá-errado) |
| A resposta da conversa é cortada | O proxy derruba a conexão parada ou guarda a resposta. Se a tela fala em teto de 45 s, é o tempo do archlens | Os tempos da parte [Rede](#9-rede), ou [`llm.timeoutMs`](#5-modelo-de-linguagem-e-repositórios) |
| `docker compose ps` diz `healthy`, mas a base não aparece | O servidor está de pé e a base não abriu: `/readyz` diz 503 e o motivo | Confira o `path`. Ele volta sozinho quando a base abre |
| A tela diz "Sem contato com a base desde…", e Aplicar não liga | O servidor não alcança a pasta, o disco de rede ou o remoto do gbrain; ou a chave do remoto venceu, ou o endereço dele está errado. Ver e editar o rascunho continuam | `archlens validate <base>`, dentro do contêiner, diz o motivo. Restabeleça o acesso: a tela volta sozinha, sem reiniciar |
| Ver funciona, gravar dá erro de permissão | Os arquivos da base são de outro usuário | `docker run --rm --user 0 --entrypoint chown -v archlens_data:/data ghcr.io/expersoft/archlens:<versão> -R 10001:10001 /data` |
| O archlens não lê o `archlens-gui.json` | O arquivo é fechado para outros usuários | `chmod 644 archlens-gui.json`. Ele não tem segredo |
| A cópia não sai | Disco cheio, ou `/backups` sem permissão | O log diz, e o servidor tenta de novo em 15 minutos |
| Mudei a configuração e nada mudou | `up -d` não percebe o arquivo | `docker compose restart archlens` |

## 11. Kubernetes

O chart está em `oci://ghcr.io/expersoft/charts/archlens`, e a versão dele é a do archlens. Precisa do Helm 3.8 ou mais novo e do Kubernetes 1.27 ou mais novo.

Ele instala **uma cópia do servidor**, e atualizar a tira do ar por alguns segundos: duas não podem gravar na mesma base. O pod cumpre o perfil `restricted`, o mais fechado do Kubernetes.

### Instalar no cluster

1. **Comece pelo arquivo do seu ambiente.** Cada um diz no topo o que precisa existir antes no cluster.

   | Ambiente | Arquivo | Situação |
   |---|---|---|
   | EKS, com ALB e Cognito | [`values-eks.yaml`](../deploy/helm/archlens/examples/values-eks.yaml) | Escrito pela documentação da AWS. **Não testado numa conta real** |
   | AKS, com Gateway API e Entra ID | [`values-aks.yaml`](../deploy/helm/archlens/examples/values-aks.yaml) | Escrito pela documentação da Microsoft. **Não testado numa conta real** |
   | Da empresa, com Ingress e Keycloak | [`values-onprem.yaml`](../deploy/helm/archlens/examples/values-onprem.yaml) | O chart é testado num cluster local; o controlador de entrada é o seu |

   Salve-o como `meus-valores.yaml` e troque tudo que está entre `<` e `>`: o servidor recusa o que ficar por trocar no login. O bloco `config` é o
   `archlens-gui.json` inteiro, em YAML. Os outros provedores de login estão em [login.md](login.md#provedores).

2. **Crie o Secret.** O chart nunca recebe um segredo: ele cita um Secret que já existe, feito à mão ou pelo cofre da empresa.

   ```bash
   kubectl create namespace archlens
   kubectl config set-context --current --namespace archlens
   kubectl create secret generic archlens-segredos --from-env-file=segredos.env
   ```

   O `segredos.env` tem uma linha `NOME=valor` para cada segredo da [parte 4](#4-segredos), sem aspas. Apague-o depois.

3. **Instale:**

   ```bash
   helm install archlens oci://ghcr.io/expersoft/charts/archlens --version <versão> -f meus-valores.yaml --wait
   kubectl exec deploy/archlens -- archlens login-check --config /config/archlens-gui.json
   ```

   Passou do tempo? `kubectl logs deploy/archlens` diz o que o archlens recusou, e `kubectl describe pod`, o que falta no cluster.

### No dia a dia

| Para | Faça |
|---|---|
| Mudar a configuração, ou atualizar | Mude `meus-valores.yaml`, ou a versão, e rode `helm upgrade archlens oci://ghcr.io/expersoft/charts/archlens --version <versão> -f meus-valores.yaml --wait` |
| Pôr o logo da empresa | `kubectl create configmap marca --from-file=logo.svg`, e nos valores `configFiles: marca` e `config.brand.logo: logo.svg` |
| Voltar atrás | `helm rollback archlens --wait`. Ele volta a versão e a configuração, nunca a base: leia antes a [parte 8](#8-atualizar-e-voltar-atrás) |
| Trocar um segredo | Mude o Secret e rode `kubectl rollout restart deploy/archlens`. O pod não percebe sozinho |
| Rodar um comando das partes 6 a 8 | Troque `docker compose exec archlens` por `kubectl exec deploy/archlens --` |
| Ver os logs | `kubectl logs deploy/archlens` |
| Coletar as métricas | `serviceMonitor.enabled: true`, com o Prometheus Operator. Senão, aponte o seu para o Service `archlens-internal`, porta 9464. Ele não pede login: não o ponha numa entrada |

**Trazer uma base que já existe.** Com o servidor no ar e a pasta `architecture` no diretório atual:

```bash
POD=$(kubectl get pod -l app.kubernetes.io/name=archlens -o jsonpath='{.items[0].metadata.name}')
kubectl exec "$POD" -- mkdir -p /data/varejo
kubectl cp ./architecture "$POD:/data/varejo/architecture"
kubectl exec "$POD" -- archlens validate /data/varejo/architecture
```

Depois acrescente a base em `config.bases` e rode o `helm upgrade`.

**Uma mudança que o archlens recusa deixa o servidor fora do ar,** porque o antigo já saiu. O `--wait` termina em erro e `kubectl logs deploy/archlens` diz o campo:
corrija e repita, ou `helm rollback archlens --wait`. A base não é tocada.

**As cópias** ficam num volume à parte, no mesmo cluster. Leve-as para fora, todo dia, com `kubectl cp "$POD:/backups" ./copias` ou com o instantâneo de
volumes que o cluster tiver. Copiar, ensaiar e restaurar são os da [parte 7](#7-copiar-restaurar-e-ensaiar).

**Restaurar num cluster novo.** Instale com a mesma configuração, leve a cópia para dentro e restaure, com o `POD` de cima:

```bash
kubectl cp ./copias/<cópia> "$POD:/tmp/copia"
kubectl exec "$POD" -- archlens restore /tmp/copia /data/corporativo/architecture --replace
```

**Base que não abre não reinicia o pod.** Ele fica de pé e fora de serviço, para você rodar o `restore` nele, e volta sozinho.

**Desinstalar guarda os volumes.** `helm uninstall archlens` tira o servidor, e uma nova instalação com o mesmo nome acha a base no lugar. Para apagar os dados de vez,
apague os dois PersistentVolumeClaims à mão.

**Use disco em bloco,** como o EBS e o Azure Disk, e não NFS, EFS ou Azure Files: eles não foram testados, e a proteção contra duas gravações ao mesmo tempo depende do disco.

## 12. Antes de abrir para o time

Cinco passos, no ambiente de verdade. São também o que falta para dizer que um provedor ou uma nuvem foi testado:

1. `login-check` termina sem nenhum `✗`.
2. Uma pessoa de cada papel entra, e cada uma vê só o que deve: quem é `leitor` não tem conversa, e só `editor` aplica.
3. Abra uma visão.
4. Crie um elemento pela tela, aplique e veja o seu nome no cartão dele.
5. Saia. Ao entrar de novo, o provedor pede a conta, ou segue como a empresa configurou.
