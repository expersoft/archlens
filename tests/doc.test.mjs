import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateDoc, extractModel } from '../scripts/lib/doc.ts';
import { asBase } from './helpers.mjs';

const raw = () => JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url)));

test('generateDoc is a readable document only: no model block, no keep markers, no generation date', () => {
  const md = generateDoc(asBase(raw()));
  assert.doesNotMatch(md, /```archlens-json/);
  assert.doesNotMatch(md, /<!-- keep:/);
  assert.doesNotMatch(md, /^generated:/m);
  assert.match(md, /^source: architecture\/$/m);
  assert.match(md, /Gerado por archlens a partir de `architecture\/`\. Não edite: escreva em `architecture\/notes\/\*\.md` e evolua a base com `archlens plan` e `archlens apply`\./);
  assert.match(md, /Venda Online/);
  assert.match(md, /## Camada de Negócio/);
  assert.match(md, /## Rastreabilidade/);
  assert.match(md, /## Modelo canônico[\s\S]*archlens\.json/);
  assert.equal(generateDoc(asBase(raw())), md, 'deterministic');
});

test('generateDoc puts the notes in their sections, with defaults when missing', () => {
  const md = generateDoc({ ...asBase(raw()), assumptions: ['p1'] }, { notes: { overview: 'Visão à mão.', notes: 'Risco X.' }, source: '../kb/' });
  assert.match(md, /## Visão geral\n\nVisão à mão\.\n/);
  assert.match(md, /## Premissas e inferências\n\n- p1\n/);
  assert.match(md, /## Notas\n\nRisco X\.\n/);
  assert.match(md, /^source: \.\.\/kb\/$/m);
  const bare = generateDoc(asBase(raw()));
  assert.match(bare, /## Notas\n\n_Decisões, riscos e pendências\._/);
  assert.match(bare, /## Visão geral\n\n_Descreva aqui/);
});

test('generateDoc shows lifecycle, sources and history', () => {
  const r = raw();
  const api = r.model.elements.find(e => e.id === 'loja').children.find(c => c.id === 'loja.api');
  Object.assign(api, { status: 'deprecated', statusReason: 'migração para Kotlin', sources: [{ kind: 'repo', ref: 'github.com/x/orders@a1b2c3d', date: '2026-10-02' }] });
  r.changelog = [{ id: '2026-10-02-01', date: '2026-10-02', source: { kind: 'repo', ref: 'github.com/x/orders@a1b2c3d' }, summary: 'Leitura do repo orders',
    added: ['loja.worker'], changed: ['loja.api'], status: { 'loja.api': 'deprecated' }, removed: [], decisions: ['conflito loja.api.technology: take "Kotlin"'] }];
  const md = generateDoc(asBase(r));
  assert.match(md, /^revision: 1$/m);
  assert.match(md, /^updated: 2026-10-02$/m);
  assert.match(md, /## Ciclo de vida[\s\S]*API[\s\S]*deprecated[\s\S]*migração para Kotlin/);
  assert.match(md, /## Fontes[\s\S]*\| repo \| github\.com\/x\/orders@a1b2c3d \| 2026-10-02 \| 1 \|/);
  assert.match(md, /## Histórico[\s\S]*2026-10-02[\s\S]*Leitura do repo orders/);
  assert.match(md, /\| Status \|/);
  assert.match(md, /\| Fontes \|/);
});

test('generateDoc without lifecycle data keeps the old tables and has no updated date', () => {
  const md = generateDoc(asBase(raw()));
  assert.doesNotMatch(md, /\| Status \|/);
  assert.doesNotMatch(md, /\| Fontes \|/);
  assert.match(md, /^revision: 0$/m);
  assert.doesNotMatch(md, /^updated:/m);
  assert.match(md, /_Todos os elementos e relações estão ativos\._/);
  assert.match(md, /_Nenhuma rodada de merge registrada\._/);
});

test('extractModel fails clearly when the block is missing', () => {
  assert.throws(() => extractModel('# nada'), /E_NO_MODEL_BLOCK/);
});


test('published JSON schemas match the registry', async () => {
  const { buildSchemas } = await import('../scripts/gen-schemas.mjs');
  const fresh = buildSchemas();
  for (const name of ['model', 'view', 'delta', 'plan']) {
    const onDisk = JSON.parse(readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url)));
    assert.deepEqual(onDisk, fresh[name], `schemas/${name}.schema.json is stale: run node scripts/gen-schemas.mjs`);
  }
});

test('schemas describe the new fields', async () => {
  const { buildSchemas } = await import('../scripts/gen-schemas.mjs');
  const s = buildSchemas();
  assert.deepEqual(s.model.$defs.element.properties.status.enum, ['draft', 'planned', 'active', 'deprecated', 'retired']);
  assert.ok(s.model.$defs.source.properties.kind.enum.includes('repo'));
  assert.ok(s.model.properties.changelog);
  assert.ok(s.view.properties.status);
  assert.deepEqual(s.delta.$defs.element.required, ['id']);
  assert.equal(s.plan.properties['archlens-plan'].const, '1.0');
});

test('generateDoc lists the groupings and their direct members by layer', () => {
  const md = generateDoc(asBase(JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)))));
  assert.match(md, /## Contexto e atores[\s\S]*## Agrupamentos[\s\S]*### Plataforma de Autorização/);
  assert.match(md, /### Plataforma de Autorização\n\n`plat-aut`\n\nAutoriza e tokeniza transações\n\n\| Camada \| Membros \|/);
  assert.match(md, /\| Aplicação \| Autorizador, Tokenização \|/);
  assert.doesNotMatch(md.slice(md.indexOf('## Agrupamentos'), md.indexOf('## Modelo C4')), /API de Autorização/, 'inherited members are not repeated');
  assert.doesNotMatch(generateDoc(asBase(raw())), /## Agrupamentos/);
});

test('generateDoc: groupings stay out of the layer tables and counts, and each group shows its id (and status)', () => {
  const r = JSON.parse(readFileSync(new URL('./fixtures/platforms.json', import.meta.url)));
  r.model.elements.find(e => e.id === 'plat-cred').status = 'draft';
  const md = generateDoc(asBase(r));
  assert.doesNotMatch(md, /## Camada de Outros/);
  assert.doesNotMatch(md.slice(md.indexOf('## Resumo'), md.indexOf('## Contexto e atores')), /Outros/);
  assert.match(md, /### Plataforma de Autorização\n\n`plat-aut`\n\nAutoriza/);
  assert.match(md, /### Plataforma de Crédito\n\n`plat-cred` · status: draft\n/);
});

test('generateDoc marks containers tagged bucket or storage as data stores', () => {
  const md = generateDoc({ archlens: '2.0', name: 'Lojas', model: {
    elements: [
      { id: 's', type: 'application-component', name: 'S', c4: { kind: 'softwareSystem' } },
      { id: 's.bucket', type: 'application-component', name: 'Bucket', parent: 's', c4: { kind: 'container' }, tags: ['bucket'] },
      { id: 's.files', type: 'application-component', name: 'Files', parent: 's', c4: { kind: 'container' }, tags: ['storage'] },
    ],
    relationships: [],
  } });
  assert.match(md, /Bucket 🛢/);
  assert.match(md, /Files 🛢/);
});

test('generateDoc puts element properties in their own section before Fontes', () => {
  const r = raw();
  const api = r.model.elements.find(e => e.id === 'loja').children.find(c => c.id === 'loja.api');
  api.properties = { squad: 'Checkout' };
  const md = generateDoc(asBase(r));
  assert.match(md, /## Propriedades\n\n\| Elemento \| Propriedade \| Valor \|\n\| --- \| --- \| --- \|\n\| API \| squad \| Checkout \|/);
  assert.ok(md.indexOf('## Propriedades') < md.indexOf('## Fontes'));
  assert.doesNotMatch(generateDoc(asBase(raw())), /## Propriedades/);
});

test('seção de documentação depois de Propriedades, só com nós com texto', () => {
  const r = raw();
  const [a, b] = r.model.elements;
  const docs = { [b.id]: '# Título\n\nTexto de [[x/y|Link]].', [a.id]: '' };
  const md = generateDoc(asBase(r), { docs });
  assert.match(md, new RegExp(`## Documentação dos nós\\n\\n### ${b.name.replace(/[()]/g, '\\$&')} \\(\`${b.id.replace(/\./g, '\\.')}\`\\)\\n\\n#### Título\\n\\nTexto de Link\\.`));
  assert.ok(md.indexOf('## Documentação dos nós') > md.indexOf('## Premissas e inferências'));
  assert.ok(md.indexOf('## Documentação dos nós') < md.indexOf('## Fontes'));
  assert.doesNotMatch(md, new RegExp(`### ${a.name} \\(`));
  assert.doesNotMatch(generateDoc(asBase(raw())), /## Documentação dos nós/);
});

test('histórico mostra a documentação alterada', () => {
  const r = raw();
  r.changelog = [{ date: '2026-01-01', summary: 'só texto', added: [], changed: [], removed: [], docs: ['a', 'b'] }];
  assert.match(generateDoc(asBase(r)), /\| \+0 ~0 −0 doc 2 \|/);
});

const walk = els => els.flatMap(e => [e, ...walk(e.children ?? [])]);
const retire = (r, pick) => { for (const e of walk(r.model.elements).filter(pick)) Object.assign(e, { status: 'retired', statusReason: 'fim de vida' }); return r; };
const section = (md, title) => md.split(`\n## ${title}\n`)[1]?.split('\n## ')[0];
const isOffer = e => ['archimate:product', 'archimate:business-service'].includes(e.type);

test('rastreabilidade sem a aplicação retired nem o que está dentro dela; ela segue no ciclo de vida', () => {
  const before = section(generateDoc(asBase(raw())), 'Rastreabilidade');
  assert.match(before, /^\| Loja \|/m);
  assert.match(before, /^\| API \|/m);
  const md = generateDoc(asBase(retire(raw(), e => e.id === 'loja')));
  const trace = section(md, 'Rastreabilidade');
  assert.doesNotMatch(trace, /^\| Loja \|/m);
  assert.doesNotMatch(trace, /^\| API \|/m, 'container active de um sistema retired');
  assert.match(section(md, 'Ciclo de vida'), /^\| Loja \|.*\| retired \| fim de vida \| `loja` \|$/m);
});

test('rastreabilidade com todas as aplicações retired sai sem a tabela de dependências', () => {
  const md = generateDoc(asBase(retire(raw(), e => e.type.startsWith('c4:') && e.type !== 'c4:person')));
  assert.doesNotMatch(md, /### Dependências por aplicação/);
});

test('rastreabilidade sem a oferta retired; ela segue no ciclo de vida', () => {
  const md = generateDoc(asBase(retire(raw(), e => e.type === 'archimate:product')));
  assert.doesNotMatch(section(md, 'Rastreabilidade'), /### Venda Online \(Product\)/);
  assert.match(section(md, 'Ciclo de vida'), /^\| Venda Online \| Product \| retired \|/m);
});

test('rastreabilidade com todos os produtos retired usa os serviços de negócio, como numa base sem produtos', () => {
  const md = generateDoc(asBase(retire(raw(), e => e.type === 'archimate:product')));
  assert.match(section(md, 'Rastreabilidade'), /\(Business Service\) — o que sustenta/);
});

test('rastreabilidade com todas as ofertas retired não tem seção de oferta', () => {
  const md = generateDoc(asBase(retire(raw(), isOffer)));
  assert.doesNotMatch(section(md, 'Rastreabilidade'), /— o que sustenta/);
});

test('histórico, premissas e fontes malformados não derrubam o documento', () => {
  const base = asBase(raw());
  const ok = generateDoc(base);
  for (const changelog of [null, 'x', 5, {}, [null], ['x']]) assert.equal(generateDoc({ ...base, changelog }), ok, JSON.stringify(changelog));
  for (const assumptions of ['x', 5, {}]) assert.equal(generateDoc({ ...base, assumptions }), ok, JSON.stringify(assumptions));
  const withNull = structuredClone(base);
  for (const x of [...withNull.model.elements, ...withNull.model.relationships]) x.sources = [null, 5, ...(x.sources ?? [])];
  assert.equal(generateDoc(withNull), ok);
});

test('histórico: a coluna "Autor" só aparece quando uma das rodadas mostradas tem autor', () => {
  const rounds = n => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, date: `2026-10-0${i % 9 + 1}`, summary: `s${i}`, added: [], changed: [], removed: [] }));
  const historyOf = changelog => /## Histórico\n\n([^]*?)\n\n/.exec(generateDoc({ ...asBase(raw()), changelog }))[1].split('\n');
  const [before, signed] = rounds(2);
  const both = historyOf([before, { ...signed, author: 'Ana Souza' }]);
  assert.equal(both[0], '| Data | Autor | Fonte | Resumo | Mudanças | Decisões |');
  assert.match(both[2], /^\| 2026-10-02 \| Ana Souza \| — \| s1 \|/);
  assert.match(both[3], /^\| 2026-10-01 \| — \| — \| s0 \|/);
  const plain = historyOf(rounds(2));
  assert.equal(plain[0], '| Data | Fonte | Resumo | Mudanças | Decisões |');
  for (const author of [7, '', null, ' ']) assert.deepEqual(historyOf([{ ...before, author }, signed]), plain);
  for (const [name, shown] of [['Ana\\', 'Ana\\\\'], ['a\\|b', 'a\\\\\\|b'], ['a|b', 'a\\|b'], ['C:\\x', 'C:\\x']]) {
    assert.ok(historyOf([before, { ...signed, author: name }])[2].startsWith(`| 2026-10-02 | ${shown} | — |`), name);
  }
  const old = rounds(12);
  old[0].author = 'Ana Souza';
  assert.equal(historyOf(old)[0], plain[0], 'o autor de uma rodada que não é mostrada não abre a coluna');
});
