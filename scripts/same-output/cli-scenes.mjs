// The scenes of the CLI that npm run same-output runs in both trees: each prepares a folder and runs its steps there.
// A step is the arguments of one command, or a function (dir, state) that changes the folder between two commands.
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeGbrain } from '../../tests/helpers/fake-gbrain.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const A = 'architecture';
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
const read = path => JSON.parse(readFileSync(path, 'utf8'));

const NEW = { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'c' }, summary: 'cache', model: { elements: [{ id: 'cache-novo', type: 'application-component', name: 'Cache Zeta' }], relationships: [] } };
const CHANGE = { ...NEW, summary: 'muda', model: { elements: [{ id: 'cliente', name: 'Cliente Final' }, { id: 'cliente-2', type: 'business-actor', name: 'Cliente' }], relationships: [] } };
const DELTAS = {
  novo: NEW, muda: CHANGE,
  ruim: { ...NEW, model: { elements: [{ id: 'x', type: 'nao-existe', name: 'X' }] } },
  doc: { ...NEW, summary: 'texto', docs: [{ id: 'loja', text: '## Como funciona\n\nTexto.' }] },
};
function deltas(d) {
  for (const [name, delta] of Object.entries(DELTAS)) json(join(d, `${name}.json`), delta);
  writeFileSync(join(d, 'quebrado.json'), '{');
}
/** A copy of an example, with the given `outputs` (null takes the option out). */
const example = (name, outputs = null) => d => {
  cpSync(join(ROOT, 'examples', name), d, { recursive: true });
  const { outputs: _old, ...manifest } = read(join(d, A, 'archlens.json'));
  json(join(d, A, 'archlens.json'), outputs ? { ...manifest, outputs } : manifest);
  deltas(d);
};
/** The plan p2.json with every question answered, in p2r.json. */
function answer(d) {
  const plan = read(join(d, 'p2.json'));
  for (const i of plan.items) if (i.resolution == null) i.resolution = i.class === 'possible-duplicate' ? 'different' : 'take';
  json(join(d, 'p2r.json'), plan);
}

const LIFE = [
  ['help'], ['validate', A], ['validate', A, '--json'], ['check', A], ['check', A, '--json'], ['views', A], ['views', A, '--json'], ['extract', A], ['extract', A, '--out', 'x.json'],
  ['resolve', A, '--view', 'containers'], ['resolve', A, '--view', 'nada'], ['resolve', A, '--spec', '{'],
  ['query', A, '--element', 'loja'], ['query', A, '--element', 'loja', '--format', 'json', '--depth', '2'], ['query', A, '--element', 'lojja'], ['query', A, '--element', 'loja', '--doc'],
  ['query', A, '--view', 'containers'], ['query', A, '--view', 'containers', '--format', 'json'], ['query', A, '--view', 'nada'], ['query', A], ['query', A, '--element', 'loja', '--via', 'zzz'],
  ['query', A, '--element', 'loja', '--depth', '0'], ['query', A, '--element', 'loja', '--format', 'xml'], ['query', A, '--doc'], ['query', A, '--spec', '{'], ['query', A, '--element', 'loja', '--out', 'q.md'],
  ['plan', A], ['plan', A, 'novo.json', '--out', 'p1.json'], ['plan', A, 'muda.json', '--out', 'p2.json'], ['plan', A, 'ruim.json', '--out', 'p3.json'], ['plan', A, 'falta.json', '--out', 'p4.json'],
  ['plan', A, 'quebrado.json', '--out', 'p4.json'], ['plan', A, '--answers', 'falta.json', '--out', 'p4.json'], ['plan', A, '--answers', 'novo.json', '--out', 'p4.json'], ['plan', A, 'doc.json', '--out', 'pd.json', '--json'],
  ['show', A, 'p1.json'], ['show', A, 'p2.json'], ['show', A, 'p2.json', '--json'], ['show', A, 'novo.json'], ['show', A, 'falta.json'], ['show', A], ['show', A, 'p2.json', '--out', 's.md'],
  ['resolve', A, '--delta', 'novo.json', '--view', 'containers'], ['views', A, '--plan', 'p2.json'], ['resolve', A, '--delta', 'ruim.json'], ['resolve', A, '--delta', 'novo.json', '--plan', 'p2.json'], ['views', A, '--delta'],
  ['render', A, '--delta', 'novo.json', '--view', 'containers', '--out', 'previa.html'],
  ['apply', A, 'p2.json'], ['apply', A, 'p1.json'], ['show', A, 'p1.json'], ['apply', A, 'p1.json'], ['apply', A], ['apply', A, 'pd.json'],
  ['apply', A, 'p1.json', '--receipts', 'x.json'], ['apply', A, '--resume'], ['check', A],
  answer, ['plan', A, '--answers', 'p2r.json', '--out', 'p5.json'], ['merge', A, '--apply', 'p2r.json'], ['merge', A, 'novo.json', '--plan', 'p6.json'], ['merge', A, '--apply', 'p6.json'], ['merge', A], ['merge', A, '--apply', 'falta.json'],
  ['doc', A], ['doc', A, '--out', 'fora.md'], ['remote', A, 'pull'], ['remote', A], ['init', A, '--store', 'json'], ['init'], ['migrate', A], ['migrate'],
  ['render', A], ['render', A, '--view', 'containers', '--out', 'r.html'], ['deliver', A, '--view', 'containers', '--out', 'e.html', '--strict'], ['deliver', A], ['build', A, '--view', 'containers'],
  ['serve', A, '--port', 'x'], ['store'], ['store', 'convert', A], ['nada'], ['validate', '--_'],
];

