# Login e permissões por base, ciclo 2 (quem gravou): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada gravação diz quem a fez, no histórico da base, no commit do gbrain e num registro do servidor; e ficam prontos os três itens adiados do ciclo 1.

**Architecture:** O autor é uma opção de `apply` no núcleo, carimbada na rodada no momento de gravar: não faz parte do plano nem do `opsHash` que a pessoa confirma. A GUI o tira da sessão, no servidor, e o manda ao worker da base. O registro é uma peça à parte (`auth/audit.ts`), chamada pelas rotas de login, pela conferência de permissão e pelas três rotas que gravam.

**Tech Stack:** Node ≥ 22.18 com TypeScript direto; React 18; `node:test`, vitest, playwright-core. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-28-login-e-permissoes-design.md` (ciclo 2)

## Global Constraints

- Linha v1: branch a partir de `origin/next`, um PR para a `next`.
- Na base entra só o **nome**, no campo opcional `author` da rodada. O email nunca entra na base; só vai para o autor do commit do gbrain em modo git.
- O autor vem sempre da sessão (GUI) ou de `--author` (CLI). `author` vindo do pedido, do delta ou de um plano editado à mão é descartado.
- Rodada sem autor não muda de aparência em lugar nenhum. Sem `auth`, a GUI e a CLI gravam e respondem como hoje.
- O registro nunca traz token, cookie, pergunta, email nem conteúdo da base. Falha ao escrevê-lo avisa e não impede o pedido.
- Campo novo nunca no topo do `model.json`. `scripts/lib/formats.ts` e `schemas/` saem de `npm run schemas`.
- Textos em português; comentários do código em inglês, como os vizinhos. Sem `any` nem `@ts-*`.
- Antes do PR: `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`.

## Decisões deste plano

O spec não as fecha. Estão aqui para o dono conferir:

1. **Nome que é um email.** O Entra ID costuma mandar o email como nome de usuário. Se o nome inteiro for um email, a base recebe só o que vem antes do `@`.
2. **`--author "Nome <email>"` é recusado,** com a dica de passar só o nome. O hábito vem do git, e gravaria o email na base.
3. **O registro existe só com login.** `audit` sem `auth` é erro de configuração, como `access`. Com `--no-auth`, é ignorado.
4. **Repetição.** Acesso negado e login recusado iguais, no mesmo minuto, viram uma linha: uma aba esquecida não enche o disco.
5. **`ARCHITECTURE.md`:** a coluna "Autor" só aparece quando alguma das rodadas mostradas tem autor.

## Review Focus

1. **Nome com quebra de linha, controle ou marca de direção de texto,** ou enorme: vira uma linha de até 120 caracteres e não quebra página, tabela nem commit. (Tarefa 1)
2. **`author` que não é texto,** numa base editada à mão: a rodada aparece como se não tivesse autor; nada quebra. (Tarefa 2)
3. **Gbrain MCP em vários passos:** o autor dado no primeiro `apply` chega à rodada depois do read-check, dos recibos e de um `--resume`. (Tarefa 3)
4. **Navegador que fecha no meio da gravação:** a gravação que terminou entra no registro mesmo sem ninguém para receber a resposta. (Tarefa 6)
5. **Disco cheio ou pasta sem permissão para o registro:** a gravação e o login funcionam, e o terminal avisa uma vez, não a cada pedido. (Tarefa 5)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/author.ts` (novo) | O tipo `Author` e a limpeza do nome |
| `scripts/lib/api.ts`, `apply-flow.ts`, `store/contract.ts`, `store/gbrain-git.ts` | Levar o autor até a rodada e o commit |
| `scripts/lib/doc.ts`, `query-md.ts`, `store/gbrain-layout.ts`, `apps/gui/web/src/Details.tsx` | Mostrar |
| `scripts/lib/cli/commands/apply.ts`, `merge.ts`, `apply-flow.ts` | `--author` |
| `apps/gui/server/auth/access.ts` | `authorOf(user)` |
| `apps/gui/server/auth/audit.ts` (novo) | O registro |
| `apps/gui/server/startup.ts` (novo) | O que se diz ao subir, igual na CLI e no servidor direto |

---

### Task 1: o autor na rodada e no commit

