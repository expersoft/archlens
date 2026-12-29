import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { query } from '../scripts/lib/api.ts';
import { normalizeModel } from '../scripts/lib/model.ts';
import { viewAnswer, formatViewAnswer, elementCard } from '../scripts/lib/query-md.ts';
import { resolveBase, openStore } from '../scripts/lib/store/index.ts';
import { matchSnapshot } from './helpers.mjs';
import { memoryBase } from './memory-connector.mjs';

const CLI = fileURLToPath(new URL('../scripts/archlens.mjs', import.meta.url));
// Frozen copy: examples/ is living documentation, snapshots must not move with it (tests/fixtures/loja-online/README.md).
const BASE = fileURLToPath(new URL('./fixtures/loja-online/architecture', import.meta.url));
const open = () => openStore(resolveBase(BASE, { cwd: BASE }));
const model = async () => normalizeModel((await open().read()).raw);
const run = args => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('container view matches the snapshot', async () => {
  const md = await query(open(), { spec: { notation: 'c4', level: 'container', scope: 'loja' } });
  matchSnapshot(md, 'query-container.md');
});

test('product-support view matches the snapshot', async () => {
  matchSnapshot(await query(open(), { view: 'suporte-venda-online' }), 'query-product-support.md');
});

test('impact view renders the matrix as a markdown table', async () => {
  const md = await query(open(), { view: 'impacto-api-pedidos' });
  matchSnapshot(md, 'query-impact.md');
  assert.match(md, /^## Matriz de dependência/m);
  assert.match(md, /\| Elemento \| Tipo \| Camada \| Relação \| Dist\. \| Caminho \|/);
});

test('sections follow layers for ArchiMate and levels for C4', async () => {
  const arch = viewAnswer(await model(), { key: 'x', notation: 'archimate', viewpoint: 'layered', anchor: 'loja.pedidos' });
  assert.deepEqual(arch.sections.map(s => s.label), ['Negócio', 'Aplicação', 'Tecnologia'].filter(l => arch.sections.some(s => s.label === l)));
  assert.ok(arch.sections.length >= 2);
  const c4 = viewAnswer(await model(), { key: 'c', notation: 'c4', level: 'container', scope: 'loja' });
  assert.deepEqual(c4.sections.map(s => s.label), ['Pessoas', 'Sistemas de software', 'Contêineres']);
  assert.deepEqual(Object.keys(c4.sections[0].rows[0]), ['id', 'name', 'type', 'kind', 'status', 'technology']);
});

test('a view with more than 40 nodes ends with a note to cut it', async () => {
  const answer = viewAnswer(await model(), { key: 'tudo', notation: 'archimate', viewpoint: 'layered' });
  assert.ok(answer.sections.flatMap(s => s.rows).length > 40);
  assert.match(answer.notes[0], /mais de 40 nós.*focus|recort/i);
  assert.match(formatViewAnswer(answer).trimEnd().split('\n').pop(), /recort/i);
});

test('markdown table cells escape the pipe', () => {
  const answer = { title: 'T', spec: {}, sections: [{ label: 'S', rows: [{ id: 'a', name: 'A | B', type: 't', kind: null, status: 'active', technology: 'x|y' }] }], edges: [], notes: [] };
  assert.match(formatViewAnswer(answer), /\| A \\\| B \| t \| active \| x\\\|y \|/);
});

test('an unknown view key fails with the message selectSpecs uses today', async () => {
  await assert.rejects(() => query(open(), { view: 'nao-existe' }), e => e.code === 'E_QUERY_VIEW' && e.message === 'E_QUERY_VIEW: visão "nao-existe" não existe (veja "archlens views")');
  await assert.rejects(() => query(open(), {}), e => e.code === 'E_QUERY_INPUT');
  const r = run(['query', BASE, '--view', 'nao-existe']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /visão "nao-existe" não existe/);
});

test('query --view prints markdown by default, --format json gives the structure, and the base is untouched', async () => {
  const before = await open().version();
  const r = run(['query', BASE, '--view', 'containers']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, await query(open(), { view: 'containers' }));
  const j = run(['query', BASE, '--view', 'containers', '--format', 'json']);
  const data = JSON.parse(j.stdout);
  assert.ok(data.edges.length && data.edges[0].sentence);
  const out = join(mkdtempSync(join(tmpdir(), 'archlens-')), 'r.md');
  assert.equal(run(['query', BASE, '--view', 'containers', '--out', out]).status, 0);
  assert.equal(readFileSync(out, 'utf8'), r.stdout);
  assert.equal(await open().version(), before);
});

const ID = 'loja.pedidos';
const lojaMem = async (changelog) => { const raw = (await open().read()).raw; if (changelog) raw.changelog = changelog; return memoryBase(raw); };

test('the card of a container matches the snapshot', async () => {
  matchSnapshot(await query(open(), { element: ID, depth: 1 }), 'query-element-pedidos.md');
});

test('the card comes from one read of the base', async () => {
  const store = await lojaMem();
  await query(store, { element: ID });
  assert.deepEqual(store.calls, ['read']);
});

test('depth 2 adds an Em volta section with the second ring', async () => {
  assert.doesNotMatch(await query(await lojaMem(), { element: ID, depth: 1 }), /^## Em volta/m);
  const card = await query(await lojaMem(), { element: ID, depth: 2, format: 'json' });
  assert.ok(card.around.length > 0);
  assert.match(await query(await lojaMem(), { element: ID, depth: 2 }), /^## Em volta/m);
});

test('rounds list only changelog entries that cite the id', async () => {
  const e = (id, extra) => ({ id, date: '2026-10-0' + id.slice(-1), summary: 's' + id, added: [], changed: [], removed: [], status: {}, decisions: [], ...extra });
  const card = await query(await lojaMem([
    e('r1', { added: [ID] }), e('r2', { changed: [ID] }), e('r3', { removed: [ID] }), e('r4', { status: { [ID]: 'deprecated' } }),
    e('r5', { decisions: [`duplicata descartada: ${ID} ≠ x`] }), e('r6', { added: ['outro'], decisions: [`${ID}.repo`] }),
  ]), { element: ID, format: 'json' });
  assert.deepEqual(card.rounds.map(r => r.id), ['r1', 'r2', 'r3', 'r4', 'r5']);
});

test('an unknown id suggests similar names', async () => {
  await assert.rejects(async () => query(await lojaMem(), { element: 'loja.pedido' }),
    e => e.code === 'E_UNKNOWN_REF' && e.suggestions.some(s => s.id === ID) && e.message.includes(ID));
  await assert.rejects(async () => query(await lojaMem(), { element: 'zzz' }), e => e.code === 'E_UNKNOWN_REF' && e.suggestions.length === 0);
});

test('elementCard groups relationships by type and direction', async () => {
  const card = await query(open(), { element: ID, format: 'json' });
  assert.equal(card.element.id, ID);
  assert.equal(card.parent.id, 'loja');
  assert.ok(card.children.length >= 4);
  assert.ok(card.outgoing.serving && card.incoming.serving && card.incoming.realization);
  assert.ok(card.outgoing.serving[0].sentence);
  assert.equal(typeof elementCard, 'function');
});

test('query --element --via passes the types as a list', () => {
  const r = run(['query', BASE, '--element', ID, '--via', 'serving', '--format', 'json']);
  assert.equal(r.status, 0, r.stderr);
  const card = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(card.outgoing), ['serving']);
  assert.deepEqual(Object.keys(card.incoming), ['serving']);
  const md = run(['query', BASE, '--element', ID, '--depth', '2']);
  assert.match(md.stdout, /^# API de Pedidos/m);
  const bad = run(['query', BASE, '--element', 'nada']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /não existe na base/);
});

test('every query input error exits with 1', () => {
  assert.equal(run(['query', BASE]).status, 1);
  assert.equal(run(['query', BASE, '--view', 'x', '--format', 'xml']).status, 1);
  assert.equal(run(['query', BASE, '--element', 'nao.existe']).status, 1);
  assert.equal(run(['query', BASE, '--view', 'nao-existe']).stderr.includes('E_QUERY_VIEW: visão'), true);
});

test('query --element needs a depth that is an integer of 1 or more', () => {
  for (const d of ['0', '-1', '1.5', 'x']) {
    const r = run(['query', BASE, '--element', 'loja', '--depth', d]);
    assert.equal(r.status, 1, `depth ${d}`);
    assert.match(r.stderr, /--depth/);
  }
  assert.equal(run(['query', BASE, '--element', 'loja', '--depth', '2']).status, 0);
});

// --- Documentation of the node in the card. ---
const reading = change => { const store = open(); return { ...store, read: async () => ({ ...await store.read(), ...change }) }; };
const withDoc = text => reading({ docs: text === null ? {} : { [ID]: text } });

test('o cartão em markdown traz a documentação, sem wikilink e com os títulos abaixo da seção', async () => {
  const md = await query(withDoc('# Como funciona\n\nVeja [[loja/pagamentos|Pagamentos]] e [[loja.web]].\n\n## Limites'), { element: 'loja.pedidos' });
  const doc = md.slice(md.indexOf('## Documentação'));
  assert.ok(doc.includes('\n### Como funciona\n'));
  assert.ok(doc.includes('\n#### Limites\n'));
  assert.ok(doc.includes('Veja Pagamentos e loja.web.'));
});

test('o cartão de um nó sem texto não tem a seção Documentação', async () => {
  assert.ok(!(await query(withDoc(null), { element: 'loja.pedidos' })).includes('## Documentação'));
  assert.ok(!(await query(reading({ docs: undefined }), { element: 'loja.pedidos' })).includes('## Documentação'));
});

test('o cartão em json não lê nem traz a documentação', async () => {
  const store = reading({ docs: { get [ID]() { return assert.fail('leu a documentação'); } } });
  assert.ok(!JSON.stringify(await query(store, { element: 'loja.pedidos', format: 'json' })).includes('Documentação'));
});

test('docMax corta a documentação e termina com o aviso', async () => {
  const md = await query(withDoc('a'.repeat(30)), { element: 'loja.pedidos', docMax: 10 });
  assert.ok(md.includes(`\n${'a'.repeat(10)}\n`));
  assert.ok(!md.includes('a'.repeat(11)));
  assert.ok(md.trimEnd().endsWith('[documentação cortada em 10 caracteres]'));
  assert.ok(!(await query(withDoc('a'.repeat(10)), { element: 'loja.pedidos', docMax: 10 })).includes('cortada'));
});

test('docMax não parte um caractere em dois', async () => {
  const md = await query(withDoc(`abc${'😀'.repeat(5)}`), { element: 'loja.pedidos', docMax: 4 });
  assert.ok(md.includes('\nabc\n'));
});

test('a rodada que só mudou a documentação aparece no cartão do nó', async () => {
  const store = open();
  const round = { id: '2026-11-04-01', date: '2026-11-04', summary: 'texto da API', added: [], changed: [], removed: [], status: {}, decisions: [], docs: ['loja.pedidos'] };
  const { raw } = await store.read();
  const doc = reading({ raw: { ...raw, changelog: [...raw.changelog, round] } });
  const { rounds } = await query(doc, { element: 'loja.pedidos', format: 'json' });
  assert.deepEqual(rounds.at(-1), { id: round.id, date: round.date, summary: round.summary, how: ['documentação'] });
  assert.ok((await query(doc, { element: 'loja.pedidos' })).includes('- 2026-11-04-01 (2026-11-04): texto da API [documentação]'));
  assert.ok(!(await query(doc, { element: 'loja.web', format: 'json' })).rounds.some(r => r.id === round.id));
});

// --- query --element --doc: the text as the page holds it, the only copy a whole-text edit can start from. ---
const VAULT = fileURLToPath(new URL('../examples/loja-online-vault/architecture', import.meta.url));
const DOC_TEXT = '# Título\n\n## Seção\n\nLiga em [[application-component/gateway|Gateway]] e [[bp-checkout]].\n\n```bash\nif [[ -f x ]]; then\n```';
function vaultCopy(id, text) {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-qdoc-')), 'architecture');
  cpSync(VAULT, dir, { recursive: true });
  const page = join(dir, 'application-component', `${id}.md`);
  const t = readFileSync(page, 'utf8');
  const end = '<!-- archlens:end -->';
  writeFileSync(page, `${t.slice(0, t.indexOf(end) + end.length)}\n\n${text}\n`);
  return dir;
}

test('query --element --doc prints the text as it is, headings and wikilinks included', () => {
  const r = run(['query', vaultCopy('loja.pedidos', DOC_TEXT), '--element', 'loja.pedidos', '--doc']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${DOC_TEXT}\n`);
});

test('query --element --doc writes the text to --out', () => {
  const dir = vaultCopy('loja.pedidos', DOC_TEXT);
  const out = join(dirname(dir), 'doc.md');
  assert.equal(run(['query', dir, '--element', 'loja.pedidos', '--doc', '--out', out]).status, 0);
  assert.equal(readFileSync(out, 'utf8'), `${DOC_TEXT}\n`);
});

test('query --element --doc says so on a node without text, with nothing on stdout', () => {
  const dir = vaultCopy('loja.pedidos', '');
  const out = join(dirname(dir), 'doc.md');
  const r = run(['query', dir, '--element', 'loja.pedidos', '--doc', '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /"loja\.pedidos" não tem documentação/);
  assert.ok(!existsSync(out));
});

test('query --element --doc refuses a base without documentation, an unknown id and bad combinations', () => {
  const json = run(['query', BASE, '--element', 'loja.pedidos', '--doc']);
  assert.equal(json.status, 1);
  assert.match(json.stderr, /E_STORE_DOC.*store convert/);
  const unknown = run(['query', VAULT, '--element', 'nao.existe', '--doc']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /E_UNKNOWN_REF/);
  assert.match(run(['query', VAULT, '--view', 'x', '--doc']).stderr, /--doc.*--element/);
  assert.match(run(['query', VAULT, '--element', 'loja.pedidos', '--doc', '--format', 'json']).stderr, /--doc.*--format/);
});

test('vizinho sem nome aparece em "Em volta" pelo id', () => {
  const raw = { model: { elements: ['a', 'b', 'c'].map(id => ({ id, type: 'node' })), relationships: [{ from: 'a', to: 'b', type: 'flow' }, { from: 'b', to: 'c', type: 'flow' }] } };
  assert.deepEqual(elementCard({ raw }, 'a', { depth: 2 }).around.map(r => [r.id, r.name]), [['c', 'c']]);
});

test('cartão: a rodada diz quem a gravou, e a sem autor fica como era', async () => {
  const round = (id, extra) => ({ id, date: '2026-10-02', summary: 'Novo canal', added: ['loja'], ...extra });
  const base = await lojaMem([round('a', { author: 'Ana Souza' }), round('b'), round('c', { author: 7 }), round('d', { author: '' })]);
  const md = await query(base, { element: 'loja' });
  assert.match(md, /^- a \(2026-10-02\): Novo canal — por Ana Souza \[adicionado\]$/m);
  for (const id of 'bcd') assert.match(md, new RegExp(`^- ${id} \\(2026-10-02\\): Novo canal \\[adicionado\\]$`, 'm'));
  const { rounds } = await query(base, { element: 'loja', format: 'json' });
  assert.equal(rounds[0].author, 'Ana Souza');
  assert.ok(rounds.slice(1).every(r => !('author' in r)));
});
