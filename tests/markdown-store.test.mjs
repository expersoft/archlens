import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { readVaultFiles } from '../scripts/lib/store/markdown.ts';
import { diffRaw, contentVersion } from '../scripts/lib/store/ops.ts';
import { parse as parseYaml } from '../scripts/vendor/yaml/index.js';
import { asBase } from './helpers.mjs';

const shop = () => asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url))));
const vault = async (base = { raw: shop(), notes: {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-vault-'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x', store: { kind: 'markdown' } }));
  const c = openStore(resolveBase(dir));
  await c.apply(diffRaw(await c.read(), base), { baseVersion: await c.version() });
  return { dir, c: () => openStore(resolveBase(dir)) };
};
const page = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
const change = async (c, mutate) => { const cur = await c.read(); const next = structuredClone(cur); mutate(next.raw); await c.apply(diffRaw(cur, next), { baseVersion: await c.version() }); };

test('one page per element under its type folder, with frontmatter, title, description, archlens block and wikilinks', async () => {
  const { dir } = await vault();
  const text = page(dir, 'application-component/loja.api.checkout.md');
  const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
  assert.equal(fm.id, 'loja.api.checkout');
  assert.equal(fm.type, 'application-component');
  assert.equal(fm.title, 'Checkout');
  assert.equal(fm.c4, 'component');
  assert.equal(fm.parent, '[[application-component/loja.api|API]]');
  assert.ok(fm.relationships.some(r => r.type === 'realization' && r.to === 'app-svc-checkout' && typeof r.id === 'string'));
  assert.deepEqual(fm.realization, ['[[application-service/app-svc-checkout|Servico de checkout]]']);
  assert.ok(fm.tags.includes('archlens/application-component') && fm.tags.includes('archlens/c4/component'));
  assert.match(text, /\n# Checkout\n/);
  assert.match(text, /<!-- archlens:begin -->[\s\S]*\*\*realization\*\* → \[\[application-service\/app-svc-checkout\|Servico de checkout\]\][\s\S]*<!-- archlens:end -->/);
  assert.ok(existsSync(join(dir, 'business-actor', 'cliente.md')));
  assert.ok(existsSync(join(dir, 'gbrain-pack.yaml')));
});

test('writing the same base twice gives the same bytes, and reading gives the same base', async () => {
  const { dir, c } = await vault();
  const before = readdirSync(join(dir, 'application-component')).map(f => page(dir, `application-component/${f}`));
  await change(c(), () => {});
  assert.deepEqual(readdirSync(join(dir, 'application-component')).map(f => page(dir, `application-component/${f}`)), before);
  assert.equal(contentVersion(await c().read()), contentVersion({ raw: shop(), notes: {} }));
});

test('text people write in a page survives, even when the element changes type and the file moves', async () => {
  const { dir, c } = await vault();
  const rel = 'application-component/loja.web.md';
  writeFileSync(join(dir, rel), `${page(dir, rel)}\nNotas da equipe: migrar para Remix.\n`);
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.web').technology = 'Remix'; });
  assert.match(page(dir, rel), /Notas da equipe: migrar para Remix\./);
  // app-svc-checkout is the only application-service, and the checkout page links to it (realization).
  writeFileSync(join(dir, 'application-service/app-svc-checkout.md'), `${page(dir, 'application-service/app-svc-checkout.md')}\nDono: time de checkout.\n`);
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'app-svc-checkout').type = 'application-interface'; });
  assert.ok(!existsSync(join(dir, 'application-service/app-svc-checkout.md')));
  assert.match(page(dir, 'application-interface/app-svc-checkout.md'), /Dono: time de checkout\./, 'the text moves with the page');
  assert.ok(!existsSync(join(dir, 'application-service')), 'an emptied type folder goes away');
  assert.match(page(dir, 'application-component/loja.api.checkout.md'), /\[\[application-interface\/app-svc-checkout\|Servico de checkout\]\]/, 'links to the moved page are rewritten');
});