**Files:**
- Create: `scripts/lib/author.ts`, `tests/author.test.mjs`
- Modify: `scripts/gen-schemas.mjs`, `schemas/` e `scripts/lib/formats.ts` (gerados), `scripts/lib/api.ts`, `scripts/lib/apply-flow.ts`, `scripts/lib/store/contract.ts`, `scripts/lib/store/gbrain-git.ts`
- Test: `tests/contract-suite.mjs`, `tests/gbrain-git.test.mjs`, `tests/apply-flow.test.mjs`

**Interfaces:**
- Produces:
  - `interface Author { name: string; email?: string }`
  - `authorName(text: unknown): string | null`: uma linha, até 120 caracteres; `null` se não for texto ou ficar vazio.
  - `apply(store, plan, { readCheck?, author?: Author })`; `applyAndDocument(store, plan, { onStep?, author? })`; `writeNotes(store, notes, { author? })`.
  - `ApplyOptions.author?: Author` no contrato dos conectores; só o gbrain em modo git o lê.
  - `RawChangelogEntry.author?: string`.

- [ ] **Step 1: testes que falham**

`tests/author.test.mjs`:
```js
test('authorName: uma linha, sem controle nem marca de direção, até 120 caracteres', () => {
  assert.equal(authorName('  Ana\n\tSouza\u202e '), 'Ana Souza');
  assert.equal(authorName('é'.repeat(300)), 'é'.repeat(120));
  for (const v of ['', ' \n ', null, undefined, 7, {}]) assert.equal(authorName(v), null);
});
```
Em `contract-suite.mjs`, para todo conector que grava:
```js
await apply(store, await yesPlan(store, 'com autor', ops), { author: { name: 'Ana\nSouza', email: 'ana@exemplo.com' } });
assert.equal((await store.history()).at(-1).author, 'Ana Souza');
assert.doesNotMatch(JSON.stringify(await store.read()), /ana@exemplo/);
```
e um segundo teste: um plano com `author: 'Outra'` posto à mão em `plan.entry` e no `entry` do op `appendHistory`, aplicado sem opção, deixa a rodada **sem** a chave `author`.

`gbrain-git.test.mjs`: com `{ name, email }`, `git log -1 --format='%an|%ae|%cn'` dá `Ana Souza|ana@exemplo.com|<identidade do clone>`; sem `email`, autor e gravador são os do clone, e a rodada ainda traz o nome; com `email: 'a\0b'` ou `'<>'`, idem (nunca erro). `writeNotes` com autor também muda o autor do commit, e nenhuma rodada nasce.

- [ ] **Step 2:** `node --test tests/author.test.mjs tests/store-contract.test.mjs tests/gbrain-git.test.mjs tests/apply-flow.test.mjs`. Esperado: FAIL só nos testes novos.
- [ ] **Step 3: implementar.**
  - `authorName`: `\p{Cc}`, U+2028–2029, U+202A–202E e U+2066–2069 viram espaço; espaços seguidos viram um; corte por caractere (`Array.from`), não por unidade UTF-16.
  - Formato: `author: { ...str, description: 'who made the change (a name, never an email)' }` em `changelogEntry`, no `gen-schemas.mjs`; depois `npm run schemas`.
  - `api.ts`: `signed(plan: FinalPlan, author?: Author): FinalPlan` tira `author` de `plan.entry` e do op `appendHistory` e põe `authorName(author?.name)` quando houver. Chamada antes de qualquer uso de `plan.ops`; o plano **assinado** é o que vai também em `ApplyOptions.plan`, porque o journal do MCP grava a partir dele.
  - `gbrain-git.ts`: `commitTree` recebe `author`; com nome e email válidos (sem `<`, `>`, controle ou espaço no email), passa `GIT_AUTHOR_NAME` e `GIT_AUTHOR_EMAIL` no ambiente do `commit-tree`. O gravador continua vindo da configuração do git.
- [ ] **Step 4:** o comando do passo 2 e `npm run check-schemas`. Esperado: PASS.
- [ ] **Step 5:** commit `Núcleo: autor opcional na rodada e no commit do gbrain`.

### Task 2: onde o autor aparece

