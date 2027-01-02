import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, cpSync, writeFileSync, readFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { loadConfig } from './config.ts';
import { calls, control, TEST_WORKER } from './test-control.ts';
import { queryOn } from '../../../scripts/lib/index.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { initBase } from '../../../scripts/lib/store/config.ts';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ex = n => join(root, 'examples', n, 'architecture');
const tmp = () => mkdtempSync(join(tmpdir(), 'archlens-gui-'));

test('lista as duas bases de exemplo', async () => {
  const reg = createBaseRegistry({ port: 1, bases: [
    { id: 'loja-online', path: ex('loja-online') }, { id: 'telemedicina', path: ex('telemedicina') }] }, { checkMs: 100000 });
  await reg.ready;
  try {
    const l = reg.list();
    assert.equal(l.length, 2);
    assert.ok(l.every(b => b.ok));
    assert.equal(l[0].name, 'Loja Online');
    assert.ok(reg.get('telemedicina').model.elements.has('tele.api'));
  } finally { reg.close(); }
});

test('base 1.x aparece com erro e as outras seguem', async () => {
  const old = tmp();
  writeFileSync(join(old, 'archlens.json'), '{"name":"x","elements":[]}');
  const reg = createBaseRegistry({ port: 1, bases: [
    { id: 'loja-online', path: ex('loja-online') }, { id: 'velha', path: old }, { id: 'sumiu', path: join(old, 'nao-existe') }] }, { checkMs: 100000 });
  await reg.ready;
  try {
    const l = reg.list();
    const velha = l.find(b => b.id === 'velha');
    assert.equal(velha.ok, false);
    assert.match(velha.error, /E_STORE_FORMAT|formato/);
    assert.equal(velha.name, 'velha');
    assert.equal(l.find(b => b.id === 'sumiu').ok, false);
    assert.equal(l[0].ok, true);
    assert.throws(() => reg.get('velha'), { code: 'E_GUI_BASE' });
    assert.throws(() => reg.get('zzz'), { code: 'E_GUI_BASE' });
  } finally { reg.close(); }
});

test('refresh recarrega quando a base muda; systemOf e kind', async () => {
  const dir = join(tmp(), 'arch');
  cpSync(ex('loja-online'), dir, { recursive: true });
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'l', name: 'Minha', path: dir }] }, { checkMs: 100000 });
  await reg.ready;
  try {
    const before = reg.get('l');
    assert.equal(reg.list()[0].name, 'Minha');
    const m = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
    m.elements[0].name = 'Cliente Renomeado';
    const id = m.elements[0].id;
    writeFileSync(join(dir, 'model.json'), JSON.stringify(m, null, 2));
    await reg.refresh();
    const after = reg.get('l');
    assert.notEqual(after.version, before.version);
    assert.equal(after.model.elements.get(id).name, 'Cliente Renomeado');
    assert.equal(after.kind(after.model.elements.get(id)), 'person');
    const sys = [...after.model.elements.values()].find(e => e.c4?.kind === 'softwareSystem');
    assert.equal(after.systemOf(sys.id), sys.id);
    const child = [...after.model.elements.values()].find(e => e.parent && after.systemOf(e.id));
    assert.ok(child);
    assert.equal(after.systemOf('nao-existe'), null);
  } finally { reg.close(); }
});

test('loadConfig: arquivo, base única e porta padrão', () => {
  const d = tmp();
  mkdirSync(join(d, 'sub'));
  writeFileSync(join(d, 'sub', 'gui.json'), JSON.stringify({ port: 9000, bases: [{ id: 'a', name: 'A', path: '../x' }] }));
  const c = loadConfig({ file: join(d, 'sub', 'gui.json') });
  assert.equal(c.port, 9000);
  assert.deepEqual(c.bases, [{ id: 'a', name: 'A', path: join(d, 'x') }]);
  const b = loadConfig({ base: '/a/b/minha-base', port: 7 });
  assert.equal(b.port, 7);
  assert.equal(b.bases[0].id, 'minha-base');
  assert.equal(loadConfig({ base: '/a/b' }).port, 5180);
});

