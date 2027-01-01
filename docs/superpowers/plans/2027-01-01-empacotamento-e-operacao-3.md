# Empacotamento e operação, entrega 3 (Kubernetes e login): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Instalar o archlens em EKS, AKS ou on-premises com um chart Helm, e acertar o login com Cognito, Entra ID, Okta ou Keycloak antes de abrir para o time.

**Architecture:** Um chart com uma cópia do servidor, cuja configuração é o próprio `archlens-gui.json` escrito nos valores. Os três ambientes são arquivos de valores. Um comando novo, `login-check`, confere o login sem entrar.

**Tech Stack:** a imagem da entrega 1, Helm 4 (chart `apiVersion: v2`, que o Helm 3 também lê), `kubeconform` e `kind` só no CI.

**Spec:** `docs/superpowers/specs/2027-01-01-empacotamento-e-operacao-design.md` (seção "Entrega 3")

**O que muda para quem usa:** nada na tela.

## Global Constraints

- Branch a partir de `origin/next` com as entregas 1 e 2; um PR para a `next`.
- `replicas: 1` e `Recreate` fixos, fora dos valores.
- O chart só **cita** segredos que já existem; não há valor de segredo nem segredo padrão.
- Perfil `restricted` do Kubernetes; sem token da API do Kubernetes no pod; **120 s** para encerrar.
- Volumes ficam quando o chart é desinstalado.
- `login-check` nunca mostra um segredo nem entra no provedor.
- Anotação ou classe de fornecedor leva a data em que a documentação foi lida.

## Decisões deste plano

1. **O kind não sobe no ambiente de desenvolvimento** (verificado: o `kubeadm` falha). O chart é conferido aqui por `helm template`, `helm lint` e esquemas; a instalação de verdade, só no CI.
2. **`config` é um objeto livre, passado inteiro ao archlens,** que já valida e explica cada erro. O esquema do chart confere só o que é do chart e recusa em `config` o que ele mesmo define (`port`, `host`, `internal`, `log`).
3. **Os segredos entram como variáveis de ambiente** (`envFrom`), com os nomes que a configuração cita.
4. **O `HTTPRoute` sai sem limite de tempo total** (`request: 0s`): planejar pode levar 10 minutos. O que protege é o tempo parado.

## Review Focus

