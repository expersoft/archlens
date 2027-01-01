# Empacotamento e operação, entrega 2 (Compose e guia): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um comando sobe o archlens com HTTPS, login e uma base de exemplo; outro arquivo e um guia levam o mesmo para produção.

**Architecture:** Caddy na frente do archlens e do Keycloak, com nomes `*.localhost` que valem no navegador e, por apelido de rede, dentro dos contêineres. Um script monta o pacote que vai no release, e o CI testa esse pacote, não os arquivos soltos.

**Tech Stack:** a imagem da entrega 1, `caddy:2`, o Keycloak de `docs/login/keycloak`. Nenhuma dependência nova no produto.

**Spec:** `docs/superpowers/specs/2027-01-01-empacotamento-e-operacao-design.md` (seção "Entrega 2")

**O que muda para quem usa:** nada no produto.

## Global Constraints

- Branch a partir de `origin/next` com a entrega 1; um PR para a `next`.
- `docker compose up` no exemplo funciona sem editar arquivo e sem o repositório.
- Segredo de exemplo só em `deploy/compose/exemplo/`, com "exemplo" no valor e aviso no topo. O arquivo de produção **não sobe** sem os segredos reais.
- A porta interna nunca é publicada na máquina.
- Proxies: corpo de **10 MB**, **120 s** parados no mínimo, sem guardar a resposta. Contêineres: **120 s** para encerrar.
- O guia diz "não testado" onde não foi.

## Decisões deste plano

1. **Já provado neste ambiente:** um contêiner Debian resolve `login.localhost` pelo apelido da rede do Compose, e o Node fala com ele. O plano B do spec (linha no `hosts`) vai para o guia, só para navegadores que não conhecem `.localhost`.
2. **O certificado da autoridade do Caddy passa por um serviço que só copia** (`ca`), porque a pasta do Caddy só abre para o administrador do contêiner e o archlens roda sem privilégio.
3. **A base de exemplo entra por outro serviço que só copia** (`semente`), se o volume estiver vazio. Montar a pasta do computador daria erro de permissão no Linux.
4. **O teste de dois minutos usa o Caddy do exemplo; um mais duro usa nginx com corte em 20 s.** O Caddy não corta conexão parada, então sozinho não provaria o sinal.

## Review Focus

1. **Portas 80 ou 443 ocupadas:** o guia diz como trocar, e trocar funciona com o login. (Tarefas 1 e 5)
2. **Derrubar e subir de novo, com ou sem os volumes:** a base editada continua; com os volumes apagados, tudo recomeça sem passo manual. (Tarefa 2)
3. **Produção com segredo esquecido ou com o de exemplo:** não sobe e diz qual falta. (Tarefa 3)
4. **Atualizar a versão e voltar atrás:** a base abre nos dois sentidos. (Tarefas 3 e 5)
5. **Volume que já tem outra base:** a semente não toca nela. (Tarefa 2)

## Arquivos

| Arquivo | Papel |
|---|---|
| `deploy/compose/exemplo/{compose.yaml,Caddyfile,archlens-gui.json,realm.json}` (novos) | O exemplo |
| `deploy/compose/producao/{compose.yaml,Caddyfile,archlens-gui.json,.env.exemplo}` (novos) | A base para produção |
| `scripts/compose-bundle.mjs` (novo) | `archlens-compose.tar.gz` |
| `deploy/tests/{compose,silencio}.test.mjs`, `deploy/tests/llm-lento.mjs` (novos) | Provas |
| `docs/servidor.md` (novo); `docs/GUI.md`, `docs/login.md` | Guia |
| `.github/workflows/{ci,tag}.yml` | Testar e distribuir |

---

### Task 1: o exemplo sobe e o login fecha o ciclo

**Files:** Create `deploy/compose/exemplo/*`, `scripts/compose-bundle.mjs`, `deploy/tests/compose.test.mjs`; Test: `tests/compose-bundle.test.mjs`

