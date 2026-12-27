import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { plan, answersOf, show } from '../scripts/lib/api.ts';
import { resolveBase, openStore } from '../scripts/lib/store/index.ts';
import { saveFolder } from '../scripts/lib/store/folder.ts';
import { hashRaw } from '../scripts/lib/merge.ts';
import { diffRaw } from '../scripts/lib/store/ops.ts';
import { asBase, matchSnapshot } from './helpers.mjs';
import { memoryBase } from './memory-connector.mjs';

const TODAY = { today: '2026-10-01' };
const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
const dir = fileURLToPath(new URL('../examples/telemedicina/', import.meta.url));
const tele = async () => (await openStore(resolveBase('ARCHITECTURE.md', { cwd: dir })).read()).raw;
const delta02 = () => JSON.parse(readFileSync(new URL('../examples/telemedicina/delta-02.json', import.meta.url)));
const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));

const fill = (p, byN) => { for (const it of p.items) if (it.n in byN && 'resolution' in it) it.resolution = byN[it.n]; return p; };
/** Telemedicina delta-02, answered in rounds like the skill does: 3 take, 5 same → re-plan → 6 keep, 12 yes. */
async function telePlans() {
  const mem = memoryBase(await tele());
  const d = delta02();
  const open = (await plan(mem, d, TODAY)).plan;
  const second = (await plan(mem, d, { ...TODAY, answers: answersOf(fill(structuredClone(open), { 3: 'take', 5: 'same' })).answers })).plan;
  const final = (await plan(mem, d, { ...TODAY, answers: answersOf(fill(structuredClone(second), { 6: 'keep', 12: 'yes' })).answers })).plan;
  assert.equal(final.state, 'final');
  return { mem, open, second, final };
}
const removalPlan = async () => {
  const mem = memoryBase(shop());
  const d = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'limpeza', date: '2026-10-01' }, summary: 'Remove a API e liga o cliente ao gateway',
    model: { elements: [], relationships: [{ from: 'cliente', to: 'pagamentos', type: 'uses', description: 'Paga direto' }] },
    ops: [{ op: 'remove', id: 'loja.api' }] };
  const open = (await plan(mem, d, TODAY)).plan;
  const p = (await plan(mem, d, { ...TODAY, answers: answersOf(fill(open, Object.fromEntries(open.items.filter(i => i.op === 'remove').map(i => [i.n, 'yes'])))).answers })).plan;
  assert.equal(p.state, 'final');
  return { mem, p };
};

test('the final telemedicina delta-02 report matches the snapshot', async () => {
  const { mem, final } = await telePlans();
  matchSnapshot(await show(mem, final), 'show-telemedicina-final.md');
});