/** What a base that keeps the document up to date does differently. */
const KEEPS = LIFE.filter(step => typeof step === 'function' || ['plan', 'apply', 'merge', 'check', 'doc', 'build', 'migrate'].includes(step[0]));

const CONVERT = [
  ['store', 'convert', A, '--to', 'json'], ['store', 'convert', A, '--to', 'markdown'],
  d => {
    const page = readdirSync(join(d, A), { recursive: true }).find(f => /application-component[\\/]loja\.md$/.test(f));
    writeFileSync(join(d, A, page), `${readFileSync(join(d, A, page), 'utf8')}\nNOTA HUMANA\n`);
  },
  ['validate', A], ['store', 'convert', A, '--to', 'json'], ['store', 'convert', A, '--to', 'json', '--force'], ['validate', A], ['store', 'convert', A, '--to', 'gbrain'], ['store', 'convert', 'nada', '--to', 'json'],
];

/** The agent runs the pending request of the base against the fake gbrain and leaves the answer in `out`. */
const agent = (request, out, { failAfter = Infinity } = {}) => (d, state) => {
  state.gbrain ??= fakeGbrain({ ceiling: 'full' });
  state.gbrain.failAfter(failAfter);
  json(join(d, out), state.gbrain.run(read(join(d, A, '.archlens', 'remote', `${request}-request.json`))));
};
const TO_GBRAIN = ['store', 'convert', A, '--to', 'gbrain', '--mode', 'mcp', '--server', 'g'];
const MCP = [
  TO_GBRAIN, ['remote', A, 'check', '--server', 'g'], agent('tools', 'sessao.json'), ['remote', A, 'check', '--server', 'g', '--ingest', 'sessao.json'],
  TO_GBRAIN, agent('apply', 'r1.json', { failAfter: 3 }), ['apply', A, '--receipts', 'r1.json'], ['apply', A, '--resume'], agent('apply', 'r2.json'), ['apply', A, '--receipts', 'r2.json'],
  ['validate', A], ['check', A], ['query', A, '--element', 'loja'], ['plan', A, 'novo.json', '--out', 'p1.json'], ['merge', A, '--apply', 'p1.json'],
  ['apply', A, '--receipts', 'falta.json'], ['apply', A, '--receipts'], ['remote', A, 'pull', '--ingest', 'falta.json'], ['remote', A, 'pull', '--ingest', 'quebrado.json'], ['remote', A, 'pull'],
  ['apply', A, 'p1.json'], agent('read-check', 'c1.json'), ['apply', A, 'p1.json', '--read-check', 'c1.json'], agent('apply', 'r3.json', { failAfter: 1 }), ['apply', A, '--receipts', 'r3.json'],
  ['apply', A, '--undo'], agent('undo', 'r4.json'), ['apply', A, '--receipts', 'r4.json'], ['store', 'convert', A, '--to', 'json'], ['validate', A],
];

const single = d => {
  const base = join(ROOT, 'examples/loja-online/architecture');
  const model = read(join(base, 'model.json'));
  writeFileSync(join(d, 'ANTIGA.md'), `# x\n\n\`\`\`archlens-json\n${JSON.stringify({ archlens: '2.0', name: read(join(base, 'archlens.json')).name, model: model.model ?? model })}\n\`\`\`\n`);
  cpSync(join(ROOT, 'tests/fixtures/shop.json'), join(d, 'shop.json'));
  json(join(d, 'torta.json'), { archlens: '2.0', name: 'x', model: { elements: {}, relationships: [] } });
  mkdirSync(join(d, 'torta'));
  writeFileSync(join(d, 'torta/archlens.json'), '{');
  deltas(d);
};
/** A folder base still in the old format, migrated in place. */
const oldFolder = d => {
  const shop = read(join(ROOT, 'tests/fixtures/shop.json'));
  const { name, archlens, notes: _n, ...rest } = shop;
  mkdirSync(join(d, A));
  json(join(d, A, 'archlens.json'), { archlens: archlens ?? '1.0', name });
  json(join(d, A, 'model.json'), rest.model);
  json(join(d, A, 'views.json'), rest.views ?? []);
  writeFileSync(join(d, A, 'minha-nota.txt'), 'fica\n');
};