test('loadConfig: valida id e path de cada base e recusa ids repetidos', () => {
  const d = tmp();
  const bad = (bases, re) => {
    writeFileSync(join(d, 'gui.json'), JSON.stringify({ bases }));
    assert.throws(() => loadConfig({ file: join(d, 'gui.json') }), e => e.code === 'E_GUI_CONFIG' && re.test(e.message));
  };
  bad([{ path: 'x' }], /base 1.*id/);
  bad([{ id: '', path: 'x' }], /base 1.*id/);
  bad([{ id: 'a', path: 'x' }, { id: 'b' }], /base 2 \("b"\).*path/);
  bad([{ id: 'a', path: 7 }], /base 1 \("a"\).*path/);
  bad([{ id: 'a', path: 'x' }, { id: 'a', path: 'y' }], /base 2 \("a"\).*repetido/);
  bad(['oi'], /base 1/);
  bad({}, /lista/);
});

/** Um remoto git vazio, e quem o usa: `user(nome)` tem um clone e uma pasta de base gbrain que aponta para ele. */
function gitSandbox() {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' };
  Object.assign(process.env, env); // a worker herda o ambiente: git hermético, sem identidade global
  const sh = (cwd, ...args) => {
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const d = tmp();
  const remote = join(d, 'remote.git');
  sh(d, 'init', '-q', '--bare', '-b', 'main', remote);
  const user = name => {
    const clone = join(d, `${name}-clone`);
    sh(d, 'clone', '-q', remote, clone);
    sh(clone, 'config', 'user.name', name);
    sh(clone, 'config', 'user.email', `${name}@example.com`);
    const at = join(d, `${name}-base`);
    initBase(at, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: relative(at, clone), branch: 'main' } });
    return { dir: at, store: () => openStore(resolveBase(at)) };
  };
  const write = async (s, raw) => s.apply(diffRaw(await s.read(), { raw, notes: {} }), { baseVersion: await s.version() });
  const raw = name => ({
    archlens: '2.0', name: 'Empresa',
    model: { elements: [{ id: 'vendas', type: 'application-component', name, c4: { kind: 'softwareSystem' } }], relationships: [] },
    changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }],
  });
  return { user, write, raw };
}

test('base gbrain git: a conferência roda numa worker thread e recarrega quando o remoto muda', async () => {
  const { user, write, raw } = gitSandbox();
  const ana = user('ana'), bia = user('bia');
  await write(ana.store(), raw('Vendas'));
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'g', path: bia.dir }] }, { checkMs: 100000, remoteCheckMs: 100000 });
  await reg.ready;
  try {
    const before = reg.get('g');
    assert.equal(before.model.elements.get('vendas').name, 'Vendas');
    assert.equal(queryOn({ raw: before.raw }, { element: 'vendas', format: 'json' }).element.name, 'Vendas');
    await reg.refresh(); // sem mudança no remoto: o mesmo contexto
    assert.equal(reg.get('g'), before);
    await write(ana.store(), raw('Vendas Online'));
    await reg.refresh();
    const after = reg.get('g');
    assert.notEqual(after.version, before.version);
    assert.equal(after.model.elements.get('vendas').name, 'Vendas Online');
  } finally { reg.close(); }
});

/** Base pequena numa pasta temporária, gravada pelo conector `kind`. */
async function smallBase(kind) {
  const dir = join(tmp(), 'arch');
  initBase(dir, { name: 'Empresa', store: { kind } });
  const store = openStore(resolveBase(dir));
  const element = (id, name) => ({ op: 'upsertElement', element: { id, type: 'application-component', name, c4: { kind: 'softwareSystem' } } });
  await store.apply([element('vendas', 'Vendas'), element('estoque', 'Estoque')], { baseVersion: await store.version() });
  return dir;
}

/** `fn()`, contando as leituras que o conector fez no worker e os arquivos da base (menos o manifesto) lidos na thread principal. */
async function watching(dir, fn) {
  const seen = { reads: 0, mainReads: [] };
  const before = calls(dirname(dir)).length;
  const { readFileSync: original } = fs;
  fs.readFileSync = (path, ...rest) => {
    if (String(path).startsWith(dir) && !String(path).endsWith('archlens.json')) seen.mainReads.push(relative(dir, String(path)));
    return original(path, ...rest);
  };
  syncBuiltinESMExports();
  try { await fn(seen); } finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  }
  seen.reads = calls(dirname(dir)).length - before;
  return seen;
}