test('the open telemedicina delta-02 report lists pending decisions with their options', async () => {
  const { mem, second } = await telePlans();
  const md = await show(mem, second);
  assert.match(md, /## Decisões pendentes/);
  assert.match(md, /→ keep \| take/);
  assert.match(md, /\*\*aberto\*\*/);
  matchSnapshot(md, 'show-telemedicina-open.md');
  const { open } = await telePlans();
  assert.match(await show(mem, open), /→ same \| different/);
});

test('a report with removals and relationships matches the snapshot', async () => {
  const { mem, p } = await removalPlan();
  const md = await show(mem, p);
  assert.match(md, /## Removidos/);
  assert.match(md, /## Relações/);
  matchSnapshot(md, 'show-removal.md');
});

test('header and totals', async () => {
  const { mem, final } = await telePlans();
  const lines = (await show(mem, final)).split('\n');
  assert.equal(lines[0], `# Plano: ${final.delta.summary}`);
  assert.match(lines[2], /^Base `architecture` .* \*\*final\*\*$/);
  assert.match(lines[4], /^\*\*\+\d+ elementos · ~\d+ alterados · −\d+ removido\(s\) · relações \+\d+ −\d+\*\*$/);
  const open = (await telePlans()).open;
  assert.match((await show(mem, open)).split('\n')[2], /\*\*aberto\*\*$/);
});

test('changed lines show old → new per field, aliases as + additions', async () => {
  const { mem, final } = await telePlans();
  assert.match(await show(mem, final), /- \*\*Worker de Notificações\*\* \(`tele.notificador`\): technology `[^`]+` → `Node.js 22`/);
  const base = await tele();
  base.model.elements.find(e => e.id === 'tele').aliases = ['plataforma'];
  const m = memoryBase(base);
  const d = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'x', date: '2026-10-01' }, summary: 's',
    model: { elements: [{ id: 'tele', type: 'application-component', aliases: ['teleconsulta'] }], relationships: [] } };
  assert.match(await show(m, (await plan(m, d, TODAY)).plan), /aliases \+ `teleconsulta`/);
});

test('empty sections are omitted', async () => {
  const m = memoryBase(shop());
  const d = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'x', date: '2026-10-01' }, summary: 'só um',
    model: { elements: [{ id: 'loja.cache', type: 'c4:container', name: 'Cache', parent: 'loja' }], relationships: [] } };
  const md = await show(m, (await plan(m, d, TODAY)).plan);
  assert.match(md, /## Novos/);
  for (const s of ['Decisões pendentes', 'Decisões', 'Alterados', 'Removidos', 'Relações', 'Visões']) assert.ok(!md.includes(`## ${s}`), s);
});

test('a changed base is flagged in the first line', async () => {
  const { final } = await telePlans();
  const moved = await tele();
  moved.model.elements.push({ id: 'zz', type: 'application-component', name: 'Zz' });
  const md = await show(memoryBase(moved), final);
  assert.match(md.split('\n')[0], /^> Atenção: a base mudou/);
  assert.ok(!/^> Atenção/.test(await show((await telePlans()).mem, final)));
});

test('an old plan without storeVersion is stale when its baseHash no longer matches', async () => {
  const { final } = await telePlans();
  const { storeVersion, ...old } = final;
  old.baseHash = hashRaw(await tele());
  const moved = await tele();
  moved.model.elements.push({ id: 'zz', type: 'application-component', name: 'Zz' });
  assert.equal((await show(memoryBase(moved), old, { format: 'json' })).stale, true);
  assert.equal((await show(memoryBase(await tele()), old, { format: 'json' })).stale, false);
});

test('json format returns the structured data', async () => {
  const { mem, final } = await telePlans();
  const data = await show(mem, final, { format: 'json' });
  assert.equal(data.state, 'final');
  assert.equal(data.stale, false);
  assert.equal(data.title, final.delta.summary);
  assert.deepEqual(data.added.map(e => e.id), [...data.added.map(e => e.id)].sort());
  assert.ok(data.decisions.length && data.relationships.length);
  JSON.parse(JSON.stringify(data));
});

test('CLI: show prints markdown, --out writes it and --json gives valid JSON', async () => {
  const { mem, p } = await removalPlan();
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-show-'));
  saveFolder(join(tmp, 'architecture'), shop(), { notes: {} });
  writeFileSync(join(tmp, 'p.json'), JSON.stringify(p));
  const run = args => spawnSync(process.execPath, [CLI, ...args], { cwd: tmp, encoding: 'utf8' });
  const md = run(['show', 'architecture', 'p.json']);
  assert.equal(md.status, 0, md.stderr);
  assert.equal(md.stdout, await show(mem, p));
  const out = run(['show', 'architecture', 'p.json', '--out', 'f.md']);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(tmp, 'f.md'), 'utf8'), md.stdout);
  const js = run(['show', 'architecture', 'p.json', '--json']);
  assert.equal(JSON.parse(js.stdout).state, 'final');
  assert.match(run(['show', 'architecture']).stderr, /uso: archlens show/);
});

test('CLI: show of a plan made for a missing base prints the report and writes nothing', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-show-'));
  const run = args => spawnSync(process.execPath, [CLI, ...args], { cwd: tmp, encoding: 'utf8' });
  writeFileSync(join(tmp, 'd.json'), JSON.stringify({ 'archlens-delta': '1.0', name: 'Nova', source: { kind: 'manual', ref: 'k' },
    model: { elements: [{ id: 'sis', type: 'c4:softwareSystem', name: 'Sistema' }] } }));
  assert.equal(run(['plan', 'ARCHITECTURE.md', 'd.json', '--out', 'p.json']).status, 0);
  assert.deepEqual(readdirSync(tmp).sort(), ['d.json', 'p.json']);
  const r = run(['show', 'ARCHITECTURE.md', 'p.json']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Sistema/);
  assert.deepEqual(readdirSync(tmp).sort(), ['d.json', 'p.json']);
});

