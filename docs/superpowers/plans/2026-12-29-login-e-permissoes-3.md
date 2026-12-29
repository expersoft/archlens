# Login e permissões por base, ciclo 3 (limite por pessoa): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma pessoa não gasta sozinha a cota do modelo de linguagem: com login, `llm.dailyTokens` limita os tokens de cada uma por dia, e `usage.file` guarda o que cada chamada gastou.

**Architecture:** O provedor do modelo é embrulhado, por pedido, numa versão que mede (`ask/metered.ts`): toda chamada passa por ali, então perguntas e planejamento contam igual, mesmo os cancelados no meio. A contagem do dia fica num medidor em memória (`usage.ts`), que relê o arquivo ao subir. As rotas recusam quem já passou do teto; os agentes param entre rodadas, como já fazem com o teto por mensagem.

**Tech Stack:** Node ≥ 22.18 com TypeScript direto; React 18; `node:test`, vitest, playwright-core. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-28-login-e-permissoes-design.md` (ciclo 3)

## Global Constraints

- Linha v1: branch a partir de `origin/next`, um PR para a `next`.
- Conta para o teto: entrada que não veio do cache + gravada no cache + saída. A leitura do cache não conta e fica só no evento. A conta é igual nos dois provedores.
- Teto por pessoa (`org` + `id`), somando perguntas e planejamento em todas as bases. O dia vira à meia-noite UTC.
- Recusa no começo: 429, `E_GUI_QUOTA`. Durante o pedido: para entre rodadas e devolve o que já foi feito, com o rascunho.
- Sem login, ou sem `llm.dailyTokens`, nada muda: nem recusa, nem aviso na tela.
- O arquivo de uso nunca traz nome, email, pergunta, resposta nem conteúdo da base. Falha ao lê-lo ou escrevê-lo avisa e não impede o pedido.
- Textos em português; comentários do código em inglês, como os vizinhos. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`.

## Decisões deste plano

O spec não as fecha, ou elas o ajustam. Estão aqui para o dono conferir:

1. **O arquivo de uso só traz chamadas ao modelo.** O spec punha nele também gravações e logins, mas o ciclo 2 já os registra em `audit`. Repeti-los daria duas fontes para o mesmo fato.
2. **`llm.dailyTokens` e `usage` sem `auth` são erro de configuração,** como `access` e `audit`. Com `--no-auth`, são ignorados. `usage.file` sem teto é aceito: serve para medir antes de escolher o número.
3. **Pedido cancelado conta.** Quem fecha a página no meio de uma chamada já fez o provedor trabalhar, e o provedor não diz quanto. Conta-se a estimativa do que foi enviado. Sem isso, cancelar furaria o limite.
4. **A estimativa é de 1 token a cada 3 caracteres,** arredondada para cima. Em português e JSON ela tende a sobrar um pouco, e não a faltar.
5. **O teto por mensagem do Planejar (`plan.maxTokens`) passa a usar a mesma conta.** Hoje ele ignora a gravação no cache da Anthropic e conta inteira a entrada que a OpenAI leu do cache. Efeito: um pouco mais cedo na primeira, mais tarde na segunda.
6. **O teto pode ser ultrapassado por uma rodada** em cada pedido em curso, porque o gasto só se conhece depois da resposta.
7. **Quem atingiu o teto continua a navegar, editar na tela e aplicar o plano que já está final.** Só o que chama o modelo é recusado,
   e isso inclui responder às decisões que o assistente pergunta: um plano ainda aberto espera o dia seguinte, com o rascunho guardado.

## Review Focus

1. **`archlens serve --config … --llm …`:** a opção da linha de comando substitui o bloco `llm` do arquivo inteiro; o teto do arquivo tem de continuar valendo. (Tarefa 2)
2. **Arquivo de uso com linha cortada ou estragada,** por queda no meio da escrita: as outras linhas contam, e a próxima linha gravada não gruda na cortada. (Tarefa 2)
3. **Cancelar antes da resposta, repetidas vezes:** o gasto acumula e a pessoa chega ao teto. (Tarefa 3)
4. **Pedido que atravessa a meia-noite UTC:** cada chamada conta no dia em que terminou; quem estava bloqueado volta a poder perguntar sem reiniciar nada. (Tarefas 2 e 3)
5. **Atingir o teto no meio do planejamento:** o rascunho volta inteiro, pode ser aplicado, e a tela diz a hora local em que o limite volta. (Tarefas 3 e 4)

