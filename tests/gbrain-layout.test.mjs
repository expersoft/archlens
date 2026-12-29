import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadFolder } from '../scripts/lib/store/folder.ts';
import { vaultFiles, readVaultFiles } from '../scripts/lib/store/markdown.ts';
import { toGbrainFiles, fromGbrainFiles, readGbrainFiles, gbrainChanges, assertGbrainIds, gbrainSlug } from '../scripts/lib/store/gbrain-layout.ts';
import { canonicalJson } from '../scripts/lib/merge.ts';
import { applyOps } from '../scripts/lib/store/ops.ts';
import { randomOps, seeded } from './random-ops.mjs';
import { parse as parseYaml } from '../scripts/vendor/yaml/index.js';

const EXAMPLES = ['loja-online', 'telemedicina', 'repos'];
const base = name => loadFolder(new URL(`../examples/${name}/architecture`, import.meta.url).pathname);
const vaultOf = b => new Map([...vaultFiles(b, null)].filter(([, t]) => t !== null));
const fixture = name => readFileSync(new URL(`./fixtures/gbrain-layout/${name}`, import.meta.url), 'utf8');

// A small base: an element with a relationship and a child, one view, one note, a two-round changelog.
const small = () => {
  const raw = {
    archlens: '2.0', name: 'Loja', description: 'Base de teste',
    model: {
      elements: [
        { id: 'loja', type: 'application-component', name: 'Loja', description: 'A loja.' },
        { id: 'loja.pedidos', type: 'application-component', name: 'API de Pedidos', parent: 'loja' },
        { id: 'cliente', type: 'business-actor', name: 'Cliente' },
      ],
      relationships: [{ id: 'r1', from: 'loja.pedidos', type: 'serving', to: 'cliente', description: 'Atende' }],
    },
    views: [{ key: 'landscape', notation: 'c4', level: 'landscape', title: 'Panorama' }],
    changelog: [
      { id: '2026-10-01-01', date: '2026-10-01', summary: 'Primeira', added: ['loja', 'cliente'] },
      { id: '2026-10-02-01', date: '2026-10-02', summary: 'Pedidos', added: ['loja.pedidos'], changed: ['loja'], removed: ['velho'] },
    ],
  };
  return { raw, notes: { overview: '# Visão\n\nTexto.' } };
};
const smallVault = () => vaultOf(small());

test('readVaultFiles reads what readVault reads', () => {
  for (const name of EXAMPLES) {
    const b = base(name);
    const read = readVaultFiles(vaultOf(b));
    // The vault reads elements by id and writes the id every relationship gets; the json base keeps file order and bare ones.
    const key = r => `${r.from}|${r.type}|${r.to}|${r.description ?? ''}`;
    const norm = raw => canonicalJson({
      ...raw,
      model: {
        elements: [...raw.model.elements].sort((x, y) => (x.id < y.id ? -1 : 1)),
        relationships: raw.model.relationships.map(({ id, ...r }) => r).sort((x, y) => (key(x) < key(y) ? -1 : 1)),
      },
    });
    assert.equal(norm(read.raw), norm(b.raw), name);
    assert.deepEqual(read.notes, b.notes);
  }
});

test('toGbrainFiles then fromGbrainFiles is the identity', () => {
  for (const name of EXAMPLES) {
    const v = vaultOf(base(name));
    const back = fromGbrainFiles(toGbrainFiles(v, { prefix: 'archlens' }), { prefix: 'archlens' });
    assert.deepEqual([...back.keys()].sort(), [...v.keys()].sort(), name);
    for (const [rel, text] of v) assert.equal(back.get(rel), text, `${name}: ${rel}`);
  }
  const v = smallVault();
  const back = fromGbrainFiles(toGbrainFiles(v, { prefix: 'a/b' }), { prefix: 'a/b' });
  for (const [rel, text] of v) assert.equal(back.get(rel), text, rel);
});

test('layout snapshots', () => {
  const g = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  assert.equal(g.get('archlens/application-component/loja.pedidos.md'), fixture('element.md'));
  assert.equal(g.get('archlens/manifest.md'), fixture('manifest.md'));
  assert.equal(g.get('archlens/views/landscape.md'), fixture('view.md'));
  assert.equal(g.get('archlens/notes/overview.md'), fixture('note.md'));
  assert.equal(g.get('archlens/changelog.md'), fixture('changelog.md'));
});