const registryOf = (dir, options) => createBaseRegistry({ port: 1, bases: [{ id: 'b', path: dir }] }, { checkMs: 100000, worker: TEST_WORKER, ...options });
const nameOf = (reg, id) => reg.get('b').model.elements.get(id)?.name;
const edit = (path, from, to) => {
  const text = readFileSync(path, 'utf8');
  assert.ok(text.includes(from), `${path} não tem "${from}"`);
  writeFileSync(path, text.replaceAll(from, to));
};
const SALES = 'application-component/vendas.md';

for (const kind of ['markdown', 'json']) {
  test(`nada mudou no disco: a base não é relida (${kind})`, async () => {
    const dir = await smallBase(kind);
    const reg = registryOf(dir);
    await reg.ready;
    try {
      const before = reg.get('b');
      await reg.refresh(); // a primeira conferência ainda não tem com o que comparar
      const seen = await watching(dir, async () => { await reg.refresh(); await reg.refresh(); });
      assert.deepEqual(seen, { reads: 0, mainReads: [] });
      assert.equal(reg.get('b'), before);
    } finally { reg.close(); }
  });

  test(`a releitura local roda fora da thread principal (${kind})`, async () => {
    const dir = await smallBase(kind);
    const reg = registryOf(dir);
    await reg.ready;
    try {
      await reg.refresh();
      edit(join(dir, kind === 'json' ? 'model.json' : SALES), 'Vendas', 'Vendas Online');
      const seen = await watching(dir, () => reg.refresh());
      assert.deepEqual(seen, { reads: 1, mainReads: [] });
      assert.equal(nameOf(reg, 'vendas'), 'Vendas Online');
    } finally { reg.close(); }
  });
}

test('arquivo editado, criado ou removido: a base é recarregada em até um ciclo', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    edit(join(dir, SALES), 'Vendas', 'Compra'); // o mesmo tamanho
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
    const page = readFileSync(join(dir, SALES), 'utf8');
    writeFileSync(join(dir, 'application-component/frete.md'), page.replaceAll('vendas', 'frete').replaceAll('Compra', 'Frete'));
    await reg.refresh();
    assert.equal(nameOf(reg, 'frete'), 'Frete');
    mkdirSync(join(dir, 'node')); // um tipo que a base ainda não tinha
    writeFileSync(join(dir, 'node/servidor.md'), '---\nid: servidor\ntype: node\ntitle: Servidor\n---\n');
    await reg.refresh();
    assert.equal(nameOf(reg, 'servidor'), 'Servidor');
    rmSync(join(dir, 'application-component/frete.md'));
    await reg.refresh();
    assert.equal(reg.get('b').model.elements.has('frete'), false);
  } finally { reg.close(); }
});

test('modelo dividido em pastas aninhadas: a edição é vista', async () => {
  const dir = await smallBase('json');
  mkdirSync(join(dir, 'partes/modelo'), { recursive: true });
  fs.renameSync(join(dir, 'model.json'), join(dir, 'partes/modelo/geral.json'));
  const manifest = JSON.parse(readFileSync(join(dir, 'archlens.json'), 'utf8'));
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ ...manifest, layout: { model: 'partes/modelo/' } }));
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    edit(join(dir, 'partes/modelo/geral.json'), 'Vendas', 'Compra');
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
  } finally { reg.close(); }
});

test('atalho que volta para a própria base não impede a conferência', { skip: process.platform === 'win32' }, async () => {
  const dir = await smallBase('markdown');
  symlinkSync(dir, join(dir, 'volta'));
  symlinkSync(join(dir, 'nao-existe'), join(dir, 'quebrado'));
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    assert.equal((await watching(dir, () => reg.refresh())).reads, 0);
    edit(join(dir, SALES), 'Vendas', 'Compra');
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
  } finally { reg.close(); }
});