**Files:**
- Modify: `scripts/lib/doc.ts`, `scripts/lib/query-md.ts`, `scripts/lib/store/gbrain-layout.ts`, `apps/gui/web/src/api.ts`, `apps/gui/web/src/Details.tsx`
- Test: `tests/doc.test.mjs`, `tests/query-md.test.mjs`, `tests/gbrain-layout.test.mjs`, `apps/gui/web/src/Details.test.tsx`

**Interfaces:**
- Consumes: `authorName` e `RawChangelogEntry.author` da Tarefa 1.
- Produces: `rounds[].author?: string` no cartão do elemento (ausente, e não `null`, quando não há).

- [ ] **Step 1: testes que falham.** Com uma rodada de "Ana Souza" e outra sem autor:
  - Cartão em markdown: `- 2026-10-02-01 (2026-10-02): Novo canal — por Ana Souza [adicionado]`; a outra linha fica como hoje.
  - `ARCHITECTURE.md`: cabeçalho `| Data | Autor | Fonte | Resumo | Mudanças | Decisões |`, com `—` na rodada sem autor. Sem autor em nenhuma das dez mostradas, a saída é idêntica à de hoje, byte a byte.
  - `changelog.md` do gbrain: `- **2026-10-02-01** (2026-10-02): Novo canal — por Ana Souza — adicionados: …`; a página lida de volta devolve a mesma rodada.
  - Tela: "por Ana Souza" depois do resumo, em `span.muted`; a rodada sem autor não ganha elemento nenhum.
  - Nos quatro lugares, `author: 7` e `author: ''` aparecem como rodada sem autor.
- [ ] **Step 2:** rodar os quatro arquivos. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar,** sempre por `authorName(e.author)`.
- [ ] **Step 4:** os mesmos testes. Esperado: PASS. `npm run same-output -- --only views` não acusa diferença nos exemplos (nenhum tem autor).
- [ ] **Step 5:** commit `Mostra o autor da rodada no cartão, no documento e no gbrain`.

### Task 3: `--author` na CLI e a compatibilidade com a 0.x

**Files:**
- Modify: `scripts/lib/cli/args.ts` (`Option`), `scripts/lib/cli/apply-flow.ts`, `scripts/lib/cli/commands/apply.ts`, `scripts/lib/cli/commands/merge.ts`, `scripts/lib/cli/help.ts`, `docs/cli.md` (gerado), `scripts/compat-v0.mjs`
- Test: `tests/cli.test.mjs`, `tests/gbrain-mcp.test.mjs`, `tests/compat-v0.test.mjs`

**Interfaces:**
- Consumes: `apply(..., { author })` e `applyAndDocument(..., { author })` da Tarefa 1.
- Produces: `authorArg(args: Args): Author | undefined` em `cli/apply-flow.ts`; `applyCommand(store, plan, names, author?)`.

- [ ] **Step 1: testes que falham.**
  - `apply <base> plano.json --author "Ana Souza"` e `merge <base> --apply plano.json --author "Ana Souza"` gravam a rodada com o autor; sem a opção, sem a chave.
  - Saem com código 1 e sem gravar: `--author` sem valor, `--author " "` (`--author pede um nome`) e `--author "Ana <ana@exemplo.com>"` ou `--author ana@exemplo.com` (`--author leva só o nome, sem o email: ele ficaria gravado na base`).
  - `--author` com `--receipts`, `--resume` ou `--undo` é recusado: `--author vale ao gravar o plano; este apply já tem o seu`.
  - MCP: `apply --author` pede o read-check, e o comando sugerido traz `--author "Ana Souza"`; com a resposta e os recibos, a rodada tem o autor. O mesmo passando por um `--resume`.
  - Compatibilidade: `checkCompat` grava com `--author` do lado da v1; antes de a 0.x escrever, `changelog.json` tem `author: 'Equipe de Arquitetura'`; depois, `lost` é vazio.
- [ ] **Step 2:** `node --test tests/cli.test.mjs tests/gbrain-mcp.test.mjs tests/compat-v0.test.mjs`. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar.** `authorArg` valida antes de abrir a base. Em `compat-v0.mjs`, só a escrita da linha `v1` leva `--author`: a 0.x não conhece a opção. Ajuda do `apply` e do `merge`: `--author "Nome"   grava na rodada quem fez a mudança (só o nome)`; depois `npm run cli-doc`.
- [ ] **Step 4:** os mesmos testes, `npm run check-cli-doc`, e contra a 0.x de verdade: `git worktree add <scratch>/v0 origin/develop-v2 && node scripts/compat-v0.mjs --v0 <scratch>/v0`. Esperado: PASS e `✓ a 0.x lê e preserva a base gravada pela v1`.
- [ ] **Step 5:** commit `CLI: --author em apply e merge --apply`.