1. **Instalar sem o `Secret`, ou com uma chave faltando:** o erro diz o nome do que falta, no `helm install` ou no log, sem reinício mudo. (Tarefas 4 e 6)
2. **Mudar a configuração com `helm upgrade`:** o pod reinicia e a base continua; mudança que não sobe não perde dados. (Tarefas 4 e 6)
3. **Volume criado com dono `root`:** o usuário 10001 consegue gravar. (Tarefas 4 e 6)
4. **Emissor com barra no fim, de outro locatário ou fora do ar:** `login-check` diz qual dos três. (Tarefa 2)
5. **Pessoa que entra e não vê base nenhuma:** o log distingue "nenhum grupo veio" de "vieram, mas não são os do `access`". (Tarefa 1)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/auth/{issuer,routes}.ts` | O porquê de quem entrou sem acesso |
| `apps/gui/server/auth/check.ts`, `scripts/lib/cli/commands/login-check.ts` (novos) | `login-check` |
| `deploy/login/{cognito,entra,okta,keycloak}.json` (novos) | Blocos prontos |
| `deploy/helm/archlens/**` (novo) | O chart, com `examples/values-{eks,aks,onprem}.yaml` |
| `deploy/tests/{chart,kind}.test.mjs` (novos) | Provas |
| `docs/{servidor,login,modelo-de-ameacas}.md`, `.github/workflows/{ci,tag}.yml` | Guia e distribuição |

---

### Task 1: por que a pessoa entrou e não vê nada

**Files:** Modify `auth/issuer.ts`, `auth/routes.ts`, `auth/access.ts`; Test: `auth-issuer.test.mjs`, `auth-routes.test.mjs`

**Interfaces — Produces:**

```ts
// access.ts — whether any base of `ids` opens for `user`
export function opensAny(a: Authorizer, user: User, ids: string[]): boolean;
// issuer.ts — finish() gives this back
export interface Entered { user: User; /** Of the token, before the ones nobody names are dropped. */ groups: { count: number; claim: 'presente' | 'ausente' | 'incompleta' } }
```

- [ ] **Step 1: testes** — token sem a declaração, com ela vazia, com três grupos desconhecidos, com a forma incompleta do Entra, e com texto no lugar de lista: uma linha de aviso `event: 'login-no-access'` com `id`, `groups` e `claim`, e **nenhum nome de grupo**. Quem abre ao menos uma base não gera a linha, `"*"` incluído. A sessão e a tela não mudam.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar; rodar; Expected: PASS.
- [ ] **Step 4:** commit `feat(gui): o log diz quantos grupos vieram de quem ficou sem acesso`.

### Task 2: `archlens login-check`

**Files:** Create `auth/check.ts`, `commands/login-check.ts`, `auth-check.test.mjs`; Modify `auth/issuer.ts` (`probe`), `index.ts`, `commands/index.ts`, `help.ts`, `docs/cli.md`, `tests/cli-commands.test.mjs`

**Interfaces — Produces:**

```ts
export interface LoginCheck { ok: boolean; /** What was checked, for people; what to do when it is not ok. */ text: string; warn?: true }
export function checkLogin(file: string): Promise<LoginCheck[]>;
// Issuer: the metadata of the discovery, or why not
probe(): Promise<{ issuer: string; claims?: string[]; scopes?: string[] } | { failure: 'indisponivel' | 'outro-emissor' | 'invalido'; detail: string }>;
```

- [ ] **Step 1: testes** com o emissor de teste (`test-issuer.ts`) — tudo certo: código 0, e a saída mostra `<publicUrl>/auth/callback`. Cada problema, código 1 e uma linha própria: configuração inválida (a mensagem do `loadConfig`), variável ausente, emissor fora do ar, `issuer` com barra a mais ou de outro locatário (mostra o esperado e o recebido), base sem ninguém no `access`. Sem bloco `auth`: explica e sai com 1. Aviso, sem falhar, quando o provedor publica escopos ou declarações e o pedido não está lá. Em nenhum caso o segredo ou a chave da sessão aparecem na saída; prova com valores reconhecíveis.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar; `npm run cli-doc`; rodar; Expected: PASS.
- [ ] **Step 4:** no exemplo do Compose da entrega 2, `docker compose exec archlens … login-check` dá 0; acrescentar a `compose.test.mjs`.
- [ ] **Step 5:** commit `feat(cli): login-check confere o login sem entrar`.

### Task 3: um arquivo por provedor

**Files:** Create `deploy/login/*.json`; Modify `docs/login.md`; Test: `auth-config.test.mjs`

- [ ] **Step 1: testes** — cada arquivo, com os campos `<…>` trocados por valores plausíveis, passa pelo `loadConfig`; antes da troca, falha; `groupsClaim` é `roles` no Entra e `cognito:groups` no Cognito, com `logoutUrl`; Okta pede o escopo `groups`; nenhum traz segredo, só os nomes `ARCHLENS_CLIENT_SECRET` e `ARCHLENS_SESSION_KEY`.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** escrever, relendo a documentação atual de cada provedor (a data vai em `docs/login.md`, porque JSON não tem comentário). O `docs/login.md` aponta para o arquivo, ganha o passo `login-check` e separa: Keycloak testado no CI; Cognito, Entra e Okta "escrito pela documentação, não testado".
- [ ] **Step 4:** rodar e `npm run check-docs`; Expected: PASS.
- [ ] **Step 5:** commit `feat(deploy): configuração pronta por provedor de login`.

### Task 4: o chart

**Files:** Create `deploy/helm/archlens/{Chart.yaml,values.yaml,values.schema.json,.helmignore}`, `templates/{_helpers.tpl,configmap,deployment,service,service-internal,pvc,serviceaccount,servicemonitor,NOTES.txt}`, `deploy/tests/chart.test.mjs`

**Interfaces — Produces (valores):**

```yaml
image: { repository: ghcr.io/expersoft/archlens, tag: "", pullPolicy: IfNotPresent, pullSecrets: [] }   # tag "": appVersion
config: {}                       # archlens-gui.json; bases em /data/<id>/architecture
existingSecret: ""               # vira variáveis de ambiente
extraCa: { configMap: "", key: ca.crt }
data:    { size: 5Gi, storageClass: "", existingClaim: "" }
backups: { enabled: true, size: 10Gi, storageClass: "", existingClaim: "" }
tmpSize: 2Gi
ingress: { enabled: false, className: "", host: "", annotations: {}, tls: [] }
gateway: { enabled: false, parentRefs: [], host: "" }
serviceMonitor: { enabled: false, labels: {}, interval: 30s }
resources: {}                    # padrão medido na entrega 2
nodeSelector: {} ; tolerations: [] ; affinity: {} ; podAnnotations: {} ; extraEnv: []
```

- [ ] **Step 1: testes** com `helm template` (sem `helm`, pulam; no CI é obrigatório) — uma cópia e `Recreate`, mesmo com `--set replicaCount=3` (recusado pelo esquema); usuário e grupo 10001, `fsGroup` 10001 com `OnRootMismatch`, raiz só para leitura, `RuntimeDefault`, sem capacidades, `automountServiceAccountToken: false`; `terminationGracePeriodSeconds: 120`; início com até 5 min, vida em `/healthz` e prontidão em `/readyz`, as três na porta interna; a interna só no `Service` próprio; volumes com `helm.sh/resource-policy: keep`; mudar `config` muda a anotação de soma, e mudar outra coisa não.
  Recusas, cada uma com o campo na mensagem: `config.bases` vazio; `config.port`; `auth` sem `existingSecret`; `ingress` e `gateway` juntos; campo desconhecido. `config` com um campo que pareça segredo (`clientSecret`, `sessionKey`, `apiKey`): recusado, com o nome do campo certo.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** implementar. `/config` do `ConfigMap`, `/tmp` em `emptyDir` com limite. `NOTES.txt`: endereço, `login-check` por `kubectl exec` e como restaurar.
- [ ] **Step 4:** rodar, `helm lint --strict` e `kubeconform -strict`; Expected: PASS.
- [ ] **Step 5:** commit `feat(deploy): chart Helm do servidor`.

### Task 5: entrada HTTPS e os três ambientes

**Files:** Create `templates/{ingress,httproute}.yaml`, `examples/values-{eks,aks,onprem}.yaml`; Modify `chart.test.mjs`

- [ ] **Step 1: testes** — cada exemplo, com os campos `<…>` trocados, gera manifestos válidos; **EKS:** `Ingress` da classe do ALB, certificado do ACM, `idle_timeout.timeout_seconds=120`, destino `ip`, verificação em `/readyz` na 9464, disco `gp3`; **AKS:** `HTTPRoute` com `timeouts.request: 0s` e o `Gateway` citado, disco gerenciado; **on-premises:** `Ingress` com classe, `cert-manager` e autoridade da empresa. Nenhum usa o Ingress NGINX aposentado. Cada um serve um login diferente: Cognito, Entra, e Keycloak ou Okta.
- [ ] **Step 2:** rodar; Expected: FAIL.
- [ ] **Step 3:** reler a documentação atual do AWS Load Balancer Controller, do EKS Auto Mode, da Gateway API no AKS e do `cert-manager`; escrever com a data da leitura no topo de cada arquivo e o que precisa existir antes no cluster.
- [ ] **Step 4:** rodar; Expected: PASS.
- [ ] **Step 5:** commit `feat(deploy): valores para EKS, AKS e on-premises`.

### Task 6: num Kubernetes de verdade, no CI

**Files:** Create `deploy/tests/kind.test.mjs`; Modify `ci.yml`, `tests/workflows.test.mjs`

- [ ] **Step 1: testes** — num `kind` com a imagem do PR carregada, no espaço com `pod-security.kubernetes.io/enforce: restricted`:
  1. `helm install --wait` com `create: json` e sem login (`auth: false`); uma visão responde por `port-forward`; um elemento é aplicado.
  2. `helm upgrade` mudando o nome da base: novo pod, elemento no lugar.
  3. Base corrompida por `kubectl exec`: o pod fica `Running`, não pronto, sem reinícios; `restore --replace` o devolve.
  4. Com login e sem o `Secret`: o evento do pod diz o nome dele; com o `Secret` sem uma chave, o log diz a variável.
  5. Apagar o pod durante uma gravação: a base abre.
  6. `helm uninstall` e `install`: os volumes e o elemento continuam.
  7. `/metrics` pelo `Service` interno, e nada na porta pública.
- [ ] **Step 2:** job `kubernetes` ("Chart no Kubernetes (kind)") com versões fixas de `helm`, `kind` e da imagem do nó, conferidas por soma; log e eventos na falha; `workflows.test.mjs` garante que os testes não se pulam.
- [ ] **Step 3:** enviar a branch; Expected: o job falha ou passa pelo motivo certo, lido no log. Corrigir até PASS.
- [ ] **Step 4:** commit `ci: instala o chart num Kubernetes local`.

### Task 7: distribuir, documentar e conferir

- [ ] **Step 1:** `tag.yml`: `helm package --version <v> --app-version <v>` e envio a `oci://ghcr.io/expersoft/charts`, depois da imagem; teste em `workflows.test.mjs` primeiro. O `Chart.yaml` do repositório acompanha o `package.json` (`release.mjs`, e uma trava nos derivados).
- [ ] **Step 2:** `docs/servidor.md`: instalar com Helm, trazer uma base (`kubectl cp` e `restore`), atualizar e voltar, e os três ambientes, com "não testado" no EKS e no AKS; `docs/modelo-de-ameacas.md`; `CONTRIBUTING.md` (o pacote do chart também precisa ser tornado público uma vez).
- [ ] **Step 3:** critérios 4, 5 e 10 do spec; o 10 vira uma lista curta de passos para o dono: `login-check`, entrar com uma pessoa de cada papel, ver uma visão, aplicar e sair.
- [ ] **Step 4:** `npm run ci`, `npm run gui:test`, e2e e os testes de `deploy/`; Expected: PASS. `CHANGELOG.md`, roadmap (P08-A concluído). "archlens-ask: sem impacto"; GUI: servidor. Commit `docs: Kubernetes e login por provedor`.