const docVault = async docs => {
  const d = mkdtempSync(join(tmpdir(), 'archlens-doc-report-'));
  writeFileSync(join(d, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  const c = openStore(resolveBase(d));
  await c.apply(diffRaw(await c.read(), { raw: shop(), notes: {}, docs }), { baseVersion: await c.version() });
  return openStore(resolveBase(d));
};
const docDelta = (...docs) => ({ 'archlens-delta': '1.0', summary: 'Documenta a API', docs });

test('o relatório da pergunta de documentação mostra as linhas antigas e novas', async () => {
  const store = await docVault({ 'loja.api': 'comum\nantigo' });
  const { plan: p } = await plan(store, docDelta({ id: 'loja.api', text: 'comum\nnovo' }), TODAY);
  const md = await show(store, p);
  assert.match(md, /## Decisões pendentes\n- 1\. documentação de loja\.api: o texto existente será trocado/);
  assert.match(md, /## Documentação\n- \*\*API\*\* \(`loja\.api`\): troca do texto\n\n```diff\n {2}comum\n- antigo\n\+ novo\n```/);
  const data = await show(store, p, { format: 'json' });
  assert.deepEqual(data.docs, [{ id: 'loja.api', name: 'API', kind: 'replace', resolution: null, diff: [
    { sign: ' ', line: 'comum' }, { sign: '-', line: 'antigo' }, { sign: '+', line: 'novo' }] }]);
});

test('o relatório lista o texto novo e a limpeza, sem o que não muda nem o que foi mantido', async () => {
  const store = await docVault({ 'loja.api': 'A', 'loja.web': 'igual', 'pagamentos': 'fica' });
  const d = docDelta({ id: 'loja.api', text: '' }, { id: 'loja.web', text: 'igual' }, { id: 'cliente', text: 'Novo' }, { id: 'pagamentos', text: 'outro' });
  const open = (await plan(store, d, TODAY)).plan;
  const byId = Object.fromEntries(open.items.filter(i => i.class === 'conflict').map(i => [i.target, i.n]));
  const { plan: p } = await plan(store, d, { ...TODAY, answers: answersOf(fill(structuredClone(open), { [byId['loja.api']]: 'take', [byId.pagamentos]: 'keep' })).answers });
  assert.equal(p.state, 'final');
  const { docs } = await show(store, p, { format: 'json' });
  assert.deepEqual(docs.map(x => [x.id, x.kind]), [['cliente', 'new'], ['loja.api', 'clear']]);
  assert.match(await show(store, p), /\(`cliente`\): texto novo/);
  assert.match(await show(store, p), /\(`loja\.api`\): limpeza do texto/);
});

test('um plano sem documentação não ganha seção no relatório', async () => {
  const { mem, final } = await telePlans();
  const md = await show(mem, final);
  assert.ok(!md.includes('## Documentação'));
  assert.deepEqual((await show(mem, final, { format: 'json' })).docs, []);
});

test('elemento sem nome aparece no relatório pelo id', async () => {
  const base = { archlens: '2.0', name: 'x', model: { elements: [{ id: 'a', type: 'node' }], relationships: [] } };
  const d = { 'archlens-delta': '1.0', model: { elements: [{ id: 'b', type: 'archimate:node' }] }, ops: [{ op: 'remove', id: 'a' }] };
  const mem = memoryBase(base);
  const text = await show(mem, (await plan(mem, d, TODAY)).plan);
  assert.doesNotMatch(text, /undefined/);
  assert.match(text, /\| b \| b \| node \|/);
  assert.match(text, /- \*\*a\*\* \(`a`\): node/);
});
