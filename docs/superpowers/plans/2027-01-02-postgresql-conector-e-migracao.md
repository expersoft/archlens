# Conector PostgreSQL e migração (P12, entrega 2): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma base do servidor pode morar num PostgreSQL, com gravação atômica e edição simultânea, e `archlens store copy` leva para lá uma base que já existe e a traz de volta.

**Architecture:** O conector mora em `apps/gui/server/database/` e guarda uma linha por objeto. O que é regra (conferir o plano, aplicar as operações, saber o que mudou) fica no núcleo, numa função pura que ele chama dentro da transação. O registro de bases passa a aceitar uma entrada sem pasta; a thread que atende só pergunta o número da última gravação, e o processo da base lê e grava. Copiar, exportar e fazer a cópia de segurança usam as mesmas funções de linhas do conector.

**Tech Stack:** TypeScript rodado pelo Node, `pg` 8.23.1 (e `@types/pg` 8.23.1) em `apps/gui`, PostgreSQL 16 e 18, PgBouncer no CI, Docker Compose, Helm, `node:test`.

**Spec:** `docs/superpowers/specs/2027-01-02-postgresql-design.md` (seção "Entrega 2"; valem também "Erros que a pessoa vê", "Anti-metas" e "Impacto")

**O que muda para quem usa:** nada, para quem segue em pasta ou gbrain. Com o banco, a tela é a mesma, sem oferecer o documento e os diagramas gerados.

## Global Constraints

- Branch a partir de `origin/next`; um PR para a `next`.
- **Nenhuma dependência nova no núcleo nem no plugin.** `pg` só em `apps/gui/package.json`. O servidor importa do núcleo só `scripts/lib/index.ts`; nome novo entra, por nome, em `tests/core-boundary.test.mjs`.
- PostgreSQL **16 ou mais novo**. Nenhuma extensão.
- Tempos: **5 s** para conectar, **10 s** esperando a trava, **60 s** para a transação, até **10 s** procurando o `apply_id`. Conexão parada **1 min** fecha. Conferir o `seq`: intervalo de **2 s**, até **2** conexões por banco na thread que atende; **1** em cada processo de base.
- **Nenhuma mensagem, log ou resposta traz endereço, usuário, senha ou texto do driver.** Vai só o código (SQLSTATE ou errno). O JSON traz só nomes de variável; valor escrito no lugar é recusado sem ser repetido.
- Organização sempre `default`, declarada por transação. Nunca `SET` de sessão.
- "Sem resposta" nunca vira "não existe": nada é criado, apagado ou esvaziado.
- `archlens.json` não aceita `postgres`, e `model.json` não ganha campo. Skills e `references/` não mudam.
- Comando novo: um arquivo em `scripts/lib/cli/commands/`, no `index.ts` e em `help.ts`; depois, `npm run cli-doc`. Erro é exceção (`fail`/`failFrom`).
- `App.tsx` ≤ 350 linhas; os outros de `web/src` ≤ 500. Textos em português; comentários em inglês nos arquivos novos.

## Decisões deste plano

As quatro primeiras foram conferidas num PostgreSQL 16 local.

1. **`data` é `json`, não `jsonb`.** O `jsonb` reordena as chaves: as propriedades de um elemento mudariam de ordem na tela e no arquivo exportado. O `json` guarda o texto como veio, e a entrega 3 consegue ler os campos dele.
2. **O endereço é desmontado por nós,** e o driver recebe servidor, porta, banco, usuário e senha separados. Com o endereço inteiro, um `?sslmode=no-verify` nele anula o certificado conferido. Parâmetros `ssl*` no endereço são recusados.
3. **Os tempos são declarados dentro da transação,** não na conexão: o PgBouncer recusa parâmetros de conexão que não conhece. Um prazo do nosso lado derruba a conexão que não responde, porque a rede pode sumir sem avisar.
4. **Falha ao conectar é sempre "sem contato",** mesmo por senha vencida ou banco com nome errado, como já é no git. O código no log distingue, e `archlens db check` explica.
5. **A base guarda o `apply_id` da última gravação.** O selo do retrato é `seq` + `apply_id`. Assim um banco restaurado para trás, em que o `seq` volta e cresce de novo, não passa por igual; e quem lê sabe se pode buscar só as diferenças.
6. **Toda gravação deixa ao menos uma linha em `change`.** A que só acrescenta uma rodada deixa a linha `round:<posição>`, sem antes nem depois. Sem isso, a leitura por diferenças não teria como ligar os números.
7. **A cópia do conector sai sempre das linhas,** nunca do resultado de `applyOps`. Mudar o pai e desfazer deixa `applyOps` com uma ordem que a leitura completa não daria.
8. **`create: true` só cria na primeira vez que o servidor encontra a base.** Uma base apagada no banco com o servidor no ar aparece como erro; não renasce vazia.
9. **`archlens restore` recusa uma cópia que traz documentação à parte,** e aponta o `store copy`: na pasta json ela se perderia.

## Review Focus