export const SCENES = [
  ...[null, ['document']].flatMap(outputs => {
    const tag = outputs ? 'com document' : 'sem outputs';
    return [
      { name: `json, ${tag}`, prepare: example('loja-online', outputs), steps: outputs ? KEEPS : LIFE },
      { name: `vault, ${tag}`, prepare: example('loja-online-vault', outputs), steps: outputs ? KEEPS : LIFE },
      { name: `converter, ${tag}`, prepare: example('loja-online', outputs), steps: CONVERT },
      { name: `gbrain mcp, ${tag}`, prepare: example('loja-online', outputs), steps: MCP },
      { name: `documento alheio, ${tag}`, prepare: d => { example('loja-online', outputs)(d); writeFileSync(join(d, 'ARCHITECTURE.md'), '# meu\n'); },
        steps: [['plan', A, 'novo.json', '--out', 'p1.json'], ['apply', A, 'p1.json'], ['doc', A], ['build', A]] },
    ];
  }),
  { name: 'com diagramas', prepare: example('loja-online', ['document', 'diagrams']), steps: [['plan', A, 'novo.json', '--out', 'p1.json'], ['apply', A, 'p1.json'], ['check', A]] },
  { name: 'base antiga', prepare: single, steps: [
    ['validate', 'ANTIGA.md'], ['plan', 'ANTIGA.md', 'novo.json', '--out', 'p1.json'], ['apply', 'ANTIGA.md', 'p1.json'], ['merge', 'ANTIGA.md', '--apply', 'p1.json'], ['doc', 'ANTIGA.md'], ['check', 'ANTIGA.md'],
    ['validate', 'shop.json'], ['plan', 'shop.json', 'novo.json', '--out', 'p.json'], ['validate', 'quebrado.json'], ['validate', 'torta.json'], ['views', 'nada'], ['validate', 'novo.md'], ['migrate', 'torta'], ['migrate', 'nada'],
    ['migrate', 'shop.json'], ['validate', A], ['migrate', 'ANTIGA.md', '--to', 'outra'], ['validate', 'outra'], ['migrate', 'ANTIGA.md', '--to', 'outra']] },
  { name: 'pasta antiga', prepare: oldFolder, steps: [['validate', A], ['migrate', A], ['validate', A], ['migrate', A]] },
  { name: 'do zero', prepare: d => { deltas(d); mkdirSync(join(d, 'src')); writeFileSync(join(d, 'src/package.json'), '{"name":"x"}'); }, steps: [
    ['plan', A, 'novo.json', '--out', 'p1.json'], ['apply', A, 'p1.json'], ['check', A], ['init', A, '--store', 'markdown'], ['init', 'b/architecture', '--store', 'markdown', '--name', 'B'],
    ['init', 'c/architecture', '--store', 'gbrain', '--mode', 'mcp', '--server', 'g'], ['validate', 'c/architecture'], ['plan', 'c/architecture', 'novo.json', '--out', 'pc.json'], ['merge', 'c/architecture', '--apply', 'p1.json'],
    ['scan'], ['scan', 'src', '--base', A], ['scan', 'src'], ['scan', '--from', 'falta.json'], ['scan', '--from', 'novo.json'], ['scan', 'src', '--out', 'inv.json', '--json'], ['scan', '--from', 'inv.json', '--as', 'system', '--delta', 'd.json'],
    ['scan', 'src', '--delta', 'd.json'], ['scan', 'src', '--as', 'service', '--delta', 'd.json'], ['build', 'nada'], ['render', A, '--out', 'r.html'], ['build', A]] },
  // What it says of an issuer is in apps/gui/server/auth-check.test.mjs.
  { name: 'conferir o login', prepare: example('loja-online'), steps: [['login-check'], ['login-check', '--config', 'falta.json'], ['login-check', '--config', `${A}/archlens.json`]] },
  { name: 'banco da GUI', prepare: example('loja-online'), steps: [['db'], ['db', 'check'], ['db', 'migrate', '--config', 'falta.json'], ['store', 'copy'], ['store', 'copy', A, '--to', 'principal/loja', '--config', 'falta.json']] },
  // Only what they refuse: a copy has the time in its name and in its file. The rest is in tests/backup.test.mjs.
  { name: 'cópias', prepare: example('loja-online'), steps: [['backup', A], ['backup', A, '--out', `${A}/copias`], ['backup', 'nada', '--out', 'copias'], ['restore'], ['restore', 'falta', 'nova'], ['restore', A, 'nova']] },
];