## Arquivos

| Arquivo | Papel |
|---|---|
| `apps/gui/server/ask/providers.ts` | A mesma conta nos dois provedores; uso ausente; gasto de chamada que falhou |
| `apps/gui/server/ask/metered.ts` (novo) | O provedor que mede cada chamada |
| `apps/gui/server/usage.ts` (novo) | O medidor: conta do dia, arquivo, teto |
| `apps/gui/server/config.ts` | `llm.dailyTokens`, `usage.file` e o aviso ao subir |
| `apps/gui/server/ask/agent.ts`, `plan/agent.ts` | Parar entre rodadas |
| `apps/gui/server/app.ts`, `plan/routes.ts` | Recusa, evento `done` e `/api/info` |
| `apps/gui/web/src/QuotaNotice.tsx` (novo), `api.ts`, `App.tsx`, `CallFooter.tsx`, `plan/PlanView.tsx` | O aviso na tela |

---

### Task 1: a mesma conta nos dois provedores

**Files:**
- Modify: `apps/gui/server/ask/providers.ts`, `apps/gui/server/ask/agent.ts`, `apps/gui/server/plan/agent.ts`, `apps/gui/server/app.ts` e `plan/routes.ts` (o zero inicial das métricas), `apps/gui/web/src/api.ts`, `apps/gui/web/src/CallFooter.tsx`
- Test: `apps/gui/server/providers.test.mjs`, `apps/gui/server/plan-agent.test.mjs`, `apps/gui/server/agent.test.mjs`, `apps/gui/web/src/CallFooter.test.tsx`

**Interfaces:**
- Produces (em `ask/providers.ts`):
  - `interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }`; `input` é só a entrada que não veio do cache nem foi gravada nele.
  - `NO_USAGE: Readonly<Usage>` (zeros), `addUsage(a: Usage, b?: Usage): Usage` (substitui as duas `sum` dos agentes) e `billed(u: Usage): number` = `input + cacheWrite + output`.
  - `Reply.usage` fica `undefined` quando o provedor não informa o uso.
  - Erro de chamada traz `spent?: Usage | 'unknown'`: o uso conhecido (recusa do modelo), `'unknown'` (cancelada ou sem resposta a tempo) ou nada (erro HTTP, sem conexão, cancelada antes de sair).

- [ ] **Step 1: testes que falham**
  - Anthropic com `{ input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 2, cache_creation_input_tokens: 40 }` → `{ input: 5, output: 3, cacheRead: 2, cacheWrite: 40 }`; `billed` = 48.
  - OpenAI com `{ prompt_tokens: 100, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 90 } }` → `{ input: 10, output: 4, cacheRead: 90, cacheWrite: 0 }`; com `cached_tokens` maior que `prompt_tokens`, `input` é 0, nunca negativo.
  - Resposta sem `usage`, com `usage: {}` ou com número que não é inteiro ≥ 0 nos campos principais → `reply.usage === undefined`.
  - Recusa do modelo com `usage` → `e.spent` igual ao uso; tempo esgotado e cancelamento depois do envio → `'unknown'`; HTTP 500, sem conexão e sinal já cancelado → `undefined`.
  - `runPlan` com `maxTokens: 1000` e uma rodada de `{ input: 100, output: 100, cacheRead: 5000, cacheWrite: 800 }` para com `teto de 1000 tokens por mensagem`, e `draft.usage.tokens` soma 1000.
  - `callText` com `{ input: 10, output: 5, cacheRead: 8, cacheWrite: 40 }` mostra `55 tokens (entrada 50, saída 5, cache 8)`; sem `cacheWrite` (conversa salva antes desta versão), o texto de hoje não muda.