**Interfaces — Produces:**

```
node scripts/compose-bundle.mjs <pasta> [--image ghcr.io/expersoft/archlens:<versão>]
  <pasta>/exemplo/…   + base/ (examples/loja-online/architecture, sem diagrams/)
  <pasta>/producao/…
  <pasta>/LEIA-ME.md  três comandos e o endereço do guia
```

`compose.yaml` usa `image: ${ARCHLENS_IMAGE:-<versão escrita pelo script>}`; `ARCHLENS_HTTPS_PORT` (443) e `ARCHLENS_HTTP_PORT` (80).

- [ ] **Step 1: prova primeiro** — à mão, com a imagem da entrega 1: abrir `https://archlens.localhost` no Chromium, entrar como `edi`, ver a base. Se o emissor não fechar com o mesmo endereço nos dois lados, parar aqui e usar o plano B do spec antes de seguir.
- [ ] **Step 2: testes** (`ARCHLENS_IMAGE` obrigatória no CI) — sobre o **pacote montado** numa pasta nova: `docker compose up -d --wait` termina; os três papéis entram (os mesmos casos de `apps/gui/e2e/keycloak.test.mjs`, pelo HTTPS); `edi` cria um elemento pela tela e aplica; sair encerra também no Keycloak; `http://` leva ao `https://`; nenhuma porta além da 80 e da 443 está publicada; `https://archlens.localhost/metrics` e `/readyz` não respondem da porta interna; na saída do archlens, nenhum `exemplo.test` nem token. Com `ARCHLENS_HTTPS_PORT=8443`, o login de `edi` também fecha.
  No script: o pacote não cita nada fora dele; a versão escrita é a do `package.json`; `realm.json` é o de `docs/login/keycloak`, salvo os endereços de retorno.
- [ ] **Step 3:** rodar; Expected: FAIL.
- [ ] **Step 4:** implementar. Caddy com `local_certs` e `request_body 10MB`; Keycloak com `KC_HOSTNAME=https://login.localhost` e `KC_PROXY_HEADERS=xforwarded`; `archlens` só na rede interna, `read_only`, `tmpfs: /tmp`, `cap_drop: ALL`, `no-new-privileges`, `stop_grace_period: 120s`, `NODE_EXTRA_CA_CERTS=/ca/root.crt`; `depends_on` com `ca` e `semente` concluídos e Keycloak saudável. Com outra porta, `publicUrl`, emissor e retornos precisam dela: o `archlens-gui.json` do exemplo é gerado pela `semente` a partir de um modelo.
- [ ] **Step 5:** rodar; Expected: PASS.
- [ ] **Step 6:** commit `feat(deploy): exemplo com Docker Compose, HTTPS e login`.

### Task 2: o que dura e o que recomeça

**Files:** Modify `deploy/tests/compose.test.mjs`, `deploy/compose/exemplo/compose.yaml`

- [ ] **Step 1: testes** — depois do elemento criado: `down` e `up`, ele continua; volume com outra base no lugar: a semente não altera nenhum arquivo; `down -v` e `up`: a base de exemplo de novo e login funcionando com a autoridade nova; `docker compose stop` com gravação em curso: termina e a base abre.
- [ ] **Step 2:** rodar; Expected: FAIL onde a semente ou a autoridade ainda não trata o caso.
- [ ] **Step 3:** corrigir e rodar; Expected: PASS.
- [ ] **Step 4:** commit `test(deploy): o exemplo sobrevive a parar, subir e recomeçar`.

### Task 3: a base para produção

**Files:** Create `deploy/compose/producao/*`; Test: `deploy/tests/compose.test.mjs`