test('the pack has prefixed path_prefixes and the four new page types; no lint config', () => {
  const g = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  const pack = parseYaml(g.get('archlens/gbrain-pack.yaml'));
  const prefixes = Object.fromEntries(pack.page_types.map(t => [t.name, t.path_prefixes]));
  assert.deepEqual(prefixes['application-component'], ['archlens/application-component/']);
  for (const t of ['archlens-manifest', 'archlens-view', 'archlens-note', 'archlens-changelog']) assert.ok(prefixes[t][0].startsWith('archlens/'), t);
  assert.ok(![...g.keys()].some(k => k.includes('markdownlint')));
});

test('every page carries the archlens tag', () => {
  const g = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  for (const [rel, text] of g) {
    if (!rel.endsWith('.md')) continue;
    const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
    assert.ok(fm.tags.includes('archlens'), rel);
  }
});

test('files outside the prefix are ignored', () => {
  const g = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  g.set('outro/application-component/intruso.md', '---\nid: intruso\ntype: application-component\n---\n');
  g.set('README.md', '# oi');
  g.set('archlens/solto.md', 'x');
  const back = fromGbrainFiles(g, { prefix: 'archlens' });
  assert.deepEqual([...back.keys()].filter(k => k.includes('intruso') || k === 'README.md' || k.includes('solto')), []);
  assert.equal(readVaultFiles(back).raw.model.elements.length, 3);
});

test('text written after the archlens block survives the round trip', () => {
  const v = smallVault();
  const rel = 'business-actor/cliente.md';
  v.set(rel, `${v.get(rel).replace(/\n$/, '')}\n\nAnotação humana.\n`);
  const g = toGbrainFiles(v, { prefix: 'archlens' });
  assert.match(g.get(`archlens/${rel}`), /Anotação humana\.\n\n<!-- timeline -->\n$/);
  assert.equal(fromGbrainFiles(g, { prefix: 'archlens' }).get(rel), v.get(rel));
});

test('every page ends with gbrain\'s timeline sentinel, and only that one is taken off on reading', () => {
  const v = smallVault();
  const rel = 'business-actor/cliente.md';
  v.set(rel, `${v.get(rel).replace(/\n$/, '')}\n\n## History\n\n- 2026-10-01: criado\n\n<!-- timeline -->\n`);
  const g = toGbrainFiles(v, { prefix: 'archlens' });
  for (const [path, text] of g) if (path.endsWith('.md')) assert.ok(text.endsWith('\n\n<!-- timeline -->\n'), path);
  assert.equal(fromGbrainFiles(g, { prefix: 'archlens' }).get(rel), v.get(rel)); // the one people wrote stays
});

test('frontmatter keys gbrain stamps are dropped on reading and refused as element fields', () => {
  const v = smallVault();
  const g = toGbrainFiles(v, { prefix: 'archlens' });
  const rel = 'archlens/business-actor/cliente.md';
  // What a put_page stamps (src/core/persistence/page-prepare.ts putProvenance, and trust_tier for a remote writer).
  const provenance = "trust_tier: agent_written\ningested_at: '2026-10-19T10:02:13.230Z'\nsource_kind: mcp:put_page\ningested_via: mcp:put_page\n";
  const stamped = new Map(g).set(rel, g.get(rel).replace(/^---\n/, `---\n${provenance}embed_skip: true\n`));
  assert.deepEqual(fromGbrainFiles(stamped, { prefix: 'archlens' }), fromGbrainFiles(g, { prefix: 'archlens' }));
  for (const key of ['trust_tier', 'source_kind', 'ingested_via']) {
    const raw = small().raw;
    raw.model.elements[0] = { ...raw.model.elements[0], [key]: 'x' };
    assert.throws(() => assertGbrainIds(raw), e => e.code === 'E_STORE_GBRAIN_RESERVED' && e.message.includes(key), key);
  }
});

test('date-like strings are quoted for gbrain, whose YAML reader takes them for timestamps; the vault keeps its bytes', () => {
  const b = small();
  b.raw.model.elements[2] = { ...b.raw.model.elements[2], since: '2026-10-18', properties: { implantado: '2026-01-05 08:00:00', codigo: '0b101', inicio: '2026-1-5T8:00:00Z', texto: 'normal' } };
  b.raw.views[0].title = '2026-10-18';
  const v = vaultOf(b);
  assert.match(v.get('business-actor/cliente.md'), /^since: 2026-10-18$/m); // the markdown connector writes as before
  const g = toGbrainFiles(v, { prefix: 'archlens' });
  const page = g.get('archlens/business-actor/cliente.md');
  for (const line of ['since: "2026-10-18"', '  implantado: "2026-01-05 08:00:00"', '  codigo: "0b101"', '  inicio: "2026-1-5T8:00:00Z"', '  texto: normal']) {
    assert.ok(page.split('\n').includes(line), `${line}\n${page}`);
  }
  assert.match(g.get('archlens/views/landscape.md'), /^title: "2026-10-18"$/m);
  assert.deepEqual(fromGbrainFiles(g, { prefix: 'archlens' }), v);
});