### Task 4: a GUI grava em nome de quem entrou

**Files:**
- Modify: `apps/gui/server/auth/access.ts`, `apps/gui/server/app.ts`, `apps/gui/server/plan/routes.ts`, `apps/gui/server/plan/jobs.ts`, `scripts/lib/index.ts`, `tests/core-boundary.test.mjs`
- Test: `apps/gui/server/auth-access.test.mjs`, `apps/gui/server/plan-jobs.test.mjs`, `apps/gui/server/auth-routes.test.mjs`

**Interfaces:**
- Consumes: `Author`, `authorName` da Tarefa 1, exportados por `scripts/lib/index.ts`.
- Produces: `authorOf(user: User): Author | undefined`; `ServerHelpers.userOf(req: IncomingMessage): User | undefined`; os trabalhos `apply` e `writeNotes` do worker aceitam `author?: Author`.

- [ ] **Step 1: testes que falham.**
```js
assert.deepEqual(authorOf(user({ name: 'Ana Souza', email: 'ana@exemplo.com' })), { name: 'Ana Souza', email: 'ana@exemplo.com' });
assert.equal(authorOf(user({ name: 'ana.souza@exemplo.com' })).name, 'ana.souza');
assert.equal(authorOf(user({ name: '\n', id: 'u-1' })).name, 'u-1');
```
  - Com `startWithLogin`, uma editora aplica um plano: a última rodada de `changelog.json` tem o nome dela e o arquivo não tem o email. O mesmo pedido com `author: 'Outra'` no corpo, no rascunho e no delta grava o nome da sessão.
  - Duas pessoas gravando em seguida pela mesma base: cada rodada com o seu nome.
  - O `opsHash` do plano é o mesmo para duas pessoas.
  - Sem login, `apply` grava rodada sem a chave `author`.
- [ ] **Step 2:** rodar os três arquivos. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar.** `authorOf`: se o nome limpo casar `/^\S+@\S+$/`, fica o que vem antes do primeiro `@`; vazio, tenta o `id` pela mesma regra; nada, `undefined`. O autor entra no trabalho **depois** da conferência do `confirm`, direto em `applyAndDocument`.
- [ ] **Step 4:** os mesmos testes e `node --test tests/core-boundary.test.mjs`. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: a gravação leva o nome de quem entrou`.

### Task 5: o registro do servidor

**Files:**
- Create: `apps/gui/server/auth/audit.ts`, `apps/gui/server/auth-audit.test.mjs`
- Modify: `apps/gui/server/config.ts`
- Test: `apps/gui/server/auth-config.test.mjs`

**Interfaces:**
- Produces:
```ts
export type AuditEvent = 'login' | 'login-refused' | 'logout' | 'denied' | 'write';
export interface AuditEntry { event: AuditEvent; user?: User; base?: string; action?: string; result: string; round?: string; commit?: string }
export interface Audit { record(entry: AuditEntry): void }
export function createAudit(opts?: { file?: string; now?: () => Date; out?: (line: string) => void; warn?: (line: string) => void }): Audit;
```
  - Linha gravada, nesta ordem e sem as chaves ausentes: `{"at","event","id","name","base","action","result","round","commit"}`; `at` em ISO 8601.
  - `GuiConfig.audit?: { file?: string }`, com `file` relativo à pasta do JSON.

- [ ] **Step 1: testes que falham.**
  - Com `file`, uma linha JSON por chamada; a pasta que falta é criada; o arquivo nasce com modo `0600`. Sem `file`, a mesma linha vai para `out` (padrão: `console.log`).
  - `user` com `email` e `groups`: a linha traz só `id` e `name`. Nome com `\n` continua uma linha.
  - `denied` e `login-refused` iguais, com menos de 60 s entre eles, dão uma linha; aos 60 s, outra. `write` e `login` repetidos nunca são omitidos.
  - `file` numa pasta que não pode ser criada: `record` não lança; `warn` é chamado uma vez em três falhas seguidas, e de novo se voltar a falhar depois de uma escrita boa.
  - Configuração: `audit` sem `auth` dá `E_GUI_CONFIG` com `audit precisa do login: configure "auth"`; `audit: []` e `audit: { file: 7 }`, `E_GUI_CONFIG`; com `--no-auth`, é ignorado.
- [ ] **Step 2:** `node --test apps/gui/server/auth-audit.test.mjs apps/gui/server/auth-config.test.mjs`. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar** (`appendFileSync`, como a telemetria). O mapa de repetição guarda só as chaves do último minuto.
- [ ] **Step 4:** os mesmos testes. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: registro de entradas, recusas e gravações`.