- [ ] **Step 1: testes** — `docker compose config` falha dizendo a variável, para cada uma de `ARCHLENS_DOMAIN`, `ARCHLENS_CLIENT_SECRET` e `ARCHLENS_SESSION_KEY` (sintaxe `${VAR:?mensagem}`); com os valores de `.env.exemplo` sem trocar, o archlens não sobe (são curtos ou marcados `troque-isto`, recusados pela verificação que já existe ou por uma nova em `checkAuth`); com valores válidos e o Keycloak do exemplo como emissor, sobe saudável, cria a base pelo `create`, e a cópia agendada aparece em `/backups`. Mesma segurança do exemplo. Trocar a imagem por uma segunda marca e voltar: a base abre nos dois.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. Caddy com certificado automático; no `Caddyfile`, a alternativa com arquivo próprio comentada. Volumes nomeados `archlens_data` e `archlens_backups`. `.env` já está no `.gitignore`.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(deploy): Docker Compose para produção`.

### Task 4: dois minutos de silêncio

**Files:** Create `deploy/tests/silencio.test.mjs`, `deploy/tests/llm-lento.mjs` (API compatível com a da OpenAI, que espera `DEMORA_S` antes de responder)

- [ ] **Step 1: testes**, em paralelo entre si — (a) pelo Caddy do exemplo, com `llm.timeoutMs` 180000 e 120 s de demora: a conversa termina com `done` e a resposta; (b) por nginx com `proxy_read_timeout 20s` e `proxy_buffering off`, 50 s de demora: idem. Para provar que (b) mede algo, o mesmo nginx com um servidor que fica mudo responde 504.
- [ ] **Step 2:** rodar; Expected: PASS, porque o sinal é da entrega 1. Se falhar, o defeito é de lá: corrigir com teste no servidor.
- [ ] **Step 3:** commit `test(deploy): resposta longa atravessa os proxies`.

### Task 5: o guia do administrador

**Files:** Create `docs/servidor.md`; Modify `docs/GUI.md`, `docs/login.md`, `README.md`, `docs/GUIA.md`

- [ ] **Step 1: medir** — com a base média (`bench/gerar`), memória e CPU do contêiner em repouso, navegando e com um planejamento, 1 min cada; e o espaço de uma cópia. São os números do item 1.
- [ ] **Step 2:** escrever os dez itens do spec, nesta ordem, com os comandos do pacote. Kubernetes aparece como "na próxima entrega". Em "Quando algo dá errado", por sintoma: certificado recusado, porta ocupada, 403 de `Host`, volta ao login sem parar, resposta cortada, base sem permissão, servidor de pé e não pronto, cópia que não sai. Alertas sugeridos: sem base aberta por 5 min, cópia mais velha que dois intervalos, erros `interno`, modelo falhando.
- [ ] **Step 3: seguir o guia ao pé da letra** numa pasta vazia, do zero à primeira pessoa dentro e a um ensaio de restauração, colando só o que ele diz. Corrigir o que travar e anotar o tempo no PR.
- [ ] **Step 4:** mover de `docs/GUI.md` e `docs/login.md` o que é de operar o servidor, deixando o link; `npm run check-docs`; Expected: PASS.
- [ ] **Step 5:** commit `docs: guia do administrador do servidor`.

### Task 6: CI, lançamento e conferência final

- [ ] **Step 1:** em `workflows.test.mjs`: o job `compose` ("Exemplo com Docker Compose") constrói a imagem, monta o pacote e passa `ARCHLENS_IMAGE`; em `tag.yml`, `archlens-compose.tar.gz` vai ao release depois da imagem, e repetir o job não falha se ele já está lá. Expected: FAIL.
- [ ] **Step 2:** implementar; log de todos os serviços na falha; rodar; Expected: PASS.
- [ ] **Step 3:** critérios 1 e 7 do spec, com o teste que prova cada um.
- [ ] **Step 4:** `npm run ci`, `npm run gui:test` e os testes de `deploy/`; Expected: PASS. `CHANGELOG.md`, roadmap; "archlens-ask: sem impacto", "GUI: sem impacto". Commit `ci: testa o exemplo e o leva no lançamento`.