1. **O banco é restaurado de um backup dele mesmo, com o servidor no ar:** a tela passa a mostrar o que o banco tem, mesmo se o `seq` voltar a um número já visto. (Tarefa 5)
2. **A senha do banco vence:** as bases ficam "sem contato", com a última leitura; nenhuma é criada vazia, e a senha nova resolve ao reiniciar. (Tarefa 7)
3. **Alguém cola um texto com caractere nulo ou meio emoji:** a recusa diz em que objeto está, nada é gravado, e o rascunho fica. (Tarefa 5)
4. **`store copy --replace` com um rascunho aberto na tela:** Aplicar é recusado e mostra o plano novo, em vez de gravar sobre a base trocada. (Tarefa 8)
5. **O papel da aplicação é o dono das tabelas ou um superusuário:** `db migrate` recusa e `db check` reprova, porque o isolamento não valeria. (Tarefa 4)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/store/prepare.ts` (novo) | O que uma gravação muda, objeto a objeto, já conferida. Pura |
| `scripts/lib/store/{contract,errors}.ts`, `scripts/lib/outputs.ts`, `apply-flow.ts` | Base sem pasta; erros novos |
| `apps/gui/server/database/settings.ts` | `databases` do JSON e a conexão que sai dele. Não importa `pg` |
| `…/database/connect.ts`, `errors.ts` | O único lugar com o pool: `withOrg`. Erros do driver traduzidos |
| `…/database/schema.ts`, `schema/0001-base.sql` | Migrar, conferir a versão, conferir papéis e RLS |
| `…/database/rows.ts` | Retrato ↔ linhas: ler tudo, ler diferenças, gravar, carregar |
| `…/database/connector.ts` | O contrato do conector, com a cópia, a trava e a confirmação perdida |
| `…/database/probe.ts` | O que a thread que atende pergunta: selo, existe, criar |
| `…/database/copy.ts`, `commands.ts` | `store copy`; `db migrate` e `db check` |
| `apps/gui/server/{config,bases,base-jobs,base-host,backup-schedule,ops-config}.ts` | Entrada sem pasta |
| `scripts/lib/cli/commands/{db,store,backup,restore}.ts`, `scripts/lib/cli/gui.ts` (novo) | Comandos; abrir um módulo da GUI e dizer o que falta instalar |
| `scripts/lib/backup.ts` | Cópia feita de um retrato; renovar a data |
| `apps/gui/server/test-postgres.ts`, `test-proxy.ts` (novos) | Banco para os testes; queda no ponto escolhido |
| `deploy/`, `.github/workflows/ci.yml`, `docs/` | Implantação, CI e guia |

Testes do servidor: `cd apps/gui && node --test server/<arquivo>`.

---

### Task 1: o que uma gravação muda, e a base sem pasta

**Files:** Create `scripts/lib/store/prepare.ts`, `tests/store-prepare.test.mjs`; Modify `scripts/lib/store/{contract,errors}.ts`, `scripts/lib/{outputs,apply-flow,index}.ts`, `tests/{outputs,core-boundary}.test.mjs`

**Interfaces — Produces:**

```ts
// prepare.ts
export interface ObjectChange { ref: string; kind: 'manifest' | 'element' | 'relationship' | 'view' | 'note' | 'doc'; id: string | null; op: 'insert' | 'update' | 'delete'; before: unknown; after: unknown; version: string | null }
export interface PreparedWrite {
  next: AppliedOps; version: string | null; entry: RawChangelogEntry | null;
  /** Only the objects whose content is another one, the documentation of a removed element included. */
  changes: ObjectChange[];
  /** The rounds appended, as written. */
  rounds: RawChangelogEntry[];
}
/** The write of `ops` over `base`, refused as every connector refuses it: E_STORE_CONFLICT when what the plan read moved or `check` says so, E_STORE_OP on a bad op. Writes nothing. */
export function prepareWrite(base: Snapshot | null, ops: StoreOp[], opts?: Pick<ApplyOptions, 'expect' | 'baseVersion' | 'check'>): PreparedWrite;
// contract.ts
export interface Locator { kind: 'folder' | 'legacy' | 'database'; path: string; exists?: boolean; docPath?: string } // database: `path` is a label, "principal/corporativo"
/** Shared by fileConnector and prepareWrite. */
export function assertExpected(base: MaybeEmpty | null, versions: Map<string, string | null>, opts: Pick<ApplyOptions, 'expect' | 'baseVersion'>): void;
// errors.ts: StoreErrorCode gains E_STORE_BUSY | E_STORE_DATABASE | E_STORE_SCHEMA | E_STORE_TEXT | E_STORE_UNCERTAIN
// outputs.ts
/** What the base keeps up to date; [] for one without a folder. */
export function keptOutputs(store: Pick<Connector, 'locator'>): OutputName[];
```

- `keptOutputs` toma o lugar de `readOutputs(store.locator.path)` em `apply-flow.ts`, `outputs.ts` e `apps/gui/server/plan/jobs.ts`. `savedFiles` devolve `[]` sem pasta. `refreshDocument` recusa com `E_STORE_UNSUPPORTED`: `esta base mora num banco e não gera arquivos; copie-a para uma pasta com "archlens store copy"`.

- [ ] **Step 1: testes que falham**

```js
test('só o que mudou, com antes e depois', () => {
  const w = prepareWrite(base, [{ op: 'upsertElement', element: { ...loja, name: 'Nova' } }, { op: 'upsertElement', element: api }], { baseVersion: contentVersion(base) });
  assert.deepEqual(w.changes.map(c => [c.ref, c.op, c.before.name, c.after.name]), [['element:loja', 'update', loja.name, 'Nova']]); // api came equal
  assert.equal(w.version, contentVersion(w.next));
});
test('remover um elemento leva a documentação, que fica no antes', () => {
  assert.deepEqual(w.changes.find(c => c.ref === 'doc:loja'), { ref: 'doc:loja', kind: 'doc', id: 'loja', op: 'delete', before: 'texto', after: null, version: null });
});
test('mexer numa relação não repete o elemento de origem em changes');       // writeSetOf names it; its content is the same
test('aplicar changes sobre a base dá next', () => { /* 200 random sequences of tests/random-ops.mjs, compared by contentVersion and docs */ });
test('recusa como fileConnector: expect, baseVersion, check e operação ruim'); // the same code and the same `conflicts` of both, over one base
test('base sem pasta: nada a manter, nada salvo, e o documento é recusado', async () => {
  const store = { ...memory, locator: { kind: 'database', path: 'principal/x' } };
  assert.deepEqual([keptOutputs(store), savedFiles(store)], [[], []]);
  await assert.rejects(refreshDocument(store), { code: 'E_STORE_UNSUPPORTED' });
  assert.equal((await applyAndDocument(store, plan)).doc, null);
});
```

- [ ] **Step 2:** `node --test tests/store-prepare.test.mjs tests/outputs.test.mjs` — Expected: FAIL, `prepare.ts` não existe.
- [ ] **Step 3: implementar.** Os candidatos saem de `writeSetOf(ops, base)`, das relações e da documentação dos elementos removidos; fica quem tem `canonicalJson` diferente. `fileConnector` passa a usar `assertExpected`, sem mudar de comportamento.
- [ ] **Step 4:** exportar por nome, cada um na tarefa em que a GUI passa a usá-lo.
- [ ] **Step 5:** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 6:** Commit: `feat(store): o que uma gravação muda, e base sem pasta`

---

### Task 2: dizer no JSON que a base mora num banco

**Files:** Create `apps/gui/server/database/settings.ts`, `apps/gui/server/database-config.test.mjs`; Modify `apps/gui/server/{config,ops-config}.ts`

**Interfaces — Produces:**

```ts
// settings.ts
export interface DatabaseSettings { urlEnv: string; adminUrlEnv?: string; /** The certificate, read. */ ca?: string; tls: 'verify' | 'off' }
export interface DatabaseRef { database: string; base: string }
/** What the driver gets; never printed. */
export interface Connection { host: string; port: number; database: string; user: string; password?: string; tls: false | { ca?: string; servername: string } }
export function checkDatabases(raw: unknown, dir: string): Record<string, DatabaseSettings>;
/** E_GUI_CONFIG, naming the variable and never its value, when it is missing, is not a postgres:// address, or brings ssl parameters. */
export function connectionOf(databases: Record<string, DatabaseSettings>, name: string, env: Env, role?: 'app' | 'admin'): Connection;
// config.ts
export type BaseEntry = { id: string; name?: string } & (
  | { path: string; create?: 'json' | 'markdown'; at?: undefined }
  | { at: DatabaseRef; create?: true; path?: undefined });