test('mudança feita por fora aparece na 1ª ação depois do intervalo, e sem uso nada é lido', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { checkMs: 30, retryMs: 20 });
  await reg.ready;
  try {
    const idle = await watching(dir, () => new Promise(done => setTimeout(done, 300)));
    assert.deepEqual(idle, { reads: 0, mainReads: [] });
    edit(join(dir, SALES), 'Vendas', 'Compra');
    await new Promise(done => setTimeout(done, 300));
    assert.equal(nameOf(reg, 'vendas'), 'Vendas', 'ninguém usou');
    assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Compra');
  } finally { reg.close(); }
});

test('dentro do intervalo, o uso não confere', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { checkMs: 60_000 });
  await reg.ready;
  try {
    edit(join(dir, SALES), 'Vendas', 'Compra');
    assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Vendas');
  } finally { reg.close(); }
});

test('releitura que passa da espera: responde com a cópia e termina em segundo plano', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { checkMs: 0, waitMs: 100 });
  await reg.ready;
  try {
    control(dirname(dir), { delayMs: 1000, only: ['readIfChanged'] });
    edit(join(dir, SALES), 'Vendas', 'Compra');
    const since = performance.now();
    assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Vendas');
    assert.ok(performance.now() - since < 800);
    await reg.refresh(); // a mesma que está em curso
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
    assert.deepEqual(calls(dirname(dir)), ['read', 'readIfChanged']);
  } finally { await reg.close(); }
});

test('conferir não espera a gravação em curso', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { checkMs: 0, waitMs: 5000 });
  await reg.ready;
  try {
    control(dirname(dir), { delayMs: 1500, only: ['read'] });
    const before = calls(dirname(dir)).length;
    const write = reg.write('b', 'writeNotes', { notes: { notes: 'x' } });
    while (calls(dirname(dir)).length === before) await new Promise(done => setTimeout(done, 5)); // já está no conector
    const since = performance.now();
    await reg.context('b');
    assert.ok(performance.now() - since < 1000, 'nada mudou ainda: não há o que reler');
    await write;
  } finally { await reg.close(); }
});

test('gbrain git: sem commit novo a base não é lida; com um, a ação seguinte mostra', async () => {
  const { user, write, raw } = gitSandbox();
  const ana = user('ana'), bia = user('bia');
  await write(ana.store(), raw('Vendas'));
  const reg = registryOf(bia.dir, { remoteCheckMs: 0 });
  await reg.ready;
  const top = dirname(bia.dir);
  try {
    for (let i = 0; i < 3; i++) await reg.refresh();
    assert.deepEqual(calls(top), ['read']);
    await write(ana.store(), raw('Compra'));
    assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Vendas', 'não espera o git');
    await reg.refresh();
    assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Compra');
    assert.deepEqual(calls(top), ['read', 'readIfChanged']);
  } finally { await reg.close(); }
});

test('uma base com a pasta travada não segura outra, e cada uso dela espera no máximo o prazo', async () => {
  const dir = await smallBase('markdown'), other = await smallBase('markdown');
  let stuck = false, asked = 0;
  const reach = p => { if (!stuck || p !== dir) return Promise.resolve(); asked++; return new Promise(() => {}); };
  const reg = createBaseRegistry({ bases: [{ id: 'b', path: dir }, { id: 'outra', path: other }] }, { checkMs: 0, waitMs: 300, worker: TEST_WORKER, reach });
  await reg.ready;
  try {
    stuck = true;
    const since = performance.now();
    const all = Promise.all(Array.from({ length: 10 }, () => reg.context('b')));
    await reg.context('outra');
    assert.ok(performance.now() - since < 250);
    for (const ctx of await all) assert.equal(ctx.model.elements.get('vendas').name, 'Vendas');
    assert.ok(performance.now() - since < 600);
    assert.equal(asked, 1);
  } finally { await reg.close(); }
});