test('renaming an element rewrites the links to it and moves no file', async () => {
  const { dir, c } = await vault();
  const files = () => readdirSync(join(dir, 'application-component')).sort();
  const before = files();
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.api').name = 'API de Pedidos'; });
  assert.deepEqual(files(), before);
  assert.match(page(dir, 'application-component/loja.api.checkout.md'), /parent: "\[\[application-component\/loja\.api\|API de Pedidos\]\]"/);
});

test('a page without frontmatter, a page in the wrong folder and a duplicated id are refused; loose .md files are ignored', async () => {
  const { dir, c } = await vault();
  writeFileSync(join(dir, 'solto.md'), '# Fora das pastas de tipo\n');
  await assert.doesNotReject(() => c().read());
  writeFileSync(join(dir, 'application-component', 'README.md'), '# Componentes\n');
  await assert.rejects(() => c().read(), e => e.code === 'E_STORE_MD' && /application-component\/README\.md/.test(e.message));
  writeFileSync(join(dir, 'application-component', 'README.md'), page(dir, 'business-actor/cliente.md'));
  await assert.rejects(() => c().read(), e => e.code === 'E_STORE_MD_PATH');
  writeFileSync(join(dir, 'application-component', 'README.md'), '---\nid: [quebrado\n---\n');
  await assert.rejects(() => c().read(), e => e.code === 'E_STORE_MD');
});

test('the gbrain pack declares exactly the page types and link fields the pages use', async () => {
  const { dir } = await vault();
  const pack = parseYaml(page(dir, 'gbrain-pack.yaml'));
  assert.equal(pack.api_version, 'gbrain-schema-pack-v1');
  assert.equal(pack.name, 'archlens');
  const types = new Set(readdirSync(dir).filter(n => existsSync(join(dir, n, '.')) && !n.includes('.') && n !== 'notes'));
  assert.deepEqual(new Set(pack.page_types.map(t => t.name)), types);
  for (const t of pack.page_types) assert.deepEqual(t.path_prefixes, [`${t.name}/`]);
  const used = new Set();
  for (const type of types) for (const f of readdirSync(join(dir, type))) {
    const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(page(dir, `${type}/${f}`))[1]);
    for (const k of Object.keys(fm)) if (['parent', 'group', 'serving', 'realization', 'access', 'aggregation', 'composition', 'assignment', 'flow', 'triggering', 'influence', 'specialization', 'association'].includes(k) && fm[k] != null) used.add(`${type}:${k}`);
  }
  assert.deepEqual(new Set(pack.frontmatter_links.map(l => `${l.page_type}:${l.fields[0]}`)), used);
  for (const l of pack.frontmatter_links) assert.ok(pack.link_types.some(t => t.name === l.link_type), l.link_type);
});

test('values with "---" in them read back as written (a closing fence counts only at the start of a line)', async () => {
  const { c } = await vault();
  await change(c(), raw => {
    const el = raw.model.elements.find(e => e.id === 'loja.web');
    el.owner = 'team---';
    el.statusReason = 'antes\n---\ndepois';
    el.properties = { nota: 'x\n---\ny' };
  });
  const el = (await c().read()).raw.model.elements.find(e => e.id === 'loja.web');
  assert.equal(el.owner, 'team---');
  assert.equal(el.statusReason, 'antes\n---\ndepois');
  assert.deepEqual(el.properties, { nota: 'x\n---\ny' });
  assert.equal(el.name, 'Web');
  assert.equal(el.description, undefined);
});

test('an id that would break a wikilink is refused on write and nothing is written', async () => {
  const { dir, c } = await vault();
  for (const ch of ['[', ']', '|', '#', '^']) {
    const before = readdirSync(dir).sort();
    await assert.rejects(() => change(c(), raw => { raw.model.elements.push({ id: `p${ch}x`, type: 'node', name: 'N' }); }),
      e => e.code === 'E_STORE_MD_ID', ch);
    assert.deepEqual(readdirSync(dir).sort(), before);
    assert.ok(!existsSync(join(dir, 'node', `p${ch}x.md`)), ch);
  }
});