test('ids that are not gbrain slugs are refused', () => {
  const raw = small().raw;
  raw.model.elements.push({ id: 'Loja.Pedidos', type: 'application-component', name: 'x' }, { id: 'pagamento-crédito', type: 'application-service', name: 'y' });
  assert.throws(() => assertGbrainIds(raw), e => e.code === 'E_STORE_GBRAIN_SLUG' && e.message.includes('Loja.Pedidos') && e.message.includes('pagamento-crédito')
    && !/e espaços/.test(e.message) && /sem acentos[^]*sem espaços/.test(e.message)); // spaces are refused too
  raw.model.elements.splice(-2, 2, { id: 'loja pedidos', type: 'application-component', name: 'x' });
  assert.throws(() => assertGbrainIds(raw), e => e.code === 'E_STORE_GBRAIN_SLUG' && e.message.includes('"loja pedidos"'));
  assert.doesNotThrow(() => assertGbrainIds(small().raw));
  for (const name of EXAMPLES) assert.doesNotThrow(() => assertGbrainIds(base(name).raw), name);
});

test('reserved names are refused', () => {
  const raw = small().raw;
  raw.model.elements.push({ id: 'index', type: 'application-component', name: 'x' });
  assert.throws(() => assertGbrainIds(raw), e => e.code === 'E_STORE_GBRAIN_RESERVED');
});

test('gbrainSlug ports slugifySegment', () => {
  assert.equal(gbrainSlug('Pagamento Crédito'), 'pagamento-credito');
  assert.equal(gbrainSlug('  a__b..c  --d '), 'a__b..c-d');
  assert.equal(gbrainSlug('loja.pedidos'), 'loja.pedidos');
  assert.equal(gbrainSlug('日本語 x!'), '日本語-x');
});

test('the text of a removed element travels vault -> gbrain -> vault under notes/removidos/', () => {
  const v = smallVault();
  const rel = 'business-actor/cliente.md';
  v.set(rel, `${v.get(rel).replace(/\n$/, '')}\n\nAnotação humana.\n`);
  const { raw, ctx } = readVaultFiles(v);
  raw.model.elements = raw.model.elements.filter(e => e.id !== 'cliente');
  raw.model.relationships = [];
  const after = vaultFiles({ raw, notes: {} }, { ctx }, { exists: () => false });
  assert.match(after.get('notes/removidos/business-actor/cliente.md'), /Anotação humana\./);
  const vault = new Map([...after].filter(([, t]) => t !== null));
  const g = toGbrainFiles(vault, { prefix: 'archlens' });
  assert.match(g.get('archlens/notes/removidos/business-actor/cliente.md'), /^---\ntype: archlens-note\n[\s\S]*Anotação humana\./);
  const back = fromGbrainFiles(g, { prefix: 'archlens' });
  assert.equal(back.get('notes/removidos/business-actor/cliente.md'), vault.get('notes/removidos/business-actor/cliente.md'));
});

test('the pack carries the extra page types even without a prefix', () => {
  const pack = parseYaml(toGbrainFiles(smallVault(), { prefix: '' }).get('gbrain-pack.yaml'));
  assert.ok(pack.page_types.some(t => t.name === 'archlens-changelog'));
});

test('página com YAML inválido no cabeçalho recusa dizendo qual página é', () => {
  for (const rel of ['application-component/loja.md', 'notes/overview.md', 'views/landscape.md']) {
    const files = toGbrainFiles(smallVault(), { prefix: 'archlens' });
    const text = files.get(`archlens/${rel}`);
    files.set(`archlens/${rel}`, text.replace(/^---\n/, '---\nquebrado: A: : x\n'));
    assert.throws(() => fromGbrainFiles(files, { prefix: 'archlens' }), e => e.code === 'E_STORE_MD' && e.message.includes(rel) && /YAML inválido/.test(e.message), rel);
  }
});

