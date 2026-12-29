// Who wrote: the name of the session in the round of the base, whatever the request says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';
import { scripted } from './ask/scripted.ts';
import { authorOf } from './auth/access.ts';
import { newDraft } from './plan/draft.ts';
import { startWithLogin } from './test-login.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PLAN = { maxRounds: 2, timeoutMs: 10000, maxTokens: 1000, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
const ANA = { sub: 'u-ana', name: 'Ana Souza', email: 'ana@exemplo.com', groups: ['e'] };
const BIA = { sub: 'u-bia', name: 'Bia Lima', email: 'bia@exemplo.com', groups: ['e'] };

function lojaCopy() {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-writes-')), 'architecture');
  cpSync(join(root, 'examples/loja-online/architecture'), dir, { recursive: true });
  return dir;
}
const deltaOf = id => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, author: 'Outra', model: { elements: [{ id, name: `Sistema ${id}`, type: 'application-component' }], relationships: [] } });
const post = (url, path, body, cookie) => fetch(`${url}/api/bases/loja/plan/${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const opened = async (url, id, cookie) => (await post(url, 'open', { draft: { ...newDraft({ id: 'loja', version: '' }), delta: deltaOf(id) } }, cookie)).json();
const lastRound = dir => JSON.parse(readFileSync(join(dir, 'changelog.json'), 'utf8')).at(-1);
const provider = () => Object.assign(scripted([]), { tools: true });
async function withLogin(fn, extra = {}) {
  const dir = lojaCopy();
  const s = await startWithLogin({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN }, access: { loja: { e: 'editor', l: 'leitor' } }, provider: provider(), ...extra });
  try { await fn({ ...s, dir }); } finally { await s.close(); }
}

const user = extra => ({ org: 'default', id: 'u-1', name: 'Ana', groups: [], ...extra });
test('authorOf: o nome da pessoa, e um email só até o @', () => {
  assert.deepEqual(authorOf(user({ name: 'Ana Souza', email: 'ana@exemplo.com' })), { name: 'Ana Souza', email: 'ana@exemplo.com' });
  assert.deepEqual(authorOf(user({ name: 'ana.souza@exemplo.com' })), { name: 'ana.souza' });
  assert.equal(authorOf(user({ name: '\n' })).name, 'u-1');
  assert.equal(authorOf(user({ name: '', id: 'ana@exemplo.com' })).name, 'ana');
  assert.equal(authorOf(user({ name: '@x', id: '\n' })), undefined);
});

test('com login, a rodada leva o nome de quem entrou, e o email não entra na base', () => withLogin(async ({ url, loginAs, dir }) => {
  const [ana, bia] = [await loginAs(ANA), await loginAs(BIA)];
  const first = await opened(url, 'novo-um', ana);
  assert.equal((await opened(url, 'novo-um', bia)).opsHash, first.opsHash, 'o que se confirma não depende de quem confirma');
  assert.equal((await post(url, 'apply', { draft: { ...first.draft, author: 'Outra' }, confirm: first.opsHash }, ana)).status, 400);
  const draft = { ...first.draft, plan: { ...first.draft.plan, author: 'Outra', entry: { ...first.draft.plan.entry, author: 'Outra' } } };
  const r = await post(url, 'apply', { draft, confirm: first.opsHash, author: 'Outra' }, ana);
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(lastRound(dir).author, 'Ana Souza');
  const second = await opened(url, 'novo-dois', bia);
  assert.equal((await post(url, 'apply', { draft: second.draft, confirm: second.opsHash }, bia)).status, 200);
  assert.equal(lastRound(dir).author, 'Bia Lima');
  assert.equal((await post(url, 'notes', { notes: 'Risco novo.', author: 'Outra' }, ana)).status, 200);
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())) {
    assert.doesNotMatch(readFileSync(join(f.parentPath, f.name), 'utf8'), /(ana|bia)@exemplo|"Outra"/, f.name);
  }
  const card = await (await fetch(`${url}/api/bases/loja/elements/novo-dois`, { headers: { cookie: ana } })).json();
  assert.equal(card.card.rounds.at(-1).author, 'Bia Lima');
}));

test('sem login, a rodada fica sem autor, como antes', async () => {
  const dir = lojaCopy();
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'loja', path: dir }], plan: PLAN }, provider: provider() });
  try {
    await srv.ready;
    const { draft, opsHash } = await opened(srv.url, 'novo-um');
    assert.equal((await post(srv.url, 'apply', { draft, confirm: opsHash, author: 'Outra' })).status, 200);
    assert.ok(!('author' in lastRound(dir)));
  } finally { await srv.close(); }
});