test('a description holding an archlens marker is refused on write, naming the element', async () => {
  const { c } = await vault();
  for (const marker of ['<!-- archlens:begin -->', '<!-- archlens:end -->']) {
    await assert.rejects(() => change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.web').description = `a ${marker} b`; }),
      e => e.code === 'E_STORE_MD' && /loja\.web/.test(e.message), marker);
  }
});

test('an empty type folder a person made survives an apply; one the apply emptied goes away', async () => {
  const { dir, c } = await vault();
  mkdirSync(join(dir, 'device'));
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.web').technology = 'Remix'; });
  assert.ok(existsSync(join(dir, 'device')), 'the person-made folder stays');
  await change(c(), raw => { raw.model.elements = raw.model.elements.filter(e => e.id !== 'pg'); raw.model.relationships = raw.model.relationships.filter(r => r.from !== 'pg' && r.to !== 'pg'); });
  assert.ok(!existsSync(join(dir, 'system-software')), 'the folder this apply emptied goes away');
  assert.ok(existsSync(join(dir, 'device')));
});

test('removing an element keeps the text people wrote in its page under notes/removidos/', async () => {
  const { dir, c } = await vault();
  const rel = 'system-software/pg.md';
  writeFileSync(join(dir, rel), `${page(dir, rel)}\nBackup diário às 3h.\n`);
  const cur = await c().read();
  const next = structuredClone(cur);
  next.raw.model.elements = next.raw.model.elements.filter(e => e.id !== 'pg');
  next.raw.model.relationships = next.raw.model.relationships.filter(r => r.from !== 'pg' && r.to !== 'pg');
  const res = await c().apply(diffRaw(cur, next), { baseVersion: await c().version() });
  assert.ok(!existsSync(join(dir, rel)), 'the page goes away');
  const kept = 'notes/removidos/system-software/pg.md';
  assert.deepEqual(res.preserved, [kept]);
  const text = page(dir, kept);
  assert.match(text.split('\n')[0], /PostgreSQL 16/);
  assert.match(text.split('\n')[0], /pg/);
  assert.match(text, /Backup diário às 3h\./);
  assert.equal(contentVersion(await c().read()), contentVersion(next), 'the kept text is not part of the base');
  // A later apply neither reads nor removes it.
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.web').technology = 'Remix'; });
  assert.match(page(dir, kept), /Backup diário às 3h\./);
  // Back and removed again: the new text goes after the one already kept.
  await change(c(), raw => { raw.model.elements.push({ id: 'pg', type: 'system-software', name: 'PostgreSQL 17' }); });
  writeFileSync(join(dir, rel), `${page(dir, rel)}\nRéplica em outra zona.\n`);
  await change(c(), raw => { raw.model.elements = raw.model.elements.filter(e => e.id !== 'pg'); });
  assert.match(page(dir, kept), /Backup diário às 3h\.[\s\S]*PostgreSQL 17[\s\S]*Réplica em outra zona\./);
});

test('removing an element whose page has no human text leaves nothing behind', async () => {
  const { dir, c } = await vault();
  const cur = await c().read();
  const next = structuredClone(cur);
  next.raw.model.elements = next.raw.model.elements.filter(e => e.id !== 'pg');
  next.raw.model.relationships = next.raw.model.relationships.filter(r => r.from !== 'pg' && r.to !== 'pg');
  const res = await c().apply(diffRaw(cur, next), { baseVersion: await c().version() });
  assert.deepEqual(res.preserved, []);
  assert.ok(!existsSync(join(dir, 'notes', 'removidos')));
});