// GuiConfig gains `databases?: Record<string, DatabaseSettings>` and `file?: string`; with databases, `env` is always loaded; `warnings` may come without login
```

- [ ] **Step 1: testes que falham**

```js
test('base num banco: path e store são exclusivos, e base vale o id', () => {
  assert.deepEqual(load({ databases: DB, bases: [{ id: 'loja', store: { kind: 'postgres', database: 'principal' } }] }).bases, [{ id: 'loja', at: { database: 'principal', base: 'loja' } }]);
  refused({ bases: [{ id: 'a', path: 'x', store: S }] }, /path ou store, não os dois/);
  refused({ bases: [{ id: 'a', store: { kind: 'postgres', database: 'outro' } }] }, /"outro" não está em databases/);
});
test('endereço escrito no JSON é recusado, sem repeti-lo', () => {
  const e = refused({ databases: { principal: { urlEnv: 'postgres://u:segredo@h/db' } } }, /nome de uma variável/);
  assert.doesNotMatch(e.message, /segredo|postgres:\/\//);
});
test('a variável que falta é dita pelo nome; a ruim, sem o valor');
test('TLS: conferido por padrão; sem ele só em localhost, 127.0.0.1, ::1 e socket; "off" avisa', () => {
  assert.deepEqual(conn('postgres://u:p@db.interno/x').tls, { servername: 'db.interno' });
  assert.equal(conn('postgres://u:p@localhost/x').tls, false);
  assert.equal(conn('postgres://u@/x?host=/run/postgresql').host, '/run/postgresql');
  assert.match(load({ databases: { principal: { ...P, tls: 'off' } }, bases: B }).warnings[0], /"principal" sem TLS/);
});
for (const p of ['sslmode=disable', 'sslmode=no-verify', 'sslrootcert=/x']) test(`${p} no endereço é recusado: TLS se diz no JSON`);
test('duas entradas para a mesma base são recusadas, também por dois nomes do mesmo banco'); // same host, port, database and base
test('create num banco só aceita true; numa pasta, json ou markdown');
test('uma base em pasta, sem databases, é lida como antes');
```

- [ ] **Step 2:** `node --test server/database-config.test.mjs` — Expected: FAIL.
- [ ] **Step 3: implementar.** `loadConfig` chama `connectionOf` para cada banco usado por uma base, para o erro aparecer ao subir. `caFile` é relativo à pasta do JSON, e um arquivo ilegível é erro. `backupPart` só compara pastas de bases que têm pasta. Usuário e senha do endereço são decodificados (`%40`).
- [ ] **Step 4:** `node --test server/*.test.mjs && npm run typecheck` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): databases e store postgres no archlens-gui.json`

---

### Task 3: esquema, isolamento e o banco dos testes

**Files:** Create `apps/gui/server/database/{connect,errors,schema}.ts`, `database/schema/0001-base.sql`, `test-postgres.ts`, `pg-schema.test.mjs`, `pg-isolation.test.mjs`; Modify `apps/gui/package.json` e `package-lock.json`, `.github/workflows/ci.yml`, `tests/workflows.test.mjs`

**Interfaces — Produces:**

```ts
// connect.ts — nothing else in the project touches a pool
export type Query = <R extends object = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<R[]>;
export interface Database {
  /** One transaction with the organization declared in it. `mode` read: repeatable read, read only. Rolls back on any failure; E_STORE_UNCERTAIN when the answer to the commit was lost. */
  withOrg<T>(org: string, mode: 'read' | 'write', work: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export function openDatabase(c: Connection, opts?: { max?: number; connectMs?: number; lockMs?: number; totalMs?: number; idleMs?: number }): Database; // 1, 5000, 10000, 60000, 60000
// errors.ts
/** The error for whoever asked: only the code of the driver survives. `admin`: what the log tells who runs the server. */
export function databaseError(e: unknown, name: string): StoreError & { unreachable?: true; admin?: string };
// schema.ts
export const SCHEMA_VERSION: number;
export function migrate(admin: Connection, app: { user: string }): Promise<{ from: number; to: number; applied: string[] }>;
/** E_STORE_SCHEMA when it is older than SCHEMA_VERSION, or newer and not declared compatible. */
export function assertSchema(query: Query): Promise<void>;
// test-postgres.ts
/** A database of its own with both roles and the schema; null, with the reason in the skip, where there is no PostgreSQL. */
export function testDatabase(t: TestContext, opts?: { migrated?: boolean; through?: 'direct' | 'pgbouncer' }): Promise<{ app: Connection; admin: Connection; url(role: 'app' | 'admin'): string; sql(text: string, values?: unknown[]): Promise<object[]> } | null>;
```

**O esquema** (`0001-base.sql`): esquema `archlens`, as oito tabelas do spec com `org_id text not null` e `base_id text not null`, e `migration(number, name, compatible, at)`. Além das colunas do spec: `base.apply_id uuid not null`, `base.outputs json`. `data`, `before`, `after` e `manifest` são `json`; `round.date` é `text`, como veio. Chaves: `(org_id, id)` em `base`; `(org_id, base_id, <id|key|element_id|name|position>)` nas outras; `(org_id, base_id, seq, ref)` em `change`. Índices: `relationship (org_id, base_id, from_id)`, `relationship (org_id, base_id, to_id)`, `change (org_id, base_id, apply_id)`. Referência só de cada tabela para `base`, com `on delete cascade`. Em todas: RLS habilitada e forçada, e uma política para todos os comandos, `org_id = current_setting('app.org_id', true)`, no `using` e no `with check`.

| Erro do driver | Vira |
|---|---|
| qualquer um ao conectar; `08*`, `57P01` a `57P03`, `53*`; conexão que caiu; prazo nosso | sem contato (`E_STORE_UNREACHABLE`) |
| `55P03`, `57014`, `40001`, `40P01` | `E_STORE_BUSY`: `o banco não respondeu a tempo; nada foi gravado. Tente de novo` |
| `42501`, `42P01`, `3F000`, `42703` | `E_STORE_SCHEMA`: `O banco precisa ser atualizado por quem administra o servidor.`; `admin`: `rode "archlens db migrate --config …"` |
| outro | `E_STORE_DATABASE`: `o banco recusou a operação (<SQLSTATE>)` |

- [ ] **Step 1: testes que falham**

```js
// pg-schema.test.mjs
test('migrar cria, migrar de novo não faz nada, duas ao mesmo tempo se esperam', async t => {
  const [a, b] = await Promise.all([migrate(admin, { user: 'app' }), migrate(admin, { user: 'app' })]);
  assert.deepEqual([a, b].map(r => r.applied.length).sort(), [0, 1]);
  assert.deepEqual((await migrate(admin, { user: 'app' })).applied, []);
});
test('toda tabela tem org_id, política e RLS forçada, e todo índice começa por org_id', async () => {
  // pg_class, pg_policies, pg_index over the schema; the only one left out is `migration`, by name
  // and the test itself is tried: a table without them, created here, is reported
});
test('um passo que falha não deixa nada dele, e os anteriores ficam');
test('esquema antigo, e novo sem compatibilidade: recusa; novo compatível: abre', async () => {
  await sql(`insert into archlens.migration values (99, 'futuro', true, now())`);
  await db.withOrg('default', 'read', assertSchema);
  await sql(`update archlens.migration set compatible = false where number = 99`);
  await assert.rejects(db.withOrg('default', 'read', assertSchema), { code: 'E_STORE_SCHEMA' });
});
// pg-isolation.test.mjs, with the rows of two organizations, as the role of the application
test('sem organização, zero linhas em toda tabela, e gravar é recusado');
test('ler, mudar, apagar e inserir na outra organização: nada acontece, em toda tabela');
test('a conexão devolvida ao pool não lembra da organização, também depois de uma falha'); // max: 1
test('o papel da aplicação não cria, não altera tabela e não desliga a RLS');
test('nenhum erro traz endereço, usuário ou senha', async () => {
  for (const wrong of [{ ...app, password: 'segredo-x' }, { ...app, port: 1 }, { ...app, database: 'nao-ha' }, { ...app, host: 'nao.existe.invalid' }]) {
    const e = await openDatabase(wrong).withOrg('default', 'read', q => q('select 1')).then(() => null, x => x);
    assert.equal(e.unreachable, true);
    assert.doesNotMatch(inspect(e, { depth: 9 }), new RegExp([wrong.user, wrong.host, 'segredo-x', wrong.database].join('|')));
  }
});
test('certificado que não confere: sem contato, com o código'); // PostgreSQL with a self-signed certificate; with its `ca`, it opens
```

- [ ] **Step 2:** rodar os dois — Expected: FAIL. Sem PostgreSQL na máquina, pulam dizendo `sem PostgreSQL: defina ARCHLENS_TEST_PG ou instale os binários`.
- [ ] **Step 3: implementar.** `withOrg`: `begin`, e numa consulta só `set_config(…, true)` para `app.org_id`, `lock_timeout`, `statement_timeout` e `idle_in_transaction_session_timeout`. Um prazo nosso de `totalMs` destrói a conexão. Consultas sem nome, para o PgBouncer. O erro original não vai em `cause`. Cada passo da migração pega `pg_advisory_xact_lock` e confere de novo se já foi feito; as permissões do papel da aplicação são dadas a cada `migrate`.
- [ ] **Step 4: o banco dos testes.** `ARCHLENS_TEST_PG` é o endereço de um superusuário; `off` pula; sem ela, usa `/usr/lib/postgresql/*/bin` numa pasta temporária nova (como `postgres`, se o processo é root) e encerra no fim. `ARCHLENS_TEST_PGBOUNCER` é `host:porta`. Com `ARCHLENS_TEST_PG_REQUIRED=1`, faltar qualquer um é falha.
- [ ] **Step 5: CI.** Job `PostgreSQL (16)` e `PostgreSQL (18)`: serviço `postgres:<versão>`, PgBouncer em modo transação por contêiner de versão fixa, `node --test apps/gui/server/pg-*.test.mjs` com `REQUIRED=1`. O job `GUI` roda com `ARCHLENS_TEST_PG=off`, para não repetir.
- [ ] **Step 6:** `node --test server/pg-*.test.mjs`; `npm --prefix apps/gui audit --audit-level=high`; `npm run typecheck` — Expected: PASS.
- [ ] **Step 7:** Commit: `feat(gui): esquema do PostgreSQL com organização isolada`

---

### Task 4: `archlens db migrate` e `archlens db check`

**Files:** Create `scripts/lib/cli/{gui.ts,commands/db.ts}`, `apps/gui/server/database/commands.ts`, `apps/gui/server/pg-commands.test.mjs`; Modify `scripts/lib/cli/{commands/index,help,args}.ts`, `scripts/lib/cli/commands/{backup,login-check,serve}.ts`, `scripts/same-output/cli-scenes.mjs`, `tests/cli-commands.test.mjs`, `docs/cli.md` (gerado)

**Interfaces — Produces:**

```ts
// scripts/lib/cli/gui.ts
/** A module of the GUI by its path in apps/gui/server/. Without its dependencies: fail, saying how to install them. */
export function fromGui<M>(file: string): Promise<M>;
// database/commands.ts
export interface DbCheck { ok: boolean; text: string; warn?: true }
export function migrateAll(config: string, envFile?: string): Promise<{ database: string; from: number; to: number; applied: string[] }[]>;
export function checkAll(config: string, envFile?: string): Promise<DbCheck[]>;
```

- [ ] **Step 1: testes que falham**

```js
test('db migrate cria o esquema; de novo, diz que está em dia', async () => {
  assert.match((await cli(['db', 'migrate', '--config', file])).stdout, /✓ principal: esquema criado \(versão 1\)/);
  assert.match((await cli(['db', 'migrate', '--config', file])).stdout, /✓ principal: esquema em dia/);
});
test('db check aprova o banco pronto, item a item: contato, TLS, versões, permissões, RLS');
test('db check reprova cada problema com o que fazer, e sai com 1'); // no contact, old schema, no permission, RLS turned off in one table, PostgreSQL older than 16 (by a stubbed server_version_num)
test('papel da aplicação que é o dono, superusuário ou BYPASSRLS: migrate recusa e check reprova'); // Review Focus 5
test('sem adminUrlEnv: migrate diz o campo que falta; check não precisa dele');
test('nenhuma saída traz o endereço, o usuário ou a senha');
test('sem as dependências da GUI, diz "npm --prefix apps/gui ci"'); // fromGui over a folder without node_modules
test('db sem subcomando, ou sem --config, mostra o uso');
```

- [ ] **Step 2:** `node --test server/pg-commands.test.mjs` — Expected: FAIL, comando desconhecido.
- [ ] **Step 3: implementar.** `backup`, `login-check` e `serve` passam a importar por `fromGui`. `npm run cli-doc`.
- [ ] **Step 4:** `npm test && node --test server/pg-commands.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(cli): archlens db migrate e db check`

---

### Task 5: o conector

**Files:** Create `apps/gui/server/database/{rows,connector}.ts`, `apps/gui/server/{pg-contract,pg-connector}.test.mjs`; Modify `scripts/lib/index.ts`, `tests/core-boundary.test.mjs`, `docs/escrever-um-conector.md`

**Interfaces:**
- Consumes: `prepareWrite`, `openDatabase`, `assertSchema`.
- Produces:

```ts
// rows.ts — everything inside a transaction of whoever calls
/** A base as its rows: what incremental readings and writes start from. */
export interface Rows { seq: number; applyId: string; outputs: unknown; /* and, by id or key, each object with its position */ }
export function readRows(query: Query, base: string): Promise<Rows | null>;
/** `known` brought up to date from `change`; null when the numbers do not link, and then everything has to be read. */
export function readChanges(query: Query, base: string, known: Rows): Promise<Rows | null>;
export function snapshotOf(rows: Rows): StoredSnapshot; // new objects at each call; stamp "<seq>:<applyId>"
export function writeRows(query: Query, base: string, known: Rows, write: PreparedWrite, author?: string): Promise<Rows>;
/** E_STORE_TEXT, naming the object, when a text has a null character or half a Unicode pair. */
export function assertStorable(changes: ObjectChange[], rounds: RawChangelogEntry[]): void;
// connector.ts
export function postgresConnector(o: { db: Database; name: string; base: string; org?: string }): Connector; // kind 'postgres', versioning 'object', supportsDocs, locator { kind: 'database', path: '<name>/<base>' }
```

- [ ] **Step 1: o contrato contra o banco.** `pg-contract.test.mjs` roda `contractSuite` direto e pelo PgBouncer. `during` roda **antes** de `apply` ser chamado: o que o conector tem na memória é velho, e a base andou. Com a trava, ninguém entra depois dela.
- [ ] **Step 2: testes próprios que falham**

```js
test('a leitura por diferenças é igual à completa', async () => {
  // 150 random writes (tests/random-ops.mjs) by one connector; another follows with readIfChanged after 1 to 5 of them
  // each time: deepEqual(raw, notes, docs) against a new connector, the order of the lists and of the keys included
});
test('mudar o pai e desfazer: a ordem é a da leitura completa');
test('quem já leu não lê tudo de novo', async () => { /* the queries of a follow-up read never select the whole of element; counted by a wrapped Query */ });
test('seq que não liga: lê tudo'); // a round written by hand without change, and a base replaced
test('o banco voltou no tempo e o seq alcançou o que o leitor tinha: ele percebe', async () => { // Review Focus 1
  await rewindTo(seq - 1); await writeSomethingElse();                    // the same seq, another apply_id
  const r = await reader.readIfChanged(stamp);
  assert.equal(r.changed, true);
  assert.deepEqual(r.snapshot.raw, (await fresh().read()).raw);
});
test('duas gravações juntas se esperam: as que não se cruzam entram, a que se cruza é recusada com a mensagem de hoje');
test('uma gravação muda só as linhas dos objetos dela', async () => { /* xmin of the other rows stays the same */ });
test('as colunas batem com data, e as versões com objectVersionsOf, depois de cada operação');
test('change: seq, ref, antes, depois, autor e rodada; notas sem rodada também; só rodada deixa "round:<posição>"');
test('sem mudança, o seq não sobe');
for (const [text, where] of [['a\u0000b', 'element:loja'], ['\ud83d', 'doc:loja']]) test(`texto que o banco não guarda em ${where}: recusa dizendo o objeto, e nada muda`); // Review Focus 3
test('ids que não cabem em arquivo: app:loja/web entra e volta');
test('propriedades voltam na ordem em que foram escritas');
test('a base de 14 mil elementos carrega e lê em lotes'); // bench/gerar.mjs, default size of the "grande"
```

- [ ] **Step 3:** rodar — Expected: FAIL.
- [ ] **Step 4: implementar.** `apply`, numa transação `read committed`: `select … from base … for update`; `readChanges`, ou `readRows` se não liga ou nada foi lido; `prepareWrite`; `assertStorable`; `writeRows` com `seq + 1` e um `apply_id` novo. A cópia do conector só troca depois da confirmação. `position` nova é a maior + 1. Inserir e mudar por `json_to_recordset`, em lotes de 1000. A versão de uma relação é a do elemento de origem: as que saem de um elemento mudado têm a coluna atualizada num comando só, sem linha em `change`. `assertSchema` uma vez por conector.
- [ ] **Step 5:** `docs/escrever-um-conector.md`: `prepareWrite`, conector com trava, selo próprio e onde vive um conector com dependência.
- [ ] **Step 6:** `node --test server/pg-*.test.mjs && npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 7:** Commit: `feat(gui): conector PostgreSQL, com leitura por diferenças e gravação atômica`

---

### Task 6: quedas no meio

**Files:** Create `apps/gui/server/{test-proxy.ts,pg-falls.test.mjs}`; Modify `database/{connect,connector}.ts`

**Interfaces — Produces:**

```ts
// test-proxy.ts — between the connector and PostgreSQL, over TCP
export function testProxy(to: { host: string; port: number }): Promise<{ port: number; /** Messages the client sent since the last order. */ sent: number;
  cutBefore(n: number): void; /** The commit reaches the database and its answer does not come back. */ loseCommit(): void; hold(): void; down(): void; up(): void; close(): Promise<void> }>;
// E_STORE_UNCERTAIN carries { uncertain: true }
```

- [ ] **Step 1: testes que falham**

```js
test('cair em cada mensagem da gravação deixa a base como antes ou inteira', async () => {
  const total = await messagesOf(write);
  for (let n = 1; n <= total; n++) {
    proxy.cutBefore(n);
    const done = await write().then(() => 'entrou', e => (e.uncertain ? 'incerto' : 'não entrou'));
    const now = await directly().read();
    assert.ok([before, after].includes(now.version));
    if (done !== 'incerto') assert.equal(now.version, done === 'entrou' ? after : before); // what was said is what happened
    await undo();
  }
});
test('a resposta da confirmação se perde e o banco volta: acha o apply_id e diz que gravou', async () => {
  proxy.loseCommit();
  assert.equal((await write()).version, after);
});
test('a confirmação se perde e não chegou: diz que nada foi gravado');
test('a confirmação se perde e o banco não volta: E_STORE_UNCERTAIN em até 10 s, sem dizer que não gravou');
test('trava presa por outro: E_STORE_BUSY em 10 s, e a base fica livre'); // lockMs: 200
test('o banco aceita a conexão e não responde mais: o prazo derruba, e a seguinte abre outra'); // hold(), totalMs: 300
test('depois de uma queda, o mesmo conector volta a ler sem ser reaberto');
test('conexão parada fecha, e a seguinte abre'); // idleMs: 50; pg_stat_activity empty in between
```

- [ ] **Step 2:** rodar — Expected: FAIL nos da confirmação perdida e nos de prazo.
- [ ] **Step 3: implementar.** Só depois de mandar o `commit` o resultado é incerto; antes disso, qualquer queda é "nada foi gravado". A procura do `apply_id` é em `change`, com conexão nova, a cada 500 ms por até 10 s. Todo pool tem ouvinte de `error`: sem ele, a queda de uma conexão parada encerra o processo.
- [ ] **Step 4:** `node --test server/pg-*.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): queda do banco no meio de uma gravação, dita como aconteceu`

---

### Task 7: a base do banco no servidor

**Files:** Create `apps/gui/server/database/probe.ts`, `apps/gui/server/pg-server.test.mjs`; Modify `apps/gui/server/{bases,base-jobs,base-host,app,startup}.ts`, `apps/gui/server/plan/routes.ts`, `scripts/lib/cli/commands/serve.ts`; `apps/gui/web/src/draft/apply.ts` e o teste dele

**Interfaces:**
- Consumes: `postgresConnector`, `openDatabase`, `connectionOf`.
- Produces:

```ts
// probe.ts — of the thread that answers
export interface Probes {
  /** What changes when the base does ("<seq>:<applyId>"); null: the database answered that there is no such base. */
  stamp(at: DatabaseRef): Promise<string | null>;
  /** Makes it empty, if it is still not there. */
  create(at: DatabaseRef, name: string): Promise<void>;
  close(): Promise<void>;
}
export function createProbes(connection: (database: string) => Connection): Probes; // one pool of 2 for each database
// base-jobs.ts
export type BasePlace = { path: string } | { at: DatabaseRef; connection: Connection };
export interface WorkerData { id: string; place: BasePlace; copy?: BaseCopy }
export interface PlainError { /* as today, and */ uncertain?: true; admin?: string }
```

- [ ] **Step 1: testes que falham** (servidor de verdade sobre um banco de teste, com `test-proxy` no meio)

```js
test('abrir, ver, perguntar pelo plano, aplicar e ver o resultado, sem nenhum arquivo', async () => {
  assert.equal(result.doc, null); assert.deepEqual(result.behind, []); assert.equal(result.build, null);
});
test('/plan/outputs não gera nada numa base do banco');
test('uma mudança feita por fora aparece na 1ª ação depois do intervalo');
test('sem uso, nenhuma consulta');                                    // proxy.sent stays the same for 300 ms, checkMs: 20
test('no máximo 2 conexões da thread que atende e 1 por base aberta; paradas, zero');
test('create: true cria a base vazia uma vez, com o nome da entrada; duas entradas de servidores diferentes não brigam');
test('sem contato com create: true: nada é criado, e na volta ela é criada'); 
test('senha vencida: sem contato, com a última leitura; nada é criado');                     // Review Focus 2
test('apagada no banco com o servidor no ar: erro, e não renasce vazia, mesmo com create');
test('base que não existe: o erro diz o banco, a base e os dois caminhos', async () => {
  assert.match(logged, /base "x" não existe no banco "principal"; crie com "create": true ou traga com "archlens store copy"/);
});
test('esquema antigo: a tela diz quem resolve; o log, o comando');
test('banco fora ao subir, com e sem porta interna: sobe, diz sem contato, e abre sozinha quando volta');
test('cai durante Aplicar: 503 com a hora, e o rascunho fica; a confirmação perdida diz que não sabe, e o registro anota "incerto"');
test('o que a tela, o log e o registro dizem nesses casos não traz endereço, usuário nem senha');
// web: draft/apply.test.ts
it('confirmação perdida: a mensagem inteira, o rascunho fica e Aplicar volta a valer');
```

- [ ] **Step 2:** rodar — Expected: FAIL.
- [ ] **Step 3: implementar.** `lookAt` de uma base do banco é `stamp()`, sem `reach`; `null` cria (decisão 8) ou falha com `E_STORE_NOT_FOUND`. Em `serveBase`, `connect()` de um banco devolve sempre o mesmo conector, e `settings` é o lugar sem segredo. `remote` é `false`: o intervalo é o de 2 s, e o pedido espera até 1 s. O log mostra `admin` quando o erro traz; a dica de "sem contato" cita `archlens db check`. Mensagem da confirmação perdida, a do spec: `Não consegui confirmar se a mudança entrou. Quando o contato voltar, confira o histórico antes de aplicar de novo. Seu rascunho está guardado.`
- [ ] **Step 4:** `npm run gui:test && node --test server/pg-*.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): o servidor abre, confere e grava bases do PostgreSQL`

---

### Task 8: `archlens store copy`

**Files:** Create `apps/gui/server/database/copy.ts`, `apps/gui/server/pg-copy.test.mjs`; Modify `scripts/lib/cli/commands/store.ts`, `scripts/lib/cli/{args,help}.ts`, `scripts/lib/store/convert.ts` (exporta `filesOutsideBase`), `scripts/lib/index.ts`, `scripts/same-output/cli-scenes.mjs`, `docs/cli.md` (gerado)

**Interfaces — Produces:**

```ts
export interface Counts { elements: number; relationships: number; views: number; rounds: number; docs: number }
export interface Copied { counts: Counts; version: string; /** Files of the source that are not of the base. */ outside: string[]; replaced?: Counts; dryRun: boolean }
export function copyIn(o: { source: string; db: Database; name: string; base: string; replace?: boolean; dryRun?: boolean; confirm?: (there: Counts) => Promise<boolean> }): Promise<Copied>;
export function copyOut(o: { db: Database; name: string; base: string; dest: string; as: 'json' | 'markdown'; dryRun?: boolean; force?: boolean }): Promise<Copied>;
/** What differs, as refs; [] when they are the same. */
export function compare(o: { source: string; db: Database; base: string }): Promise<string[]>;
// convert.ts
export function filesOutsideBase(locator: Locator): string[];
```

- [ ] **Step 1: testes que falham**

```js
for (const as of ['json', 'markdown']) test(`${as} → PostgreSQL → ${as}: a mesma base, na mesma ordem`, async () => {
  // every base of tests/fixtures and the 14 thousand one: contentVersion, docs, outputs, and the order of elements, relationships and views
});
test('o fluxo do administrador: ensaio, cópia, troca da entrada, --verify', async () => {
  assert.match((await copy('--dry-run')).stdout, /nada foi gravado/); assert.equal(await exists('corporativo'), false);
  assert.match((await copy()).stdout, /✓ conferido: o banco devolve a mesma base \(versão [0-9a-f]{12}\)/);
  assert.equal((await copy('--verify')).status, 0);
  await editByScreen(); assert.equal((await copy('--verify')).status, 1); // names the object
});
test('a origem fica idêntica, byte a byte e data a data');
test('destino com conteúdo: recusa; com --replace, pede o nome da base; num script, --yes');
test('--replace: o histórico vem junto, change de antes fica, e um leitor aberto lê tudo de novo');
test('--replace com um rascunho aberto: Aplicar recusa e mostra o plano novo');               // Review Focus 4, through the server
test('a origem muda durante a cópia: desiste, e o banco fica como estava');
test('o que se lê de volta não confere: desiste'); // a row changed by a wrapped Query before the check
test('cair no meio da carga não deixa base pela metade');
test('para json com documentação: recusa sem --force, dizendo quantas; para markdown com id app:loja/web: recusa dizendo o id');
test('pasta de destino que existe com conteúdo é recusada, e uma falha não deixa pasta temporária');
test('formato antigo pede migrate; a pasta de uma cópia de segurança serve de origem');        // its documentation comes along: Task 9
test('a CLI abre a pasta exportada, e a 0.x também'); // scripts/compat-v0.mjs with an exported base
test('o aviso final e a lista do que ficou são os do spec');
```

- [ ] **Step 2:** rodar — Expected: FAIL.
- [ ] **Step 3: implementar.** `copyIn`, numa transação: trava ou cria a linha da base; carrega; relê com `readRows`; compara versão, cada documentação e a ordem; relê a origem e compara o selo; confirma, ou desfaz no ensaio. Trocar apaga tudo menos `change`, e sobe o `seq` com `apply_id` novo. `outputs` vem do `archlens.json` da origem e volta para o do destino. `copyOut` grava numa pasta ao lado, confere e renomeia. `--to` e `--from` se dividem na primeira barra.
- [ ] **Step 4:** `npm test && node --test server/pg-*.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(cli): archlens store copy entre pasta e PostgreSQL`

---

### Task 9: cópia de segurança

**Files:** Modify `scripts/lib/backup.ts`, `scripts/lib/cli/commands/{backup,restore}.ts`, `apps/gui/server/{backup-schedule,app}.ts`, `apps/gui/server/database/copy.ts`; Test `tests/backup.test.mjs`, `apps/gui/server/{backup-schedule,pg-backup}.test.mjs`

**Interfaces — Produces:**

```ts
// backup.ts
export const DOCS_FILE = 'documentacao.json'; // beside architecture/: { "<id>": "<text>" }
export interface BackupInfo { /* as today, and */ /** What the store said of itself when it was copied. */ stamp?: string }
/** The same copy, made from a reading and not from a folder. */
export function backupSnapshot(snapshot: Snapshot, out: string, o: BackupOptions & { id: string; stamp: string; outputs?: unknown }): Promise<BackupCopy & { removed: string[] }>;
/** The newest copy of `id` with today's date, when nothing changed since; null when there is none with that stamp. */
export function renewBackup(out: string, o: { id: string; stamp: string; now?: () => Date }): BackupCopy | null;
// CLI: backup --config … gains --base <id> and --if-changed; the schedule calls it with both for a base of the database
```

- [ ] **Step 1: testes que falham**

```js
test('backup --config leva a base do banco, com a documentação à parte, e a pasta architecture abre na CLI');
test('sem mudança, --if-changed só renova a data: a pasta muda de nome, o conteúdo não, e a base não é lida'); // queries counted
test('com mudança, faz outra; e guarda só as N mais novas');
test('a agendada usa o mesmo arquivo e o mesmo .env do servidor, e não põe segredo na linha de comando');
test('banco fora: a cópia falha, as antigas ficam, e ela tenta de novo em 15 min');
test('a cópia volta ao banco por store copy, com a documentação e o id app:loja/web');
test('restore de uma cópia com documentação à parte recusa e diz o comando; a de uma pasta segue como hoje');
```

- [ ] **Step 2:** rodar — Expected: FAIL.
- [ ] **Step 3: implementar.** Renovar troca `at` por um arquivo ao lado e depois renomeia a pasta; se parar no meio, a cópia continua válida.
- [ ] **Step 4:** `node --test tests/backup.test.mjs server/backup-schedule.test.mjs server/pg-backup.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gui): cópia de segurança das bases do PostgreSQL`

---

### Task 10: Compose, chart e Kubernetes

**Files:** Create `deploy/helm/archlens/templates/migrate-job.yaml`, `deploy/compose/exemplo/banco.sql`; Modify `deploy/compose/{exemplo,producao}/*`, `deploy/compose/LEIA-ME.md`, `deploy/helm/archlens/{values.yaml,values.schema.json,templates/_helpers.tpl,templates/NOTES.txt}`, `scripts/licenses.mjs` se o teste pedir, `deploy/tests/{image,compose,compose-config,chart,kind}.test.mjs`

**Interfaces — Produces:** no chart, `database.migrate.enabled` (padrão `false`), `database.adminSecret` (nome de um Secret que já existe) e `database.ca` (`configMap`, `key`), montado em `/database-ca`.

- [ ] **Step 1: testes que falham**

```js
// chart.test.mjs
test('o Job de migração roda antes de instalar e de atualizar, e só ele recebe o segredo de administração');
test('sem database.migrate, não há Job; com ele e sem adminSecret, recusa dizendo o campo');
test('endereço do banco escrito em config.databases é recusado, sem repeti-lo');
// compose-config.test.mjs
test('produção: o serviço "banco-migrar" roda uma vez, antes do archlens, e só existe no perfil "postgres"');
// compose.test.mjs
test('o exemplo sobe com uma segunda base no PostgreSQL; edi grava nela, e ela continua depois de parar e subir');
test('o banco do exemplo não abre porta na máquina');
// kind.test.mjs
test('migrar uma base do volume para o PostgreSQL: zero réplicas, pod temporário, troca da entrada, e a tela mostra a mesma base');
test('um Job que falha não troca a versão que está no ar');
// image.test.mjs
test('archlens db check e store copy rodam na imagem, com a raiz só de leitura');
```

- [ ] **Step 2:** rodar os que não pedem Docker — Expected: FAIL. Os de Compose e kind rodam no CI; aqui, com o Docker, o que for possível.
- [ ] **Step 3: implementar.** O Job é um gancho `pre-install,pre-upgrade`, com o mesmo perfil de segurança do Deployment, `backoffLimit: 2` e a configuração em um ConfigMap do próprio gancho, porque o do chart ainda não existe na primeira instalação. Pela mesma razão, ele usa a conta de serviço padrão, sem token montado. Recebe também o `existingSecret`: as permissões são dadas ao usuário do endereço da aplicação. `banco.sql` cria os dois papéis do exemplo; o guia usa o mesmo SQL. O teste com kind usa `postgres:18` num pod.
- [ ] **Step 4:** `node --test deploy/tests/chart.test.mjs deploy/tests/compose-config.test.mjs` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat(deploy): PostgreSQL no Compose e no chart`

---

### Task 11: medir, guiar e registrar

**Files:** Create `docs/desempenho/medicao-7.md`; Modify `docs/{servidor,GUI,modelo-de-ameacas}.md`, `README.md`, `CHANGELOG.md`, `docs/superpowers/roadmap.md`, `docs/superpowers/roadmap-produto/{README,P12-conectores-remotos,P16-primario-e-replicas,P17-api-remota-e-clientes}.md`

- [ ] **Step 1: medir** na base de 14 mil elementos, três rodadas, com o banco ao lado e com 5 ms de rede (`test-proxy` com atraso): abrir, conferir sem mudança, conferir com uma mudança, aplicar uma edição, carregar por `store copy`, memória do processo da base. Comparar com json na mesma máquina. Critério: conferir sem mudança em até 50 ms com 5 ms de rede; aplicar não mais lento que em json no banco ao lado. Fora disso, achar a causa antes de concluir.
- [ ] **Step 2: desempenho de quem não usa banco:** o `bench` de gestos da `medicao-6.md`, contra `origin/next`. Critério: nada pior fora da variação.
- [ ] **Step 3: `servidor.md`,** parte nova "PostgreSQL": preparar (banco, dois papéis, SQL pronto, TLS, PgBouncer, administração em conexão direta), conectar, migrar (ensaiar, parar, copiar, trocar a entrada, subir, `--verify`, arquivar a pasta) em Compose e Kubernetes, voltar atrás, cópias (as do archlens e as do banco, e o que só as do banco têm), banco fora do ar, e consultar pelas skills numa exportação em markdown **só para leitura**. Cada comando do guia é rodado como está escrito.
- [ ] **Step 4: os outros.** `modelo-de-ameacas.md`: credenciais, RLS e o que o papel da aplicação alcança. P16 e P17: "fora do ar não é removido": réplica nunca é esvaziada porque o primário não respondeu, e a lista de ferramentas do MCP não muda quando a base cai. P12 e roadmap: entrega 2 concluída.
- [ ] **Step 5:** `npm run ci`, `npm run gui:test`, `node --test apps/gui/server/pg-*.test.mjs`, `npm --prefix apps/gui run test:e2e`, `npm run check-docs` — Expected: PASS. `git checkout -- examples` se a suíte os tiver regravado.
- [ ] **Step 6:** Commit: `docs: PostgreSQL no servidor, da preparação à volta`

## Critérios do spec e onde são provados

| Critério | Prova |
|---|---|
| Contrato em PostgreSQL 16 e 18, direto e por PgBouncer | Tarefa 5, Step 1, nos jobs da Tarefa 3 |
| Ida e volta em json e markdown, na mesma ordem; `app:loja/web` | Tarefas 8 e 9 |
| Derrubar em cada passo | Tarefa 6 |
| Isolamento e teste de esquema | Tarefa 3 |
| Banco fora ao subir | Tarefa 7 |
| Nada de endereço, usuário ou senha | Tarefas 2, 3, 4 e 7 |
| Plugin sem as dependências da GUI | Tarefa 4, e o job `Núcleo e CLI` |
| Medido com e sem 5 ms de rede | Tarefa 11 |
| Migração no Compose e no Kubernetes | Tarefas 10 e 11 |

**No PR:** "archlens-ask: sem impacto". Impacto na GUI: servidor e a mensagem da confirmação perdida; iframe, `viewData` e cliente do diagrama não mudam. Os jobs `PostgreSQL (16)` e `PostgreSQL (18)` são novos: para serem obrigatórios, o dono os acrescenta às regras da branch.