### Task 6: ligar o registro às rotas

**Files:**
- Modify: `apps/gui/server/auth/routes.ts`, `apps/gui/server/app.ts`, `apps/gui/server/plan/routes.ts`
- Test: `apps/gui/server/auth-routes.test.mjs`, `apps/gui/server/plan-apply.test.mjs`

**Interfaces:**
- Consumes: `createAudit` da Tarefa 5; `userOf` da Tarefa 4.
- Produces: `AuthRoutesOptions.audit: Audit`; `PlanRoutesOptions.audit?: Audit`; `ServerOptions.audit?: Audit` (os testes passam um que guarda as linhas).

| Momento | Linha |
|---|---|
| Voltou do provedor e entrou | `login`, pessoa, `ok` |
| A pessoa cai em `/?login=<motivo>` | `login-refused`, sem pessoa, o motivo |
| Sair, com sessão válida | `logout`, pessoa, `ok` |
| Base existe, papel não basta | `denied`, pessoa, base, a permissão pedida, `E_GUI_FORBIDDEN` |
| Base existe, pessoa sem acesso a ela | `denied`, pessoa, base, a permissão pedida, `E_GUI_BASE` |
| `plan/apply`, `plan/notes`, `plan/outputs` | `write`, pessoa, base, `apply`/`notes`/`outputs` |

Em `write`, `result` é `ok`, `sem-mudanca` (o plano não mudava nada), o código do erro, ou `erro` se ele não tiver código. `apply` que gravou traz `round` e, no gbrain git, `commit`.

- [ ] **Step 1: testes que falham,** um por linha da tabela, e mais:
  - Pedido a uma base que **não existe** e pedido sem sessão (401) não geram linha.
  - Plano que não é mais o confirmado: `write` com o código da recusa. Conflito: `E_STORE_CONFLICT`. Pedido malformado (400) não gera linha.
  - O cliente fecha a conexão durante o `apply` em `stream`: a linha sai com `ok` e a rodada.
  - Base gravada com o documento que falhou depois: `ok`.
  - Nenhuma linha do teste inteiro contém o cookie, o email, o resumo do plano ou o texto das notas.
  - Sem login, nada é escrito em `out`.
- [ ] **Step 2:** `node --test apps/gui/server/auth-routes.test.mjs apps/gui/server/plan-apply.test.mjs`. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar.** A gravação é registrada logo depois do `await registry.write(...)`, antes de refazer diagramas e responder.
- [ ] **Step 4:** os mesmos testes. Esperado: PASS.
- [ ] **Step 5:** commit `GUI: o registro acompanha login, permissão e gravação`.

### Task 7: os três itens adiados do ciclo 1

**Files:**
- Create: `apps/gui/server/startup.ts`, `apps/gui/server/startup.test.mjs`
- Modify: `scripts/lib/cli/args.ts`, `scripts/lib/cli/commands/serve.ts`, `apps/gui/server/index.ts`, `apps/gui/server/config.ts`, `apps/gui/server/envfile.ts`
- Test: `tests/cli-input.test.mjs`, `tests/cli.test.mjs`, `apps/gui/server/envfile.test.mjs`, `apps/gui/server/auth-config.test.mjs`

**Interfaces:**
- Produces: `startupLines({ config, srv }: { config: GuiConfig; srv: GuiServer }): { text: string; warn?: true }[]`, exportada por `apps/gui/server/index.ts`; começa por `archlens GUI: <endereço>` e segue a ordem de hoje do `serve`.