test('edição feita durante a leitura entra no ciclo seguinte', async () => {
  const dir = await smallBase('markdown');
  let worker;
  process.once('worker', w => { worker = w; });
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    edit(join(dir, SALES), 'Vendas', 'Compra');
    // o worker já leu quando a resposta chega; a edição é feita antes de a leitura ser aceita
    const onAnswer = m => { if ('result' in m) { worker.off('message', onAnswer); edit(join(dir, SALES), 'Compra', 'Varejo'); } };
    worker.prependListener('message', onAnswer);
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Varejo');
  } finally { reg.close(); }
});

test('reload sem conferência em curso confere uma vez só: numa base grande, cada uma percorre todas as páginas', async () => {
  const dir = await smallBase('json');
  let asked = 0;
  const reg = createBaseRegistry({ bases: [{ id: 'b', path: dir }] }, { checkMs: 60_000, worker: TEST_WORKER, reach: async () => { asked++; } });
  try {
    await reg.ready;
    asked = 0;
    await reg.reload('b');
    assert.equal(asked, 1);
  } finally { await reg.close(); }
});

test('reload depois de gravar continua lendo a versão nova', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    const { store, version } = reg.get('b');
    await openStore(store.locator).apply([{ op: 'upsertElement', element: { id: 'vendas', type: 'application-component', name: 'Compra', c4: { kind: 'softwareSystem' } } }], { baseVersion: version });
    await reg.reload('b');
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
    const seen = await watching(dir, () => reg.reload('b'));
    assert.deepEqual(seen, { reads: 1, mainReads: [] }, 'reload lê mesmo sem mudança');
  } finally { reg.close(); }
});

test('a leitura local espera a gravação da GUI, e o modelo antigo segue servindo', async () => {
  const dir = await smallBase('markdown'), other = await smallBase('markdown');
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'b', path: dir }, { id: 'outra', path: other }] }, { checkMs: 100000, worker: TEST_WORKER });
  await reg.ready;
  try {
    await reg.refresh();
    control(dirname(dir), { delayMs: 1500, only: ['read'] });
    const before = calls(dirname(dir)).length;
    const write = reg.write('b', 'writeNotes', { notes: { notes: 'x' } });
    while (calls(dirname(dir)).length === before) await new Promise(done => setTimeout(done, 5)); // a gravação já está no conector
    edit(join(dir, SALES), 'Vendas', 'Compra');
    edit(join(other, SALES), 'Vendas', 'Compra');
    let refreshed;
    const others = calls(dirname(other)).length;
    const seen = await watching(dir, async () => {
      refreshed = reg.refresh();
      await reg.reload('outra'); // espera o ciclo da outra, começado depois do desta, e lê outra vez
    });
    assert.equal(reg.get('outra').model.elements.get('vendas').name, 'Compra');
    assert.deepEqual([seen.reads, calls(dirname(other)).length - others], [0, 2], 'só as duas leituras da outra base');
    assert.equal(nameOf(reg, 'vendas'), 'Vendas');
    await write;
    await refreshed;
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
  } finally { reg.close(); }
});

test('percorrer os arquivos não segura a fila da base', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { waitMs: 1 }); // quem usa não espera o percurso: só a fila interessa aqui
  await reg.ready;
  const { statSync: original } = fs;
  const order = [];
  try {
    await reg.refresh();
    edit(join(dir, SALES), 'Vendas', 'Compra');
    let write;
    // o pedido da GUI chega com o percurso no meio, e o percurso dá a vez logo depois
    fs.statSync = (path, ...rest) => {
      if (String(path).endsWith('vendas.md') && !write) write = reg.run('b', 'docs', null).then(() => order.push('trabalho'));
      if (write) for (const until = performance.now() + 30; performance.now() < until;); // o resto do percurso demora mais que o trabalho
      if (String(path).startsWith(dir)) order.push('percurso');
      return original(path, ...rest);
    };
    syncBuiltinESMExports();
    await reg.refresh();
    await write;
    assert.ok(order.indexOf('trabalho') < order.lastIndexOf('percurso'), order.join(' '));
    assert.equal(nameOf(reg, 'vendas'), 'Compra');
  } finally {
    fs.statSync = original;
    syncBuiltinESMExports();
    reg.close();
  }
});