test('outputs in the shared manifest (left by a 0.x convert) is not read: it is of each folder', () => {
  const g = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  const manifest = g.get('archlens/manifest.md');
  g.set('archlens/manifest.md', manifest.replace(/^(\s*)"name":/m, '$1"outputs": ["document"],\n$&'));
  assert.notEqual(g.get('archlens/manifest.md'), manifest);
  const { raw, ctx } = readVaultFiles(fromGbrainFiles(g, { prefix: 'archlens' }));
  assert.equal(raw.outputs, undefined);
  assert.equal(ctx.outputs, undefined);
});

test('readGbrainFiles lê o mesmo que passar pelo vault', () => {
  const same = (files, label) => {
    const flat = fromGbrainFiles(files, { prefix: 'archlens' });
    const { base: b, kept } = readGbrainFiles(files, { prefix: 'archlens' });
    assert.deepEqual(b, readVaultFiles(flat), label);
    for (const [rel, text] of kept) assert.equal(text, flat.get(rel), `${label}: ${rel}`);
    assert.deepEqual([...kept.keys()].sort(), [...flat.keys()].filter(r => r.startsWith('notes/')).sort(), label);
  };
  for (const name of EXAMPLES) same(toGbrainFiles(vaultOf(base(name)), { prefix: 'archlens' }), name);
  const files = toGbrainFiles(smallVault(), { prefix: 'archlens' });
  const at = 'archlens/application-component/loja.md';
  files.set(at, files.get(at).replace('---\n', '---\nslug: x\ncaptured_at: 2026-10-01\nsource_kind: put_page\n').replace('<!-- archlens:end -->\n', '<!-- archlens:end -->\n\nEscrito por uma pessoa.\n\n## Timeline\n\n- 2026-10-01 nota\n'));
  files.set('archlens/notes/removidos/node/velho.md', '---\ntype: archlens-note\n---\n# Velho ("velho")\n\nTexto guardado.\n');
  files.set('archlens/views/outra.md', files.get('archlens/views/landscape.md').replace('position: 0', 'position: 1').replace('"key": "landscape"', '"key": "outra"'));
  files.set('archlens/business-actor/LEIAME.txt', 'de outro'); // foreign
  same(files, 'com campos do gbrain, texto, removidos e visões');
  assert.match(readGbrainFiles(files, { prefix: 'archlens' }).base.ctx.pages.get('loja').userText, /## Timeline/);

  const refused = [
    ['YAML inválido', new Map([...files, [at, files.get(at).replace('id: loja', 'id: [loja')]])],
    ['sem frontmatter', new Map([...files, [at, 'nada']])],
    ['maiúsculas', new Map([...files, ['archlens/application-component/LOJA.md', files.get(at).replace('id: loja', 'id: LOJA')]])],
    ['sem bloco', new Map([...files, ['archlens/manifest.md', '---\ntype: x\n---\n']])],
  ];
  const errorOf = fn => { try { fn(); } catch (e) { return [e.code, e.message]; } return null; };
  for (const [label, broken] of refused) {
    const was = errorOf(() => readVaultFiles(fromGbrainFiles(broken, { prefix: 'archlens' })));
    assert.ok(was, label);
    assert.deepEqual(errorOf(() => readGbrainFiles(broken, { prefix: 'archlens' })), was, label);
  }
});

test('gravar no gbrain só o que a mudança toca dá os mesmos bytes que montar tudo', () => {
  const prefix = 'archlens', seed = 20261228, random = seeded(seed);
  let files = toGbrainFiles(vaultOf(base('loja-online')), { prefix });
  for (let done = 0, step = 0; done < 200; step++) {
    const cur = { files, ...readGbrainFiles(files, { prefix }) };
    const ops = randomOps(cur.base, random, 1 + Math.floor(random() * 5), step);
    const next = applyOps(cur.base, ops);
    const { out } = gbrainChanges(cur, next, ops, { prefix });
    // the whole base, through the vault
    const flat = fromGbrainFiles(files, { prefix });
    const vault = new Map(flat);
    for (const [rel, text] of vaultFiles(next, cur.base, { read: rel => flat.get(rel) })) if (text === null) vault.delete(rel); else vault.set(rel, text);
    const whole = toGbrainFiles(vault, { prefix });
    const some = new Map(files);
    for (const [rel, text] of out) {
      assert.notEqual(files.get(rel), text, `${rel} não muda`);
      if (text === null) some.delete(rel); else some.set(rel, text);
    }
    const sorted = m => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)));
    assert.deepEqual(sorted(some), sorted(whole), `semente ${seed}, passo ${step}: ${JSON.stringify(ops).slice(0, 600)}`);
    files = some;
    done += ops.length;
  }
});