- [ ] **Step 1: testes que falham.**
```js
assert.deepEqual(parseArgs(['serve', '--no-auth', 'base']), { _: ['serve', 'base'], 'no-auth': true });
assert.deepEqual(parseArgs(['serve', '--open', 'base']), { _: ['serve', 'base'], open: true });
```
  - `archlens serve --no-auth <base> --host 0.0.0.0 --port 0` sobe.
  - `node apps/gui/server/index.ts --base <base> --host 0.0.0.0 --port 0 --no-auth` sobe; sem `--no-auth`, sai com o erro que a CLI dá. Um `access` que deixa uma base sem ninguém imprime `aviso: ninguém tem acesso à base "…"` também por esse caminho.
  - Com `auth` e sem `llm`, um `.env` fora do `.gitignore` gera o aviso; com os dois, uma vez só; ignorado pelo git, ou sem `.env`, nenhum.
- [ ] **Step 2:** rodar os cinco arquivos. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar.**
  - `args.ts`: `const FLAGS = new Set(['no-auth', 'open'])`, opções que nunca tomam valor. `--open` tem o mesmo defeito, pela mesma causa.
  - `authPart` devolve o `envFile` lido, como `llmPart`.
  - O aviso passa a dizer `… não está no .gitignore; os segredos dele podem ir para o repositório`.
  - `serve.ts` e `index.ts` só imprimem `startupLines`.
- [ ] **Step 4:** os mesmos testes. Esperado: PASS, e a saída de `serve` nos testes que já existem não muda fora do texto do aviso.
- [ ] **Step 5:** commit `serve: --no-auth antes da base, avisos iguais nos dois caminhos e .env do login`.

### Task 8: documentação, archlens-ask e fechamento

**Files:**
- Modify: `docs/login.md`, `docs/GUI.md`, `docs/modelo-de-ameacas.md`, `README.md`, `CHANGELOG.md`, `references/merge.md`, `references/knowledge-doc.md`, `portable/archlens-ask/RULES.md`, `portable/archlens-ask/EXAMPLES.md`, `docs/superpowers/roadmap.md`, `apps/gui/e2e/login.test.mjs`

- [ ] **Step 1: e2e que falha antes das tarefas 1 a 4:** em `login.test.mjs`, a editora aplica uma mudança, abre o elemento e lê "por <nome dela>" em "Fontes e rodadas".
- [ ] **Step 2: textos.**
  - `docs/login.md`, seção "Quem gravou": onde o nome aparece, o email que não entra na base, o commit do gbrain, o bloco `audit`, uma linha de exemplo por evento, a regra do minuto, e que girar e guardar o arquivo é de quem opera.
  - `docs/modelo-de-ameacas.md`: o risco "ainda não há registro" sai. Entram: o nome fica na base e vai junto quando ela é repassada; quem escreve na base direto (arquivo, CLI, git) pode pôr qualquer nome, então o histórico informa, não prova; quem controla o servidor altera o registro.
  - `references/merge.md`: `author` na descrição da rodada e `--author`. `knowledge-doc.md`: a linha do histórico no gbrain.
  - `RULES.md` e `EXAMPLES.md` do archlens-ask: a rodada do cartão ganha "— por <nome>" quando a página de histórico traz `author`.
- [ ] **Step 3: derivados.** `npm run ask`, `npm --prefix apps/gui run prompt`, `npm run cli-doc`. Esperado: `npm run check-ask` e `npm run check-docs` passam; `INSTRUCTIONS.md` fica abaixo de 8000 caracteres.
- [ ] **Step 4:** roadmap: P06 "ciclo 2 pronto para revisão", com o link deste plano.
- [ ] **Step 5:** `npm run ci`, `npm run gui:test`, `npm --prefix apps/gui run test:e2e`. Esperado: 0 falha, fora as conhecidas deste contêiner (nomeadas no PR).
- [ ] **Step 6:** commit `Documenta autoria e registro (P06, ciclo 2)`.

## Impacto

- **archlens-ask:** impacto. O cartão do elemento e o histórico ganham o autor (Tarefa 8).
- **GUI:** servidor (rotas, worker, configuração) e o cartão do elemento. A ponte com o diagrama e o iframe não mudam.
- **Formato:** `author` opcional na rodada; a 0.x o lê e preserva (Tarefa 3).
- **Fora deste ciclo:** limite do modelo de linguagem por pessoa (ciclo 3); tokens para a CLI (P17).