- [ ] **Step 2:** `node --test apps/gui/server/{providers,agent,plan-agent}.test.mjs` e, em `apps/gui`, `npx vitest run web/src/CallFooter.test.tsx`. Esperado: FAIL só nos novos e nos que comparam o uso inteiro.
- [ ] **Step 3: implementar.** Na tela, `Usage.cacheWrite` é opcional, porque a conversa guardada no navegador pode não tê-lo. Quem não informa o uso soma zero nas métricas, como hoje.
- [ ] **Step 4:** o comando do passo 2 e `npm run typecheck`. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: a mesma conta de tokens nos dois provedores`.

### Task 2: o medidor e a configuração

**Files:**
- Create: `apps/gui/server/usage.ts`, `apps/gui/server/usage.test.mjs`
- Modify: `apps/gui/server/config.ts`
- Test: `apps/gui/server/auth-config.test.mjs`, `apps/gui/server/startup.test.mjs`

**Interfaces:**
- Consumes: `Usage`, `billed` (Tarefa 1); `User` (`auth/access.ts`).
- Produces:
  - `interface Quota { limit: number; used: number; resetAt: string }` (`resetAt`: a próxima meia-noite UTC, ISO).
  - `interface UsageCall { user: Pick<User, 'org' | 'id'>; base: string; kind: 'ask' | 'plan'; usage: Usage; estimated?: boolean }`.
  - `interface UsageMeter { record(call: UsageCall): void; quotaOf(user: Pick<User, 'org' | 'id'>): Quota | undefined }`; sem teto, `quotaOf` devolve `undefined`.
  - `createUsageMeter({ file?, dailyTokens?, now?, warn? }): Promise<UsageMeter>`.
  - `GuiConfig.usage?: { file?: string }` e `LlmConfig.dailyTokens?: number`.

- [ ] **Step 1: testes que falham**

`usage.test.mjs`, com relógio movido à mão:
```js
meter.record({ user: ANA, base: 'loja', kind: 'ask', usage: { input: 10, output: 5, cacheRead: 900, cacheWrite: 40 } });
assert.deepEqual(meter.quotaOf(ANA), { limit: 1000, used: 55, resetAt: '2026-12-30T00:00:00.000Z' });
assert.equal(meter.quotaOf(BIA).used, 0);
// a linha gravada
'{"at":"2026-12-29T10:00:00.000Z","org":"default","user":"u-ana","base":"loja","kind":"ask","input":10,"output":5,"cacheRead":900,"cacheWrite":40}'
```
  - Estimada: a linha termina com `"estimated":true`. Modo do arquivo 0600; a pasta é criada.
  - Mesma pessoa em outra base e em `plan` soma; duas pessoas com o mesmo `id` em `org` diferentes não somam.
  - Passou da meia-noite UTC: `used` volta a 0 e `resetAt` avança, sem reiniciar.
  - Releitura: um medidor novo sobre o mesmo arquivo dá o mesmo `used`; linhas de outros dias não contam.
  - Arquivo com `{"at":"2026-12-29T1` sem quebra no fim, linha vazia, `null`, `[]`, número negativo e número em texto: só as boas contam, nada lança, e depois de um `record` a última linha é JSON válido sozinha.
  - Pasta que é um arquivo: avisa uma vez, `used` continua contando em memória; arquivo que existe e não se lê: avisa e começa do zero.

`auth-config.test.mjs`: `dailyTokens` 0, 1.5, `'9'` e `-1` são recusados (`llm: dailyTokens deve ser um inteiro positivo`); `usage` com formato errado, como `audit`; `usage.file` relativo ao JSON; `dailyTokens` ou `usage` sem `auth` (ausente ou `false`) → `E_GUI_CONFIG` `… precisa do login: configure "auth"`; com `noAuth`, ambos somem; `loadConfig({ file, llm: { provider: 'anthropic' } })` com `dailyTokens: 500` no arquivo conserva 500.

`startup.test.mjs`: `dailyTokens` sem `usage.file` → `aviso: o limite por pessoa recomeça do zero quando o servidor reinicia; para guardar a conta, defina usage.file`. Com o arquivo, ou sem teto, nenhum aviso.

- [ ] **Step 2:** `node --test apps/gui/server/{usage,auth-config,startup,config}.test.mjs`. Esperado: FAIL só nos novos.
- [ ] **Step 3: implementar.** A releitura é por linha (`readline`), sem pôr o arquivo inteiro na memória. Se o último byte não é `\n`, a primeira linha gravada começa por `\n`. A conta guarda só o dia corrente. O aviso ao subir entra em `config.warnings`.
- [ ] **Step 4:** o comando do passo 2 e `npm run typecheck`. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: medidor de tokens por pessoa e por dia`.

### Task 3: medir, recusar e parar

**Files:**
- Create: `apps/gui/server/ask/metered.ts`, `apps/gui/server/quota.test.mjs`
- Modify: `apps/gui/server/ask/agent.ts`, `apps/gui/server/plan/agent.ts`, `apps/gui/server/app.ts`, `apps/gui/server/plan/routes.ts`
- Test: `apps/gui/server/agent.test.mjs`, `apps/gui/server/plan-agent.test.mjs`

**Interfaces:**
- Consumes: Tarefas 1 e 2.
- Produces:
  - `metered(provider: Provider, record: (usage: Usage, estimated: boolean) => void): Provider`; mesmo `name`, `model` e `tools`.
  - `estimatedTokens(chars: number): number` = `Math.ceil(chars / 3)`.
  - Opção `stop?: () => string | undefined` em `AskOptions` e `PlanRunOptions`: conferida antes de cada envio; o texto vira o `warning`.
  - `ServerOptions.usage?: UsageMeter` (testes); sem ela e com login, `startServer` cria o medidor antes de escutar.
  - 429: `{ error, code: 'E_GUI_QUOTA', quota }`; evento `done` e `GET /api/info` com `quota?: Quota`, ausente sem teto.

- [ ] **Step 1: testes que falham**
  - `metered`: uso informado passa como veio (`estimated: false`). Sem `usage`: estima pelo tamanho da conversa enviada (sistema, ferramentas, turnos anteriores e o novo) mais o da resposta, `estimated: true`. Erro com `spent` conhecido: registra-o; com `'unknown'`: estima só o enviado; sem `spent`: não registra. O erro chega igual a quem chamou.
  - Agentes: com `stop` devolvendo `limite de uso de hoje` a partir da segunda rodada, `runAsk` devolve a melhor visão obtida (ou `none`) e `runPlan` devolve o rascunho com o trabalho da primeira; nos dois, `provider.seen.length === 1` e o `warning` traz o texto.
  - `quota.test.mjs`, com `startWithLogin`, teto de 100 e provedor roteirizado:
    - Ana gasta 120 numa pergunta: a resposta chega, e `done.quota.used === 120`. A pergunta seguinte e `POST …/plan` dão 429 `E_GUI_QUOTA` em JSON, não em fluxo, com `quota.resetAt`; o provedor não é chamado. Bia continua perguntando.
    - Ana, já no teto: `plan/open`, `plan/edit` e `plan/apply` respondem 200.
    - Perguntar e fechar a conexão durante a chamada, com o provedor preso até o cancelamento: `used` sobe a cada vez, e a pessoa chega ao 429.
    - O relógio do medidor passa da meia-noite: Ana volta a perguntar.
    - Rodadas de planejamento que passam do teto na primeira: `result.draft` traz o que a ferramenta fez, `reply.warning` cita o limite, e a segunda chamada não acontece.
    - Pedido inválido (400), sem permissão (403) ou base alheia (404) vêm antes do 429 e não contam.
    - Sem login, ou com login e sem teto: `/api/info` e `done` não têm `quota`.
- [ ] **Step 2:** `node --test apps/gui/server/{quota,agent,plan-agent}.test.mjs`. Esperado: FAIL só nos novos.
- [ ] **Step 3: implementar.**
  - A conferência vem depois da validação do corpo e antes de esperar a base e de abrir o fluxo.
  - Mensagem do 429: `você atingiu o limite de uso de hoje (<limite> tokens); ele volta à meia-noite UTC`.
  - `stop` é `() => (quota && quota.used >= quota.limit ? 'limite de uso de hoje' : undefined)`, lido do medidor a cada rodada: outro pedido da mesma pessoa também conta.
  - O provedor medido é criado por pedido, com a pessoa do `WeakMap` da sessão. O servidor sem login usa o provedor direto.
- [ ] **Step 4:** o comando do passo 2, mais `node --test apps/gui/server/{ask,plan-routes,plan-limits,auth-access}.test.mjs` e `npm run typecheck`. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: limite de uso do modelo por pessoa`.

### Task 4: a tela

**Files:**
- Create: `apps/gui/web/src/QuotaNotice.tsx`, `apps/gui/web/src/QuotaNotice.test.tsx`
- Modify: `apps/gui/web/src/api.ts`, `apps/gui/web/src/App.tsx`, `apps/gui/web/src/plan/PlanView.tsx`, `apps/gui/web/src/styles.css`
- Test: `apps/gui/web/src/App.test.tsx`, `apps/gui/web/src/plan/PlanView.test.tsx`

**Interfaces:**
- Consumes: `quota` da Tarefa 3.
- Produces: `interface Quota` em `api.ts`; `quotaText(quota: Quota | undefined, now?: Date): string | null`; `<QuotaNotice quota />`; `PlanView` recebe `quota` e `onQuota(quota: Quota)`.

- [ ] **Step 1: testes que falham.** `quotaText`:
  - 79% → `null`; 80% → `Você já usou 80% do limite de hoje. Ele volta às 21:00.` (hora local de `resetAt`, calculada no teste para valer em qualquer fuso; a porcentagem arredondada para baixo);
  - 100% ou mais → `Você atingiu o limite de hoje. Ele volta às 21:00.`;
  - `resetAt` já passou, ou sem `quota` → `null`.

  `App`: o aviso (`role="status"`) aparece na conversa quando `/api/info` já traz 85%; aparece depois de um `done` com 85%; um 429 mostra a mensagem do servidor na pergunta e o aviso de limite atingido. `PlanView`: idem no chat, e a mensagem recusada não apaga o rascunho nem trava o **Aplicar**. Uma resposta a decisão recusada com 429 volta a ficar
  sem resposta, com as opções de novo clicáveis: hoje a tela a marca como respondida antes de o servidor aceitar.
- [ ] **Step 2:** em `apps/gui`, `npx vitest run web/src/QuotaNotice.test.tsx web/src/App.test.tsx web/src/plan/PlanView.test.tsx`. Esperado: FAIL só nos novos.
- [ ] **Step 3: implementar.** O estado fica no `App`, um para as duas conversas, alimentado por `/api/info`, pelo `done` e por `ApiError.extra.quota`. A caixa de pergunta continua ligada: quem decide é o servidor. O aviso usa o estilo `warn` que já existe.
- [ ] **Step 4:** o comando do passo 2 e `npm --prefix apps/gui run test:web`. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: aviso de quanto resta do limite do dia`.

### Task 5: documentação e ponta a ponta

**Files:**
- Modify: `docs/login.md`, `docs/GUI.md`, `docs/modelo-de-ameacas.md`, `CHANGELOG.md`, `README.md`, `docs/superpowers/roadmap.md`, `apps/gui/e2e/login.test.mjs`

- [ ] **Step 1: e2e que falha sem a tela.** Servidor com `dailyTokens` baixo: a editora pergunta, vê o aviso de limite atingido, a pergunta seguinte mostra a recusa, e outra pessoa pergunta normalmente. Rodar com `node --test apps/gui/e2e/login.test.mjs`, depois do build. Esperado: PASS.
- [ ] **Step 2: textos.**
  - `docs/login.md`, seção nova "Limite por pessoa": `llm.dailyTokens`, `usage.file`, o que conta, o que acontece ao atingir, a hora em que volta, o formato da linha (sem nome: `user` é o identificador do provedor, o mesmo `id` do registro), como medir antes de escolher o teto, e os limites do mecanismo (uma rodada a mais por pedido; estimativa; uma conta por processo; sem `usage.file`, zera ao reiniciar).
  - `docs/GUI.md`: `dailyTokens` no bloco `llm`; `maxTokens` com a conta nova.
  - `docs/modelo-de-ameacas.md`: uma barreira nova em "Pessoa → base", com `quota.test.mjs` como prova; o risco 7 passa a dizer que, sem `dailyTokens`, não há limite por pessoa.
  - `CHANGELOG.md`: "Adicionado" (limite e medição) e "Mudado" (a conta de `plan.maxTokens`).
  - Roadmap: P06 com o ciclo 3 pronto para revisão.
- [ ] **Step 3:** `npm run check-docs` e `npm run check-ask`. Esperado: PASS. archlens-ask: sem impacto esperado, porque nada muda na consulta.
- [ ] **Step 4:** commit `Documentação do limite por pessoa; e2e`.

---

## Impacto

- **archlens-ask:** nenhum. A mudança fica no servidor e na tela da GUI.
- **GUI:** servidor, conversa e chat do Planejar. A ponte com o diagrama, o iframe e `viewData` não mudam.
- **CLI:** só o aviso novo do `serve`. Nenhuma opção nova.
- **Formato da base:** nenhum. A 0.x não é afetada.

## Verificação final

`npm run ci`, `npm run gui:test` e `npm --prefix apps/gui run test:e2e`. Depois, a revisão independente da branch inteira.