test('base que deixa de ser lida aparece com erro e volta sozinha', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir);
  await reg.ready;
  const manifest = readFileSync(join(dir, 'archlens.json'), 'utf8');
  try {
    await reg.refresh();
    rmSync(join(dir, 'archlens.json'));
    await reg.refresh();
    assert.deepEqual(reg.list(), [{ id: 'b', name: 'b', ok: false, error: 'E_GUI_BASE: a base está vazia ou não existe' }]);
    const seen = await watching(dir, () => reg.refresh());
    assert.equal(seen.reads, 1, 'com erro, tenta de novo a cada ciclo');
    writeFileSync(join(dir, 'archlens.json'), manifest);
    await reg.refresh();
    assert.equal(nameOf(reg, 'vendas'), 'Vendas');
  } finally { reg.close(); }
});

test('base trocada de conector: o contexto passa a usar o conector novo', async () => {
  const dir = await smallBase('json');
  const other = await smallBase('markdown');
  const reg = registryOf(dir);
  await reg.ready;
  try {
    await reg.refresh();
    assert.equal(reg.get('b').store.kind, 'json');
    rmSync(dir, { recursive: true });
    cpSync(other, dir, { recursive: true });
    await reg.refresh();
    assert.equal(reg.get('b').store.kind, 'markdown');
    assert.equal(nameOf(reg, 'vendas'), 'Vendas');
  } finally { reg.close(); }
});

const manifestOf = dir => join(dir, 'archlens.json');
const pointTo = (dir, store) => writeFileSync(manifestOf(dir), JSON.stringify({ ...JSON.parse(readFileSync(manifestOf(dir), 'utf8')), store }));

test('base local que vai para o gbrain (mcp) e volta usa de novo o conector local', async () => {
  const dir = await smallBase('json');
  const reg = registryOf(dir, { checkMs: 100000, remoteCheckMs: 100000 });
  await reg.ready;
  try {
    await reg.refresh();
    pointTo(dir, { kind: 'gbrain', mode: 'mcp', server: 'x' });
    await reg.refresh();
    assert.match(reg.list()[0].error, /E_REMOTE_STALE/); // o espelho ainda não existe
    pointTo(dir, { kind: 'json' });
    await reg.refresh();
    assert.equal(reg.get('b').store.kind, 'json');
    assert.deepEqual([reg.get('b').store.remote, reg.get('b').store.mcp], [false, false]);
    assert.equal(nameOf(reg, 'vendas'), 'Vendas');
    await reg.refresh(); // a primeira conferência depois da volta ainda não tem com o que comparar
    const seen = await watching(dir, () => reg.refresh());
    assert.equal(seen.reads, 0, 'volta a ser conferida como base local');
  } finally { reg.close(); }
});

test('base local que vai para o gbrain (git) e volta, com o mesmo conteúdo, troca de conector nas duas', async () => {
  const { user, write, raw } = gitSandbox();
  const ana = user('ana'), bia = user('bia');
  await write(ana.store(), raw('Vendas'));
  const { dir } = bia;
  const gbrain = JSON.parse(readFileSync(manifestOf(dir), 'utf8')).store;
  pointTo(dir, { kind: 'json' });
  await write(openStore(resolveBase(dir)), raw('Vendas'));
  const reg = registryOf(dir, { checkMs: 100000, remoteCheckMs: 100000 });
  await reg.ready;
  try {
    await reg.refresh();
    const local = reg.get('b');
    assert.equal(local.store.kind, 'json');
    pointTo(dir, gbrain);
    await reg.refresh();
    const remote = reg.get('b');
    assert.equal(remote.version, local.version);
    assert.equal(remote.store.kind, 'gbrain');
    pointTo(dir, { kind: 'json' });
    await reg.refresh();
    assert.equal(reg.get('b').version, local.version);
    assert.equal(reg.get('b').store.kind, 'json');
  } finally { reg.close(); }
});