test('gbrain: relação escrita à mão na página de outro elemento não se perde nem se repete', () => {
  const prefix = 'archlens';
  const files = toGbrainFiles(smallVault(), { prefix });
  const at = 'archlens/application-component/loja.md';
  files.set(at, files.get(at).replace('id: loja\n', 'id: loja\nrelationships:\n  - {id: solta, from: cliente, type: association, to: loja}\n'));
  for (const [ops, left] of [
    [[{ op: 'upsertElement', element: { id: 'loja', type: 'application-component', name: 'Loja', description: 'Nova.' } }], 1],
    [[{ op: 'upsertElement', element: { id: 'cliente', type: 'business-actor', name: 'Cliente', description: 'Nova.' } }], 1],
    [[{ op: 'removeRelationship', id: 'solta' }], 0],
  ]) {
    const cur = { files, ...readGbrainFiles(files, { prefix }) };
    const { out } = gbrainChanges(cur, applyOps(cur.base, ops), ops, { prefix });
    const after = readGbrainFiles(new Map([...files, ...out]), { prefix }).base;
    assert.equal(after.raw.model.relationships.filter(r => r.id === 'solta').length, left, JSON.stringify(ops));
  }
});

test('gbrain: a ordem lida das visões não muda quando uma entra ou sai, mesmo com posições mexidas à mão', () => {
  const prefix = 'archlens', at = key => `${prefix}/views/${key}.md`;
  const b = small();
  b.raw.views = ['a', 'b', 'c'].map(key => ({ key, notation: 'c4', level: 'landscape', title: key }));
  const start = toGbrainFiles(vaultOf(b), { prefix });
  const keys = files => readGbrainFiles(files, { prefix }).base.raw.views.map(v => v.key);
  const write = (files, ...ops) => {
    const cur = { files, ...readGbrainFiles(files, { prefix }) };
    const { out } = gbrainChanges(cur, applyOps(cur.base, ops), ops, { prefix });
    const after = new Map(files);
    for (const [rel, text] of out) if (text === null) after.delete(rel); else after.set(rel, text);
    return { out, after };
  };
  const byHand = (key, was, now) => { const text = start.get(at(key)); assert.ok(text.includes(was)); return new Map(start).set(at(key), text.replace(was, now)); };

  const loose = byHand('b', 'position: 1\n', '');
  assert.deepEqual(keys(loose), ['a', 'c', 'b']);
  assert.deepEqual(keys(write(loose, { op: 'putView', view: { key: 'd', notation: 'c4', level: 'landscape', title: 'd' } }).after), ['a', 'c', 'b', 'd']);

  const far = byHand('a', 'position: 0\n', 'position: 9\n');
  assert.deepEqual(keys(far), ['b', 'c', 'a']);
  assert.deepEqual(keys(write(far, { op: 'removeView', key: 'c' }).after), ['b', 'a']);

  const { out } = write(loose, { op: 'upsertElement', element: { id: 'cliente', type: 'business-actor', name: 'Cliente', description: 'Nova.' } });
  assert.deepEqual([...out.keys()].filter(rel => rel.includes('/views/')), [], 'quem só edita um elemento não toca as visões');
});

test('histórico: a linha da rodada diz quem a gravou, e a página volta a ser a mesma rodada', () => {
  const b = small();
  const last = b.raw.changelog.length - 1;
  const pageOf = author => {
    const raw = { ...b.raw, changelog: b.raw.changelog.map((r, i) => (i === last && author !== undefined ? { ...r, author } : r)) };
    const files = toGbrainFiles(vaultOf({ ...b, raw }), { prefix: 'archlens' });
    return { raw, files, lines: files.get('archlens/changelog.md').split('\n').filter(l => l.startsWith('- **')) };
  };
  const plain = pageOf().lines;
  const signed = pageOf('Ana [Souza]');
  assert.deepEqual(signed.lines.slice(0, last), plain.slice(0, last));
  assert.match(signed.lines[last], / — por Ana Souza/);
  assert.equal(signed.lines[last].replace(' — por Ana Souza', ''), plain[last]);
  assert.deepEqual(readGbrainFiles(signed.files, { prefix: 'archlens' }).base.raw.changelog, signed.raw.changelog);
  for (const author of [7, '']) assert.deepEqual(pageOf(author).lines, plain);
});