test('the json connector reports no preserved files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-json-'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'x' }));
  const c = openStore(resolveBase(dir));
  const res = await c.apply(diffRaw(await c.read(), { raw: shop(), notes: {} }), { baseVersion: await c.version() });
  assert.deepEqual(res.preserved, []);
});

test('the page aliases start with the element name; reading gives back the model aliases as they were', async () => {
  const cases = [undefined, ['orders-service'], ['API', 'api-legada']]; // loja.api is named "API"
  for (const aliases of cases) {
    const raw = shop();
    const el = raw.model.elements.find(e => e.id === 'loja.api');
    if (aliases) el.aliases = aliases;
    const { dir, c } = await vault({ raw, notes: {} });
    const rel = 'application-component/loja.api.md';
    const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(page(dir, rel))[1]);
    assert.equal(fm.aliases[0], 'API', JSON.stringify(aliases));
    for (const a of aliases ?? []) assert.ok(fm.aliases.includes(a));
    if (!aliases?.includes('API')) assert.equal(new Set(fm.aliases).size, fm.aliases.length, 'no duplicates');
    const back = (await c().read()).raw.model.elements.find(e => e.id === 'loja.api');
    assert.deepEqual(back.aliases, aliases, JSON.stringify(aliases));
    assert.equal(contentVersion(await c().read()), contentVersion({ raw, notes: {} }));
    const bytes = page(dir, rel);
    await change(c(), () => {});
    assert.equal(page(dir, rel), bytes, 'same bytes on a second write');
  }
});