test('base gbrain que muda de branch com o mesmo conteúdo passa a gravar na branch nova', async () => {
  const { user, write, raw } = gitSandbox();
  const ana = user('ana'), bia = user('bia');
  const { store: main } = JSON.parse(readFileSync(manifestOf(ana.dir), 'utf8'));
  await write(ana.store(), raw('Vendas'));
  pointTo(ana.dir, { ...main, branch: 'outra' });
  await write(ana.store(), raw('Vendas'));
  const reg = registryOf(bia.dir, { checkMs: 100000, remoteCheckMs: 100000 });
  await reg.ready;
  try {
    const before = reg.get('b');
    pointTo(bia.dir, { ...JSON.parse(readFileSync(manifestOf(bia.dir), 'utf8')).store, branch: 'outra' });
    await reg.refresh();
    assert.equal(reg.get('b').version, before.version);
    await reg.write('b', 'writeNotes', { notes: { notes: 'Escrita pela GUI.' } });
    assert.match((await ana.store().read()).notes.notes, /Escrita pela GUI\./);
  } finally { reg.close(); }
});

test('primeira carga: ready espera todas; a base que falha não impede as outras nem rejeita', async () => {
  const good = await smallBase('json'), bad = join(tmp(), 'nada');
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'ruim', path: bad }, { id: 'boa', path: good }] }, { checkMs: 100000 });
  try {
    assert.deepEqual(reg.list()[1], { id: 'boa', name: 'boa', ok: false, loading: true });
    assert.throws(() => reg.get('boa'), /ainda carregando/);
    await reg.ready;
    const [ruim, boa] = reg.list();
    assert.equal(ruim.ok, false);
    assert.ok(ruim.error);
    assert.deepEqual(boa, { id: 'boa', name: 'Empresa', ok: true });
  } finally { reg.close(); }
});

test('arquivo que se quebra entre duas conferências: a base sai do ar com o erro, sem rejeição solta, e volta quando consertado', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { checkMs: 0, retryMs: 20 });
  const loose = [];
  const onLoose = e => loose.push(e);
  process.on('unhandledRejection', onLoose);
  const until = async ok => { const limit = Date.now() + 10000; while (reg.list()[0].ok !== ok && Date.now() < limit) await new Promise(done => setTimeout(done, 20)); };
  try {
    await reg.ready;
    const manifest = readFileSync(manifestOf(dir), 'utf8');
    writeFileSync(manifestOf(dir), '{');
    await assert.rejects(reg.context('b'), /archlens\.json/);
    assert.equal(reg.list()[0].ok, false);
    assert.match(reg.list()[0].error, /archlens\.json/);
    writeFileSync(manifestOf(dir), manifest);
    await until(true);
    assert.equal(nameOf(reg, 'vendas'), 'Vendas');
    assert.deepEqual(loose, []);
  } finally { process.off('unhandledRejection', onLoose); reg.close(); }
});

test('conferência pedida durante a primeira carga espera por ela em vez de ler outra vez', async () => {
  const dir = await smallBase('markdown');
  const seen = await watching(dir, async () => {
    const reg = registryOf(dir);
    try {
      await reg.refresh();
      assert.equal(nameOf(reg, 'vendas'), 'Vendas');
    } finally { reg.close(); }
  });
  assert.deepEqual(seen, { reads: 1, mainReads: [] });
});

test('a primeira conferência já sabe o que a carga leu', async () => {
  const dir = await smallBase('json');
  const reg = registryOf(dir);
  await reg.ready;
  try {
    assert.deepEqual(calls(dirname(dir)), ['read']);
    for (let i = 0; i < 3; i++) await reg.refresh();
    assert.deepEqual(calls(dirname(dir)), ['read']);
  } finally { await reg.close(); }
});

test('edição só na documentação: quem lê depois recebe o texto novo', async () => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir);
  await reg.ready;
  try {
    const page = readFileSync(join(dir, SALES), 'utf8');
    writeFileSync(join(dir, SALES), `${page.trimEnd()}\n\nTexto escrito à mão.\n`);
    await reg.refresh();
    const before = calls(dirname(dir)).length;
    assert.match(await reg.get('b').readDoc('vendas'), /Texto escrito à mão\./);
    assert.equal(await reg.get('b').readDoc('toString'), null);
    assert.equal(calls(dirname(dir)).length, before, 'da cópia, sem ir ao conector');
    const { ctx, out } = await reg.run('b', 'docs', null);
    assert.match(out.vendas, /Texto escrito à mão\./);
    assert.equal(ctx, reg.get('b'));
  } finally { await reg.close(); }
});

test('uma base lenta não segura outra', async () => {
  const slow = await smallBase('markdown'), other = await smallBase('markdown');
  const reg = createBaseRegistry({ port: 1, bases: [{ id: 'lenta', path: slow }, { id: 'outra', path: other }] }, { checkMs: 100000, worker: TEST_WORKER });
  await reg.ready;
  try {
    control(dirname(slow), { delayMs: 2000, only: ['readIfChanged'] });
    const reading = reg.reload('lenta');
    await new Promise(done => setTimeout(done, 100));
    const since = performance.now();
    await reg.run('outra', 'docs', null);
    assert.ok(performance.now() - since < 200);
    assert.equal(reg.get('lenta').model.elements.get('vendas').name, 'Vendas', 'o modelo em memória segue servindo');
    await reading;
  } finally { await reg.close(); }
});

test('building: um de cada vez por base, mesmo depois de uma falha', async () => {
  const reg = registryOf(await smallBase('json'));
  await reg.ready;
  try {
    const order = [];
    const step = (name, ms, error) => reg.building('b', async () => {
      order.push(`+${name}`);
      await new Promise(done => setTimeout(done, ms));
      order.push(`-${name}`);
      if (error) throw new Error(name);
    });
    await Promise.all([assert.rejects(step('a', 30, true), /a/), step('b', 0)]);
    assert.deepEqual(order, ['+a', '-a', '+b', '-b']);
  } finally { await reg.close(); }
});

/** A base that leaves the memory soon; `parked` tells when. */
async function parking(t, parkMs = 100) {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { parkMs });
  t.after(() => reg.close());
  const parked = [];
  reg.onPark(id => parked.push(id));
  await reg.ready;
  const gone = async n => { for (let i = 0; parked.length < n; i++) { assert.ok(i < 500, 'não saiu'); await new Promise(done => setTimeout(done, 10)); } };
  return { dir, top: dirname(dir), reg, parked, gone };
}

test('sem uso, a base sai da memória e o worker fecha; continua na lista, com o nome, e volta inteira', async t => {
  const { dir, top, reg, gone } = await parking(t);
  const before = reg.list();
  await gone(1);
  assert.throws(() => reg.get('b'), { code: 'E_GUI_BASE' });
  assert.deepEqual(reg.list(), before);
  assert.equal(reg.storeOf('b').kind, 'markdown');
  edit(join(dir, SALES), 'Vendas', 'Compra');
  const [a, b] = await Promise.all([reg.context('b'), reg.context('b')]);
  assert.equal(a, b);
  assert.equal(a.model.elements.get('vendas').name, 'Compra');
  assert.deepEqual(calls(top), ['read', 'read'], 'uma leitura só, num worker novo');
});

test('a base que saiu é esperada até o fim da leitura, e não só até o prazo do uso', async t => {
  const dir = await smallBase('markdown');
  const reg = registryOf(dir, { parkMs: 100, waitMs: 50 });
  t.after(() => reg.close());
  await reg.ready;
  await new Promise(done => { const hold = setInterval(() => {}, 1000); reg.onPark(() => { clearInterval(hold); done(); }); }); // its own timer does not hold the process
  control(dirname(dir), { delayMs: 500 });
  assert.equal((await reg.context('b')).model.elements.get('vendas').name, 'Vendas');
});

test('pedido, gravação ou desenho das visões em curso a mantém', async t => {
  const { top, reg, parked, gone } = await parking(t, 150);
  control(top, { delayMs: 600 });
  await reg.write('b', 'writeNotes', { notes: { notes: 'x' } });
  assert.deepEqual(parked, []);
  await reg.building('b', () => new Promise(done => setTimeout(done, 600)));
  assert.deepEqual(parked, []);
  assert.ok(reg.get('b'));
  await gone(1);
});

test('cada uso adia a saída', async t => {
  const { reg, parked, gone } = await parking(t, 400);
  for (let i = 0; i < 8; i++) { await reg.context('b'); await new Promise(done => setTimeout(done, 100)); }
  assert.deepEqual(parked, []);
  await gone(1);
});