/** markdownlint MD022/MD032/MD025 problems in a page body (frontmatter left out): headings and lists not surrounded by blank lines, more than one H1. */
const lintProblems = text => {
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  const lines = body.split('\n');
  const out = [];
  const isList = l => /^\s*- /.test(l);
  lines.forEach((l, i) => {
    const prev = lines[i - 1], next = lines[i + 1];
    if (/^#{1,6} /.test(l)) {
      if (i > 0 && prev !== '') out.push(`MD022 above line ${i + 1}: ${l}`);
      if (next !== undefined && next !== '') out.push(`MD022 below line ${i + 1}: ${l}`);
    }
    if (isList(l) && prev !== undefined && prev !== '' && !isList(prev)) out.push(`MD032 before line ${i + 1}: ${l}`);
    if (isList(l) && next !== undefined && next !== '' && !isList(next)) out.push(`MD032 after line ${i + 1}: ${l}`);
  });
  if (lines.filter(l => /^# /.test(l)).length > 1) out.push('MD025: more than one H1');
  return out;
};

test('generated pages and kept texts pass markdownlint (blank lines around headings and lists, one H1), with a config for the frontmatter title', async () => {
  const { dir, c } = await vault();
  for (const type of readdirSync(dir).filter(n => !n.includes('.') && n !== 'notes')) {
    for (const f of readdirSync(join(dir, type))) assert.deepEqual(lintProblems(page(dir, `${type}/${f}`)), [], `${type}/${f}`);
  }
  const lint = JSON.parse(page(dir, '.markdownlint.json'));
  assert.deepEqual(lint.MD025, { front_matter_title: '' }, 'the frontmatter title does not count as a second H1');
  const rel = 'system-software/pg.md';
  writeFileSync(join(dir, rel), `${page(dir, rel)}\nBackup diário às 3h.\n`);
  await change(c(), raw => { raw.model.elements = raw.model.elements.filter(e => e.id !== 'pg'); raw.model.relationships = raw.model.relationships.filter(r => r.from !== 'pg' && r.to !== 'pg'); });
  await change(c(), raw => { raw.model.elements.push({ id: 'pg', type: 'system-software', name: 'PostgreSQL 17' }); });
  writeFileSync(join(dir, rel), `${page(dir, rel)}\nRéplica em outra zona.\n`);
  await change(c(), raw => { raw.model.elements = raw.model.elements.filter(e => e.id !== 'pg'); });
  assert.deepEqual(lintProblems(page(dir, 'notes/removidos/system-software/pg.md')), []);
});

test('a markdownlint config the people of the vault adjusted is kept', async () => {
  const { dir, c } = await vault();
  writeFileSync(join(dir, '.markdownlint.json'), '{ "default": true, "MD013": false }\n');
  await change(c(), raw => { raw.model.elements.find(e => e.id === 'loja.web').technology = 'Remix'; });
  assert.equal(page(dir, '.markdownlint.json'), '{ "default": true, "MD013": false }\n');
});

test('two ids of one type that differ only by letter case are refused (one file on case-insensitive disks)', async () => {
  const { dir, c } = await vault();
  const before = readdirSync(dir).sort();
  await assert.rejects(() => change(c(), raw => { raw.model.elements.push({ id: 'n1', type: 'node', name: 'A' }, { id: 'N1', type: 'node', name: 'B' }); }),
    e => e.code === 'E_STORE_MD_ID' && /"n1"/.test(e.message) && /"N1"/.test(e.message));
  assert.deepEqual(readdirSync(dir).sort(), before);
});

const ID = 'loja.api.checkout';
const PAGE = `application-component/${ID}.md`;
const putDoc = async (c, text, id = ID) => c.apply([{ op: 'putDoc', id, text }], { baseVersion: await c.version() });
const withText = (dir, text) => writeFileSync(join(dir, PAGE), page(dir, PAGE).replace(/\n*$/, '\n') + text);

test('read expõe a documentação fora de raw', async () => {
  const { dir, c } = await vault();
  withText(dir, '\nTexto\n');
  assert.equal(c().supportsDocs, true);
  assert.equal((await c().read()).docs[ID], 'Texto');
  assert.ok(!JSON.stringify((await c().read()).raw).includes('Texto'));
  assert.equal(await c().readDoc(ID), 'Texto');
  assert.deepEqual(Object.keys((await c().read()).docs), [ID], 'só textos não vazios');
  assert.equal(await c().readDoc('loja.api'), null);
  assert.equal(await c().readDoc('nada'), null);
  assert.equal(await c().readDoc('constructor'), null);
});

test('putDoc grava só o trecho liberado', async () => {
  const { dir, c } = await vault();
  const before = page(dir, PAGE);
  const others = readdirSync(join(dir, 'application-component')).filter(f => f !== `${ID}.md`).map(f => [f, page(dir, `application-component/${f}`)]);
  const version = await c().version();
  const res = await putDoc(c(), '# Como funciona\n\nTexto **novo**.\n');
  assert.equal(page(dir, PAGE), `${before.replace(/\n$/, '')}\n\n# Como funciona\n\nTexto **novo**.\n`, 'frontmatter e bloco idênticos byte a byte');
  for (const [f, text] of others) assert.equal(page(dir, `application-component/${f}`), text, f);
  assert.equal(await c().readDoc(ID), '# Como funciona\n\nTexto **novo**.');
  assert.equal(res.version, version, 'a documentação fica fora da versão da base');
  assert.equal(await c().version(), version);
});

test('putDoc com texto vazio limpa o trecho', async () => {
  const { dir, c } = await vault();
  const before = page(dir, PAGE);
  await putDoc(c(), 'Texto');
  assert.notEqual(page(dir, PAGE), before);
  await putDoc(c(), '');
  assert.equal(page(dir, PAGE), before);
  assert.equal(await c().readDoc(ID), null);
  assert.ok(!(ID in (await c().read()).docs));
  assert.ok(!existsSync(join(dir, 'notes', 'removidos')), 'limpar não é remover o elemento');
});

test('editar um campo preserva o texto', async () => {
  const { dir, c } = await vault();
  const human = '\n\n## Minhas notas\n\n  Texto com  espaços  exatos.\n\n\n';
  withText(dir, human);
  await change(c(), raw => { raw.model.elements.find(e => e.id === ID).name = 'Outro nome'; });
  assert.ok(page(dir, PAGE).endsWith(`<!-- archlens:end -->\n${human}`), 'o texto fica byte a byte');
  assert.match(page(dir, PAGE), /title: Outro nome/);
  await change(c(), raw => { raw.model.elements.find(e => e.id === ID).type = 'application-service'; });
  assert.equal(await c().readDoc(ID), human.trim());
  assert.ok(existsSync(join(dir, `application-service/${ID}.md`)));
});

test('putDoc junto com a mudança de tipo do elemento grava o texto novo na página nova', async () => {
  const { dir, c } = await vault();
  withText(dir, '\nAntigo\n');
  const cur = await c().read();
  const next = structuredClone(cur);
  next.raw.model.elements.find(e => e.id === ID).type = 'application-service';
  next.docs[ID] = 'Novo';
  await c().apply(diffRaw(cur, next), { baseVersion: await c().version() });
  assert.equal(await c().readDoc(ID), 'Novo');
  assert.match(page(dir, `application-service/${ID}.md`), /<!-- archlens:end -->\n\nNovo\n$/);
  assert.ok(!existsSync(join(dir, PAGE)));
});

test('putDoc com marcador recusa', async () => {
  const { dir, c } = await vault();
  const before = page(dir, PAGE);
  for (const text of ['a <!-- archlens:begin --> b', 'a <!-- archlens:end --> b']) {
    await assert.rejects(() => putDoc(c(), text), e => e.code === 'E_DELTA_DOC');
  }
  assert.equal(page(dir, PAGE), before);
});

test('o texto de um elemento removido vai para notes/removidos mesmo quando o novo estado traz docs', async () => {
  const { dir, c } = await vault();
  withText(dir, '\nTexto de quem escreveu\n');
  const cur = await c().read();
  const next = structuredClone(cur);
  next.raw.model.relationships = next.raw.model.relationships.filter(r => r.from !== ID && r.to !== ID);
  next.raw.model.elements = next.raw.model.elements.filter(e => e.id !== ID);
  delete next.docs[ID];
  const ops = diffRaw(cur, next);
  assert.ok(!ops.some(o => o.op === 'putDoc'), 'o texto não é limpo: ele muda de lugar');
  await c().apply(ops, { baseVersion: await c().version() });
  assert.match(page(dir, `notes/removidos/${PAGE}`), /Texto de quem escreveu/);
  assert.equal(await c().readDoc(ID), null);
});

test('um elemento com o nome de um membro de Object não ganha nem perde texto', async () => {
  const base = { raw: shop(), notes: {} };
  for (const id of ['constructor', '__proto__']) base.raw.model.elements.push({ id, type: 'business-actor', name: id });
  const { dir, c } = await vault(base);
  for (const id of ['constructor', '__proto__']) {
    const rel = `business-actor/${id}.md`;
    writeFileSync(join(dir, rel), `${page(dir, rel).replace(/\n*$/, '\n')}\nTexto de ${id}\n`);
  }
  assert.equal(await c().readDoc('__proto__'), 'Texto de __proto__');
  await putDoc(c(), 'Nova', 'loja.api');
  assert.equal(await c().readDoc('constructor'), 'Texto de constructor');
  assert.equal(await c().readDoc('__proto__'), 'Texto de __proto__');
  await putDoc(c(), 'Trocado', '__proto__');
  assert.equal(await c().readDoc('__proto__'), 'Trocado');
  assert.equal(await c().readDoc('constructor'), 'Texto de constructor');
});

test('archlens.json com null no vault recusa dizendo o arquivo', () => {
  for (const v of ['null', '[]', '"x"']) {
    assert.throws(() => readVaultFiles(new Map([['archlens.json', v]])), e => e.code === 'E_STORE_JSON' && e.message.includes('archlens.json'), v);
  }
});
