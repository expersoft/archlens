import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { startServer } from './app.ts';
import { HOST_CSP } from './headers.ts';
import { CLIENT_SCRIPT_HASH } from '../../../scripts/lib/render.ts';
import { createBaseRegistry } from './bases.ts';
import { calls, control, TEST_WORKER } from './test-control.ts';
import { runTool } from './ask/tools.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { initBase } from '../../../scripts/lib/store/config.ts';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import { createViewPool } from './view-pool.ts';
import { chainBase, PANORAMA, poolWith, viewError } from './test-bases.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ex = n => join(root, 'examples', n, 'architecture');
const tmp = () => mkdtempSync(join(tmpdir(), 'archlens-gui-'));
const config = () => ({ port: 0, bases: [
  { id: 'loja-online', path: ex('loja-online') }, { id: 'telemedicina', path: ex('telemedicina') }] });

async function withServer(fn, opts = {}) {
  const srv = await startServer({ config: config(), ...opts });
  await srv.ready;
  try { await fn(srv.url, srv); } finally { await srv.close(); }
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const LAND = { notation: 'c4', level: 'landscape' };

/** Two people over one gbrain git remote, base already written; git is hermetic, and the workers inherit process.env. */
async function gbrainUsers() {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' };
  Object.assign(process.env, env);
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
  const ana = user('ana'), bia = user('bia');
  const s = ana.store();
  await s.apply(diffRaw(await s.read(), { notes: {}, raw: {
    archlens: '2.0', name: 'Empresa',
    model: { elements: [{ id: 'vendas', type: 'application-component', name: 'Vendas', c4: { kind: 'softwareSystem' } }], relationships: [] },
    changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }],
  } }), { baseVersion: await s.version() });
  return { ana, bia, remote };
}

test('GET /api/bases lista as duas bases de exemplo', () => withServer(async url => {
  const r = await fetch(`${url}/api/bases`);
  assert.equal(r.status, 200);
  const l = await r.json();
  assert.deepEqual(l.map(b => b.id), ['loja-online', 'telemedicina']);
  assert.ok(l.every(b => b.ok));
}));

test('POST crossing: a visão do que cruza entre duas unidades', () => withServer(async url => {
  const r = await post(`${url}/api/bases/loja-online/crossing`, { units: ['plat-vendas', 'plat-backoffice'] });
  assert.equal(r.status, 200);
  const x = await r.json();
  assert.match(x.title, /: o que cruza$/);
  assert.ok('archimate' in x && 'c4' in x);
}));

test('POST crossing: recusas em 400, com mensagem em português', async () => {
  const dir = join(tmp(), 'architecture');
  initBase(dir, { name: 'Unidades', store: { kind: 'json' } });
  const s = openStore(resolveBase(dir));
  const unit = (id, extra) => ({ id, type: 'grouping', name: id, ...extra });
  await s.apply(diffRaw(await s.read(), { notes: {}, raw: {
    archlens: '2.0', name: 'Unidades',
    model: { elements: [unit('pg'), unit('lg'), unit('velha', { status: 'retired' }), { id: 'f', type: 'business-function', name: 'F' }], relationships: [] },
    changelog: [{ id: '2026-10-01-01', date: '2026-10-01', summary: 'início', added: [], changed: [], status: {}, removed: [], decisions: [] }],
  } }), { baseVersion: await s.version() });
  await withServer(async url => {
    const recusa = async (body, message) => {
      const r = await post(`${url}/api/bases/u/crossing`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error, message);
    };
    for (const body of [{}, { units: 'pg' }, { units: ['pg'] }, { units: ['pg', 'pg'] }, null]) await recusa(body, /pelo menos duas unidades diferentes/);
    await recusa({ units: ['pg', 'nada'] }, /"nada" não existe na base/);
    await recusa({ units: ['pg', 'f'] }, /"F" não é uma unidade de negócio/);
    await recusa({ units: ['pg', 'velha'] }, /"velha" está aposentada/);
    const ok = await post(`${url}/api/bases/u/crossing`, { units: ['pg', 'lg'] });
    assert.deepEqual(await ok.json(), { title: 'pg e lg: o que cruza', archimate: null, c4: null });
  }, { config: { port: 0, bases: [{ id: 'u', path: dir }] } });
});

test('POST folder: a visão de uma pasta da árvore; pedido inválido dá 400', () => withServer(async url => {
  const rota = `${url}/api/bases/loja-online/folder`;
  const r = await post(rota, { ids: ['loja'], title: 'Sistemas', notation: 'c4' });
  assert.equal(r.status, 200);
  const x = await r.json();
  assert.equal(x.open, 'c4');
  assert.equal(x.archimate.title, 'Sistemas');
  for (const body of [{}, { ids: ['nada'] }, null]) assert.equal((await post(rota, body)).status, 400);
}));

test('POST view: landscape da loja, embutida e com cache', () => withServer(async url => {
  const r = await post(`${url}/api/bases/loja-online/view`, { spec: LAND });
  assert.equal(r.status, 200);
  const v = await r.json();
  assert.ok(v.nodes.includes('loja'));
  assert.ok(!v.html.includes('class="bar"'));
  assert.equal(v.cached, false);
  const again = await (await post(`${url}/api/bases/loja-online/view`, { spec: { level: 'landscape', notation: 'c4' } })).json();
  assert.equal(again.cached, true);
}));

test('POST view: erros 400 com texto do resolveView, JSON ruim e spec ausente', () => withServer(async url => {
  const r = await post(`${url}/api/bases/loja-online/view`, { spec: { notation: 'c4', level: 'container', scope: 'nao-existe' } });
  assert.equal(r.status, 400);
  const e = await r.json();
  assert.ok(e.error);
  assert.equal((await post(`${url}/api/bases/loja-online/view`, '{ruim')).status, 400);
  assert.equal((await post(`${url}/api/bases/loja-online/view`, {})).status, 400);
  assert.equal((await fetch(`${url}/api/bases/zzz/catalog`)).status, 404);
}));

test('GET elements: id com ponto; id desconhecido codificado dá 400', () => withServer(async url => {
  const r = await fetch(`${url}/api/bases/telemedicina/elements/${encodeURIComponent('tele.api')}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.card.element.name, 'API de Agendamento');
  assert.ok(j.actions.some(a => a.label === 'Matriz de dependência'));
  const bad = await fetch(`${url}/api/bases/telemedicina/elements/${encodeURIComponent('a/b c')}`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'E_UNKNOWN_REF');
}));

test('POST elements/:id/actions com {notation}: vale a notação escolhida, sem visão na tela; valor inválido dá 400', () => withServer(async url => {
  const rota = `${url}/api/bases/telemedicina/elements/tele/actions`;
  const principal = async body => (await (await post(rota, body)).json()).actions.find(a => a.main)?.label;
  assert.equal(await principal({}), 'Contexto (C4)');
  assert.equal(await principal({ notation: 'c4' }), 'Contexto (C4)');
  assert.equal(await principal({ notation: 'archimate' }), 'Ver em ArchiMate (camadas)');
  assert.equal((await post(rota, { notation: 'uml' })).status, 400);
}));

test('GET elements/:id/actions: só as ações; id desconhecido dá 400', () => withServer(async url => {
  const r = await fetch(`${url}/api/bases/telemedicina/elements/${encodeURIComponent('tele.api')}/actions`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(Object.keys(j), ['actions']);
  assert.ok(j.actions.some(a => a.label === 'Matriz de dependência'));
  const bad = await fetch(`${url}/api/bases/telemedicina/elements/nao-existe/actions`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'E_UNKNOWN_REF');
}));

test('ações com a visão atual ArchiMate: clique duplo em camadas', () => withServer(async url => {
  const spec = { notation: 'archimate', viewpoint: 'layered', anchor: 'loja' };
  const r = await post(`${url}/api/bases/loja-online/elements/${encodeURIComponent('loja')}/actions`, { spec });
  assert.equal(r.status, 200);
  const { actions } = await r.json();
  const primary = actions.find(a => a.primary && a.spec);
  assert.equal(primary.spec.notation, 'archimate');
  // sem spec no corpo, a primária segue a de hoje (C4)
  const plain = (await (await post(`${url}/api/bases/loja-online/elements/${encodeURIComponent('loja')}/actions`, {})).json()).actions;
  assert.equal(plain.find(a => a.primary && a.spec).spec.notation, 'c4');
}));

test('método não suportado numa rota existente continua 405', () => withServer(async url => {
  const r = await fetch(`${url}/api/bases/loja-online/elements/loja/actions`, { method: 'PUT' });
  assert.equal(r.status, 405);
}));

test('spec que não é objeto: 400', () => withServer(async url => {
  const r = await post(`${url}/api/bases/loja-online/elements/${encodeURIComponent('loja')}/actions`, { spec: 'x' });
  assert.equal(r.status, 400);
}));

test('o cartão sai do snapshot em memória, sem reler o conector', async () => {
  const dir = join(tmp(), 'arch');
  cpSync(ex('loja-online'), dir, { recursive: true });
  const cfg = { port: 0, bases: [{ id: 'l', path: dir }] };
  const registry = createBaseRegistry(cfg, { checkMs: 100000, worker: TEST_WORKER });
  await registry.ready;
  const srv = await startServer({ config: cfg, registry });
  try {
    const id = registry.get('l').model.elements.keys().next().value;
    const r = await fetch(`${srv.url}/api/bases/l/elements/${encodeURIComponent(id)}`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).card.element.id, id);
    assert.deepEqual(calls(dirname(dir)), ['read'], 'só a primeira carga');
  } finally { await srv.close(); registry.close(); }
});

// --- Documentation of a node: its own route, read when the tab opens. ---
const END = '<!-- archlens:end -->';
const PEDIDOS = 'application-component/loja.pedidos.md';
const MARK = 'MARCADOR-DA-DOCUMENTACAO';
/** What a person does in the editor: only the part after the archlens block changes. */
const editPage = (dir, text, rel = PEDIDOS) => {
  const t = readFileSync(join(dir, rel), 'utf8');
  writeFileSync(join(dir, rel), `${t.slice(0, t.indexOf(END) + END.length)}\n\n${text}\n`);
};
async function withVault(fn) {
  const dir = join(tmp(), 'arch');
  cpSync(join(root, 'examples/loja-online-vault/architecture'), dir, { recursive: true });
  editPage(dir, `${MARK} com [[loja/pagamentos|Pagamentos]].`);
  const cfg = { port: 0, bases: [{ id: 'v', path: dir }] };
  const registry = createBaseRegistry(cfg, { checkMs: 100000 });
  await registry.ready;
  const srv = await startServer({ config: cfg, registry });
  try { await fn(srv.url, dir, registry); } finally { await srv.close(); registry.close(); }
}
const docUrl = (url, id = 'loja.pedidos', base = 'v') => `${url}/api/bases/${base}/elements/${encodeURIComponent(id)}/doc`;

test('GET doc: o texto do nó sem wikilink, null quando não há, e id desconhecido é 400', () => withVault(async url => {
  assert.deepEqual(await (await fetch(docUrl(url))).json(), { text: `${MARK} com Pagamentos.` });
  assert.deepEqual(await (await fetch(docUrl(url, 'loja.web'))).json(), { text: null });
  const bad = await fetch(docUrl(url, 'nao-existe'));
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'E_UNKNOWN_REF');
}));

test('o cartão e a visão não transportam a documentação', () => withVault(async url => {
  const card = await (await fetch(`${url}/api/bases/v/elements/loja.pedidos`)).text();
  assert.equal(JSON.parse(card).docs, true);
  assert.ok(!card.includes(MARK));
  const view = await (await post(`${url}/api/bases/v/view`, { spec: { notation: 'c4', level: 'container', scope: 'loja' } })).text();
  assert.ok(view.includes('loja.pedidos'));
  assert.ok(!view.includes(MARK));
}));

test('edição direta aparece sem reiniciar', () => withVault(async (url, dir, registry) => {
  editPage(dir, 'Texto novo, escrito no editor.');
  await registry.refresh();
  assert.deepEqual(await (await fetch(docUrl(url))).json(), { text: 'Texto novo, escrito no editor.' });
}));

test('`docs` é false em base JSON', () => withServer(async url => {
  assert.equal((await (await fetch(`${url}/api/bases/loja-online/elements/loja`)).json()).docs, false);
  assert.deepEqual(await (await fetch(docUrl(url, 'loja', 'loja-online'))).json(), { text: null });
}));

test('base gbrain git: a rota lê fora da thread principal e devolve o texto atual do remoto', async () => {
  const { ana, bia } = await gbrainUsers();
  const put = async text => { const s = ana.store(); await s.apply([{ op: 'putDoc', id: 'vendas', text }], { baseVersion: await s.version() }); };
  await put('Primeiro texto');
  const cfg = { port: 0, bases: [{ id: 'g', path: bia.dir }] };
  const registry = createBaseRegistry(cfg, { checkMs: 100000, remoteCheckMs: 100000 });
  await registry.ready;
  const srv = await startServer({ config: cfg, registry });
  try {
    assert.deepEqual(Object.values(registry.get('g').store).filter(v => typeof v === 'function'), [], 'não há conector na thread principal');
    const route = async () => (await fetch(docUrl(srv.url, 'vendas', 'g'))).json();
    assert.deepEqual(await route(), { text: 'Primeiro texto' });
    await put('Texto mudou no remoto');
    await registry.refresh();
    assert.deepEqual(await route(), { text: 'Texto mudou no remoto' });
    assert.equal(registry.list()[0].error, undefined);
    const card = await runTool(registry.get('g'), 'element_card', { id: 'vendas' });
    assert.ok(card.content.includes('Texto mudou no remoto'), card.content);
  } finally { await srv.close(); registry.close(); }
});

test('base gbrain git: sem o remoto, element_card traz o cartão com a documentação da última leitura', async () => {
  const { ana, bia, remote } = await gbrainUsers();
  const s = ana.store();
  await s.apply([{ op: 'putDoc', id: 'vendas', text: 'Texto lido antes' }], { baseVersion: await s.version() });
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'g', path: bia.dir }] }, { checkMs: 100000, remoteCheckMs: 100000 });
  await registry.ready;
  try {
    rmSync(remote, { recursive: true });
    const r = await runTool(registry.get('g'), 'element_card', { id: 'vendas' });
    assert.ok(r.ok, r.content);
    assert.ok(r.content.startsWith('# Vendas\n'));
    assert.match(r.content, /Texto lido antes/);
    assert.doesNotMatch(r.content, /documentação indisponível/);
  } finally { registry.close(); }
});

test('GET find: busca por nome', () => withServer(async url => {
  const l = await (await fetch(`${url}/api/bases/telemedicina/find?q=agendamento`)).json();
  assert.ok(l.slice(0, 3).some(e => e.id === 'tele.api'));
  assert.ok(l.every(e => typeof e.score === 'number' && e.kind !== undefined));
  assert.deepEqual(await (await fetch(`${url}/api/bases/telemedicina/find?q=`)).json(), []);
}));

test('GET catalog: visões salvas e sugeridas, elementos', () => withServer(async url => {
  const c = await (await fetch(`${url}/api/bases/telemedicina/catalog`)).json();
  assert.equal(c.id, 'telemedicina');
  assert.ok(c.views.length > 0 && c.views.every(v => v.key && v.spec && typeof v.saved === 'boolean'));
  assert.ok(c.views.some(v => !v.saved));
  const api = c.elements.find(e => e.id === 'tele.api');
  assert.equal(api.name, 'API de Agendamento');
  assert.ok('layer' in api && 'kind' in api && 'parent' in api && 'group' in api);
}));

test('refresh invalida o cache', async () => {
  const dir = join(tmp(), 'arch');
  cpSync(ex('loja-online'), dir, { recursive: true });
  const cfg = { port: 0, bases: [{ id: 'l', path: dir }] };
  const registry = createBaseRegistry(cfg, { checkMs: 100000 });
  await registry.ready;
  const srv = await startServer({ config: cfg, registry });
  try {
    const u = `${srv.url}/api/bases/l/view`;
    await post(u, { spec: LAND });
    assert.equal((await (await post(u, { spec: LAND })).json()).cached, true);
    const m = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
    m.elements[0].name = 'Outro Nome';
    writeFileSync(join(dir, 'model.json'), JSON.stringify(m, null, 2));
    await registry.refresh();
    assert.equal((await (await post(u, { spec: LAND })).json()).cached, false);
  } finally { await srv.close(); registry.close(); }
});

test('flip: 400 sem spec, troca C4 por ArchiMate; rota desconhecida é 404; sem staticDir não-api é 404', () => withServer(async url => {
  assert.equal((await post(`${url}/api/bases/loja-online/flip`, {})).status, 400);
  assert.deepEqual((await (await post(`${url}/api/bases/loja-online/flip`, { spec: LAND })).json()).spec,
    { notation: 'archimate', viewpoint: 'application', granularity: 'container' });
  assert.equal((await fetch(`${url}/api/nada`)).status, 404);
  assert.equal((await fetch(`${url}/`)).status, 404);
}));

test('corpo acima de 1 MB dá 413', () => withServer(async url => {
  const r = await post(`${url}/api/bases/loja-online/view`, JSON.stringify({ spec: LAND, pad: 'x'.repeat(1024 * 1024 + 10) }));
  assert.equal(r.status, 413);
}));

test('estáticos: tipos, fallback para index.html e path traversal', async () => {
  const parent = tmp();
  const dir = join(parent, 'web');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<h1>oi</h1>');
  writeFileSync(join(dir, 'assets', 'a.js'), 'x');
  writeFileSync(join(parent, 'segredo.txt'), 'segredo');
  await withServer(async url => {
    const idx = await fetch(`${url}/`);
    assert.match(idx.headers.get('content-type'), /text\/html/);
    assert.equal(await idx.text(), '<h1>oi</h1>');
    const js = await fetch(`${url}/assets/a.js`);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.equal(await (await fetch(`${url}/qualquer/rota`)).text(), '<h1>oi</h1>');
    assert.equal((await fetch(`${url}/api/nada`)).status, 404);
    assert.notEqual(await (await fetch(`${url}/%2e%2e/segredo.txt`)).text(), 'segredo');
    assert.notEqual(await (await fetch(`${url}/..%2fsegredo.txt`)).text(), 'segredo');
  }, { staticDir: dir });
});

test('escuta em 127.0.0.1 por padrão e aceita config.host', async () => {
  const a = await startServer({ config: config() });
  try { assert.equal(a.address, '127.0.0.1'); assert.match(a.url, /^http:\/\/localhost:\d+$/); } finally { await a.close(); }
  const b = await startServer({ config: { ...config(), host: '0.0.0.0', auth: false } });
  try { assert.equal(b.address, '0.0.0.0'); assert.match(b.url, /^http:\/\/0\.0\.0\.0:\d+$/); } finally { await b.close(); }
});

test('importar index.ts não inicia servidor e exporta a API', async () => {
  const code = `const m = await import(${JSON.stringify(new URL('./index.ts', import.meta.url).href)}); console.log(JSON.stringify([typeof m.startServer, typeof m.loadConfig, m.DIST_DIR]));`;
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10000 });
  const [a, b, dist] = JSON.parse(out.trim());
  assert.equal(a, 'function'); assert.equal(b, 'function');
  assert.ok(dist.endsWith(join('apps', 'gui', 'dist')));
});

const rawGet = (url, host) => new Promise((ok, fail) => {
  const u = new URL(url);
  const req = request({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { host } }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
  });
  req.on('error', fail);
  req.end();
});

test('Host: recusa nomes estranhos (DNS rebinding) e aceita localhost, 127.0.0.1 e [::1]', () => withServer(async url => {
  const port = new URL(url).port;
  const evil = await rawGet(`${url}/api/bases`, 'evil.example');
  assert.equal(evil.status, 403);
  assert.ok(JSON.parse(evil.body).error);
  assert.equal((await rawGet(`${url}/api/bases`, `EVIL.example:${port}`)).status, 403);
  for (const h of [`localhost:${port}`, `LocalHost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, 'localhost']) {
    assert.equal((await rawGet(`${url}/api/bases`, h)).status, 200, h);
  }
}));

test('Host: com host configurado aceita esse nome; com 0.0.0.0 aceita qualquer um', async () => {
  const a = await startServer({ config: { ...config(), host: '127.0.0.1' } });
  try {
    assert.equal((await rawGet(`${a.url}/api/bases`, 'evil.example')).status, 403);
    assert.equal((await rawGet(`${a.url}/api/bases`, `127.0.0.1:${new URL(a.url).port}`)).status, 200);
  } finally { await a.close(); }
  const b = await startServer({ config: { ...config(), host: '0.0.0.0', auth: false } });
  try {
    const port = new URL(b.url).port;
    assert.equal((await rawGet(`http://127.0.0.1:${port}/api/bases`, 'arquitetura.empresa.com')).status, 200);
  } finally { await b.close(); }
});

test('toda resposta traz a CSP do host e os cabeçalhos de segurança', () => withServer(async url => {
  assert.equal(HOST_CSP, `default-src 'self'; script-src 'self' '${CLIENT_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`);
  const want = {
    'content-security-policy': HOST_CSP,
    'x-frame-options': 'SAMEORIGIN',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'cross-origin-opener-policy': 'same-origin',
  };
  const view = await post(`${url}/api/bases/telemedicina/view`, { spec: LAND });
  for (const r of [await fetch(`${url}/api/bases`), await fetch(`${url}/api/info`), await fetch(`${url}/api/nada`), view, await rawGet(`${url}/api/bases`, 'evil.example')]) {
    const h = r.headers instanceof Headers ? k => r.headers.get(k) : k => r.headers[k];
    for (const [k, v] of Object.entries(want)) assert.equal(h(k), v, k);
  }
}));

test('a fonte do diagrama é a mesma da GUI, arquivo por arquivo', () => {
  for (const weight of [400, 700]) {
    const f = `atkinson-hyperlegible-next-latin-${weight}-normal.woff2`;
    assert.ok(readFileSync(join(root, 'scripts/lib/render/fonts', f)).equals(readFileSync(join(root, 'apps/gui/node_modules/@fontsource/atkinson-hyperlegible-next/files', f))), `${f}: rode "npm run vendor-font"`);
  }
});

test('arquivos estáticos (a página da GUI) também trazem a CSP do host', async () => {
  const dist = tmp();
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>x</title>');
  const srv = await startServer({ config: config(), staticDir: dist });
  try {
    const r = await fetch(`${srv.url}/`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-security-policy'), HOST_CSP);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  } finally { await srv.close(); }
});

test('erro inesperado responde texto genérico: o detalhe (caminhos da máquina) fica só no log', async (t) => {
  const registry = createBaseRegistry(config());
  await registry.ready;
  registry.list = () => { throw new Error('ENOENT: /home/alguem/segredo.txt não existe'); };
  const logged = t.mock.method(console, 'error', () => {});
  const srv = await startServer({ config: config(), registry });
  try {
    const r = await fetch(`${srv.url}/api/bases`);
    assert.equal(r.status, 500);
    assert.match((await r.json()).error, /^erro interno do servidor; informe o código [0-9a-f]{12} a quem administra$/);
    assert.equal(logged.mock.callCount(), 1);
    assert.match(String(logged.mock.calls[0].arguments[1]?.message), /segredo\.txt/);
  } finally { await srv.close(); }
});

test('nenhuma resposta de erro leva caminho da máquina: base inválida, erro do sistema com código, erro inesperado', async (t) => {
  t.mock.method(console, 'error', () => {});
  const d = tmp();
  const bad = join(d, 'architecture');
  cpSync(ex('telemedicina'), bad, { recursive: true });
  writeFileSync(join(bad, 'model.json'), '{ isto não é json');
  const registry = createBaseRegistry({ port: 0, bases: [{ id: 'ruim', path: bad }, { id: 'telemedicina', path: ex('telemedicina') }] });
  await registry.ready;
  const srv = await startServer({ config: { port: 0, bases: [] }, registry });
  const clean = (text, what) => {
    assert.doesNotMatch(text, new RegExp(d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), what);
    assert.ok(!text.includes(tmpdir()), what);
  };
  try {
    const list = await (await fetch(`${srv.url}/api/bases`)).text();
    assert.match(list, /"id":"ruim"[^}]*"ok":false/);
    assert.match(list, /model\.json/, 'a mensagem ainda diz qual arquivo');
    clean(list, 'GET /api/bases');
    const cat = await fetch(`${srv.url}/api/bases/ruim/catalog`);
    assert.equal(cat.status, 400);
    clean(await cat.text(), 'catálogo da base inválida');
    // um erro do sistema tem `code`, mas não foi escrito para pessoas
    registry.list = () => { throw Object.assign(new Error(`EACCES: permission denied, open '${join(d, 'segredo.txt')}'`), { code: 'EACCES' }); };
    const sys = await fetch(`${srv.url}/api/bases`);
    assert.equal(sys.status, 500);
    assert.match((await sys.json()).error, /^erro interno do servidor; informe o código [0-9a-f]{12} a quem administra$/);
  } finally { await srv.close(); }
});

test('catálogo, busca e cartão trazem typeLabel e c4Label', () => withServer(async url => {
  const c = await (await fetch(`${url}/api/bases/telemedicina/catalog`)).json();
  const api = c.elements.find(e => e.id === 'tele.api');
  assert.equal(api.typeLabel, 'Application Component');
  assert.equal(api.c4Label, 'Container');
  assert.ok(c.elements.every(e => typeof e.typeLabel === 'string' && 'c4Label' in e));
  const hits = await (await fetch(`${url}/api/bases/telemedicina/find?q=agendamento`)).json();
  const h = hits.find(e => e.id === 'tele.api');
  assert.equal(h.typeLabel, 'Application Component');
  assert.equal(h.c4Label, 'Container');
  const el = await (await fetch(`${url}/api/bases/telemedicina/elements/tele.api`)).json();
  assert.equal(el.card.element.typeLabel, 'Application Component');
  assert.equal(el.card.element.c4Label, 'Container');
}));

test('/api/info traz brand e /api/brand/logo serve o arquivo com CSP', async () => {
  const d = tmp();
  writeFileSync(join(d, 'l.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(d, 'd.png'), 'PNG');
  const cfg = { ...config(), brand: { name: 'Acme', logo: join(d, 'l.svg'), logoDark: join(d, 'd.png') } };
  const srv = await startServer({ config: cfg });
  try {
    const info = await (await fetch(`${srv.url}/api/info`)).json();
    assert.deepEqual(info.brand, { name: 'Acme', logo: '/api/brand/logo', logoDark: '/api/brand/logo-dark' });
    const r = await fetch(`${srv.url}/api/brand/logo`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml');
    assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await r.text(), /<svg/);
    const dk = await fetch(`${srv.url}/api/brand/logo-dark`);
    assert.equal(dk.headers.get('content-type'), 'image/png');
  } finally { await srv.close(); }
});

test('logo que sumiu ou cresceu depois da configuração: o servidor não sobe e diz por quê', async () => {
  const d = tmp();
  await assert.rejects(startServer({ config: { ...config(), brand: { logo: join(d, 'sumiu.svg') } } }),
    e => e.code === 'E_GUI_CONFIG' && /brand\.logo: não foi possível ler .*sumiu\.svg/.test(e.message));
  writeFileSync(join(d, 'l.svg'), '<svg/>');
  writeFileSync(join(d, 'grande.png'), Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(startServer({ config: { ...config(), brand: { logo: join(d, 'l.svg'), logoDark: join(d, 'grande.png') } } }),
    e => e.code === 'E_GUI_CONFIG' && /brand\.logoDark passa de 1 MB/.test(e.message));
});

test('/api/brand/logo-dark sem logoDark responde 404; sem brand também', async () => {
  const d = tmp();
  writeFileSync(join(d, 'l.svg'), '<svg/>');
  const srv = await startServer({ config: { ...config(), brand: { logo: join(d, 'l.svg') } } });
  try {
    assert.equal((await fetch(`${srv.url}/api/brand/logo-dark`)).status, 404);
    assert.equal((await fetch(`${srv.url}/api/brand/logo`)).status, 200);
    assert.equal((await (await fetch(`${srv.url}/api/info`)).json()).brand.name, undefined);
  } finally { await srv.close(); }
  await withServer(async url => {
    assert.equal((await fetch(`${url}/api/brand/logo`)).status, 404);
    assert.equal((await (await fetch(`${url}/api/info`)).json()).brand, undefined);
  });
});

test('logo é lido uma vez: trocar o arquivo depois não muda a resposta', async () => {
  const d = tmp();
  writeFileSync(join(d, 'l.svg'), '<svg id="um"/>');
  const srv = await startServer({ config: { ...config(), brand: { logo: join(d, 'l.svg') } } });
  try {
    writeFileSync(join(d, 'l.svg'), '<svg id="dois"/>');
    assert.match(await (await fetch(`${srv.url}/api/brand/logo`)).text(), /id="um"/);
  } finally { await srv.close(); }
});

// --- Views through the pool. ---
const chained = async opts => ({ port: 0, bases: [{ id: 'c', path: await chainBase(opts) }] });
const viewOf = async (url, body, base = 'c') => { const r = await post(`${url}/api/bases/${base}/view`, body); return { status: r.status, body: await r.json() }; };

test('view: a que não cabe volta como mapa, ou como lista sem unidades; force desenha tudo', async () => {
  const cfg = await chained();
  cfg.bases.push({ id: 'sem', path: await chainBase({ units: false }) });
  await withServer(async url => {
    const { status, body: map } = await viewOf(url, { spec: PANORAMA });
    assert.equal(status, 200);
    assert.equal(map.summary.note, 'Mapa resumido: a visão completa tem 151 caixas e 447 ligações');
    assert.deepEqual([map.summary.kind, map.pending, map.title, map.nest, map.cached], ['map', undefined, 'Panorama', null, false]);
    assert.deepEqual(map.spec, PANORAMA);
    assert.match(map.html, /data-node="u0"/);
    assert.equal((await viewOf(url, { spec: PANORAMA, mode: 'full' })).body.cached, true);

    const { body: list } = await viewOf(url, { spec: PANORAMA }, 'sem');
    assert.deepEqual([list.summary.kind, list.html, list.data, list.title, list.summary.systems.length], ['list', null, null, 'Panorama', 151]);

    const { body: all } = await viewOf(url, { spec: PANORAMA, mode: 'force' });
    assert.deepEqual([all.nodes.length, all.summary, all.title], [151, undefined, 'Panorama']);
    assert.equal((await viewOf(url, { spec: PANORAMA })).body.nodes.length, 151, 'auto passa a devolver a completa');
  }, { config: cfg });
});

test('view: modo desconhecido → 400', () => withServer(async url => {
  const r = await viewOf(url, { spec: LAND, mode: 'tudo' }, 'loja-online');
  assert.equal(r.status, 400);
  assert.match(r.body.error, /auto, full, force/);
}));

test('view: a demora responde o mapa com pending, e full devolve o mapa com o motivo da falha', async () => {
  let fail;
  const pool = poolWith(real => ({ view: r => { const job = real.view(r); return { ...job, full: new Promise((_, no) => { fail = no; }) }; } }));
  await withServer(async url => {
    const { body: early } = await viewOf(url, { spec: PANORAMA });
    assert.deepEqual([early.pending, early.summary.kind], [true, 'map']);
    fail(viewError('E_VIEW_TIMEOUT'));
    const { status, body: late } = await viewOf(url, { spec: PANORAMA, mode: 'full' });
    assert.equal(status, 200);
    assert.deepEqual([late.pending, late.summary.reason, late.html === early.html], [undefined, 'tempo', true]);
  }, { config: await chained({ n: 70 }), pool, viewWaitMs: 0 });
});

/** Um pool cujos workers avisam que começaram e nunca terminam. */
function endlessPool() {
  const wire = new BroadcastChannel('endless-test');
  const started = new Promise(done => { wire.onmessage = () => { wire.close(); done(); }; });
  const code = `import { parentPort } from 'node:worker_threads';
    const wire = new BroadcastChannel('endless-test');
    parentPort.on('message', () => { wire.postMessage(1); setImmediate(() => { for (;;); }); });`;
  return { started, pool: createViewPool({ workerUrl: new URL(`data:text/javascript,${encodeURIComponent(code)}`) }) };
}

test('durante um force que não termina, GET /find responde em menos de 500 ms, e close termina logo', async () => {
  const { pool, started } = endlessPool();
  const srv = await startServer({ config: config(), pool });
  let closed = false;
  try {
    const forced = post(`${srv.url}/api/bases/loja-online/view`, { spec: LAND, mode: 'force' }).then(r => r.text()).catch(e => e);
    await started;
    const t0 = performance.now();
    const hits = await (await fetch(`${srv.url}/api/bases/loja-online/find?q=pedidos`)).json();
    const ms = performance.now() - t0;
    assert.ok(hits.length);
    assert.ok(ms < 500, `${ms} ms`);
    const t1 = performance.now();
    await srv.close();
    closed = true;
    assert.ok(performance.now() - t1 < 5000);
    assert.ok(await forced instanceof Error, 'o pedido em andamento cai com o servidor');
  } finally { if (!closed) await srv.close(); }
});

test('view: fechar a conexão libera o pedido, uma vez', async () => {
  let asked, released;
  const askedOnce = new Promise(done => { asked = done; }), releasedOnce = new Promise(done => { released = done; });
  let times = 0;
  const never = new Promise(() => {});
  const pool = poolWith(() => ({ view: () => { asked(); return { map: never, full: never, release: () => { times++; released(); } }; } }));
  await withServer(async url => {
    const ctl = new AbortController();
    const r = fetch(`${url}/api/bases/loja-online/view`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec: LAND, mode: 'full' }), signal: ctl.signal });
    await askedOnce;
    assert.equal(times, 0, 'ler o corpo do pedido não o libera');
    ctl.abort();
    await assert.rejects(r, { name: 'AbortError' });
    await releasedOnce;
    assert.equal(times, 1);
  }, { pool });
});

test('view: a resposta de erro do pool não traz caminho da máquina; o original vai para o log', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const cause = new Error('quebrou em /srv/segredo/worker.mjs');
  const e = Object.assign(new Error('falhou em /srv/segredo/worker.mjs', { cause }), { code: 'E_VIEW_CRASH' });
  const failed = Promise.reject(e);
  failed.catch(() => {});
  const pool = poolWith(() => ({ view: () => ({ map: failed, full: failed, release() {} }) }));
  await withServer(async url => {
    const { status, body } = await viewOf(url, { spec: LAND }, 'loja-online');
    assert.equal(status, 500);
    assert.deepEqual(body, { error: 'falhou em worker.mjs', code: 'E_VIEW_CRASH' });
    assert.ok(logged.mock.calls.some(c => c.arguments.includes(cause)));
  }, { pool });
});

// --- force keeps the connection alive. ---
const FORCED = { html: '<p>tudo</p>', data: {}, alerts: [], alertInfo: [], nodes: ['a'], layoutStyle: null, ms: { resolve: 1, layout: 1, render: 1 } };

/** Um force cujo fim o teste decide, com o setInterval parado: `next()` espera o próximo pedaço do corpo. */
async function withForce(t, fn) {
  let finish, fail, released;
  const releasedOnce = new Promise(done => { released = done; });
  const full = new Promise((ok, no) => { finish = ok; fail = no; });
  full.catch(() => {});
  const pool = poolWith(() => ({ view: () => ({ map: Promise.resolve(null), full, release: () => released() }), draw: async () => { throw viewError('E_VIEW_TIMEOUT'); } }));
  await withServer(async url => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const cleared = t.mock.method(globalThis, 'clearInterval');
    const ctl = new AbortController();
    const res = await fetch(`${url}/api/bases/loja-online/view`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec: LAND, mode: 'force' }), signal: ctl.signal });
    const reader = res.body.getReader(), decoder = new TextDecoder();
    const next = async () => { const { value, done } = await reader.read(); return done ? null : decoder.decode(value); };
    const rest = async () => { let all = ''; for (let s = await next(); s !== null; s = await next()) all += s; return all; };
    await fn({ res, next, rest, finish, fail, ctl, releasedOnce, cleared, tick: ms => t.mock.timers.tick(ms) });
  }, { pool });
}

test('force: cabeçalhos na hora, um espaço a cada 15 s e o resultado no fim', t => withForce(t, async ({ res, next, rest, finish, tick, cleared }) => {
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  assert.ok(res.headers.get('content-security-policy'));
  tick(14_999);
  tick(1);
  assert.equal(await next(), ' ', 'só um até aqui');
  tick(15_000);
  assert.equal(await next(), ' ');
  finish(FORCED);
  const v = JSON.parse(await rest());
  assert.deepEqual([v.html, v.title, v.cached], [FORCED.html, 'Paisagem', false]);
  assert.equal(cleared.mock.callCount(), 1);
}));

test('force: erro tardio vem no corpo, na forma de sempre, com status 200 e sem caminho da máquina', t => {
  const logged = t.mock.method(console, 'error', () => {});
  return withForce(t, async ({ res, next, rest, fail, tick, cleared }) => {
    tick(15_000);
    assert.equal(await next(), ' ');
    const cause = new Error('quebrou');
    fail(Object.assign(new Error('falhou em /srv/segredo/worker.mjs', { cause }), { code: 'E_VIEW_CRASH' }));
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(await rest()), { error: 'falhou em worker.mjs', code: 'E_VIEW_CRASH' });
    assert.equal(cleared.mock.callCount(), 1);
    assert.ok(logged.mock.calls.some(c => c.arguments.includes(cause)));
  });
});

test('force: fechar a conexão libera o pedido e para o temporizador', t => withForce(t, async ({ ctl, releasedOnce, cleared }) => {
  assert.equal(cleared.mock.callCount(), 0);
  ctl.abort();
  await releasedOnce;
  await new Promise(done => { setImmediate(done); });
  assert.equal(cleared.mock.callCount(), 1);
}));

test('force: pedido recusado continua 400, antes de qualquer cabeçalho', () => withServer(async url => {
  for (const [body, base] of [[{ mode: 'force' }], [{ spec: LAND, mode: 'force' }, 'nao-existe'], [{ spec: { notation: 'c4', level: 'container', scope: 'sumiu' }, mode: 'force' }], [{ spec: { ...LAND, where: { owner: 'ninguém' } }, mode: 'force' }]]) {
    const r = await viewOf(url, body, base ?? 'loja-online');
    assert.equal(r.status, base ? 404 : 400, JSON.stringify(body));
    assert.ok(r.body.error);
  }
}));

test('corpo que não é um objeto é um 400, não um erro interno', () => withServer(async url => {
  const base = `${url}/api/bases/loja-online`;
  for (const path of ['ask', 'view', 'flip', 'elements/loja/actions']) {
    for (const body of ['null', '[]', '5']) {
      const r = await post(`${base}/${path}`, body);
      assert.equal(r.status, 400, `${path} ${body}`);
      assert.deepEqual(await r.json(), { error: 'o corpo deve ser um objeto JSON' }, `${path} ${body}`);
    }
  }
}, { provider: { name: 'x', model: 'y', tools: true } }));

// --- The first load, in the background. ---
/** Two bases in folders of their own: the reads of `lenta` take `delayMs`. */
async function whileLoading(fn, { delayMs = 1000, broken = false, ...opts } = {}) {
  const [slow, good] = ['loja-online', 'telemedicina'].map(name => {
    const dir = join(tmp(), 'architecture');
    cpSync(ex(name), dir, { recursive: true });
    return dir;
  });
  control(dirname(slow), { delayMs });
  if (broken) writeFileSync(join(slow, 'model.json'), '{ isto não é json');
  const t0 = performance.now();
  const srv = await startServer({ config: { port: 0, bases: [{ id: 'lenta', path: slow }, { id: 'boa', path: good }], ...opts.config }, provider: opts.provider, baseWorker: TEST_WORKER });
  const list = async () => (await fetch(`${srv.url}/api/bases`)).json();
  try { await fn({ srv, list, took: () => performance.now() - t0, catalog: id => fetch(`${srv.url}/api/bases/${id}/catalog`) }); } finally { await srv.close(); }
}

test('o servidor responde antes de as bases carregarem', () => whileLoading(async ({ srv, list, took, catalog }) => {
  const first = await list();
  assert.ok(took() < 200, `respondeu em ${Math.round(took())} ms`);
  assert.deepEqual(first[0], { id: 'lenta', name: 'lenta', ok: false, loading: true, can: ['ver', 'perguntar', 'planejar', 'aplicar'] });
  const slow = catalog('lenta');
  assert.equal((await catalog('boa')).status, 200);
  assert.deepEqual((await list()).map(b => [b.ok, b.loading]), [[false, true], [true, undefined]], 'a boa responde com a outra ainda carregando');
  const t0 = performance.now();
  assert.equal((await catalog('boa')).status, 200);
  assert.ok(performance.now() - t0 < 200);
  const r = await slow;
  assert.equal(r.status, 200);
  assert.ok((await r.json()).elements.length > 0);
  await srv.ready;
  assert.deepEqual((await list()).map(b => [b.ok, b.loading]), [[true, undefined], [true, undefined]]);
}));

test('pedido durante a carga de uma base que não abre recebe o erro da base', () => whileLoading(async ({ srv, list, catalog }) => {
  assert.equal((await list())[0].loading, true);
  const r = await catalog('lenta');
  assert.equal(r.status, 400);
  const e = await r.json();
  assert.equal(e.code, 'E_GUI_BASE');
  assert.match(e.error, /^base "lenta" com erro: .*model\.json/);
  await srv.ready; // uma base com erro não segura quem espera por todas
  const [bad] = await list();
  assert.equal(bad.loading, undefined);
  assert.match(bad.error, /model\.json/);
}, { delayMs: 300, broken: true }));

test('base desconhecida é recusada sem esperar a carga', () => whileLoading(async ({ catalog, took }) => {
  assert.equal((await catalog('nenhuma')).status, 404);
  assert.ok(took() < 1000);
}, { delayMs: 1500 }));

test('fechar durante a primeira carga termina os pedidos e quem espera por ready', () => whileLoading(async ({ srv, list, catalog }) => {
  await list();
  const asked = catalog('lenta').then(() => 'respondeu', () => 'conexão fechada');
  await new Promise(r => setTimeout(r, 300));
  const t0 = performance.now();
  await Promise.all([srv.close(), asked, srv.ready]);
  assert.ok(performance.now() - t0 < 1000, `levou ${Math.round(performance.now() - t0)} ms`);
}, { delayMs: 5000 }));

test('quem desiste durante a carga não gasta o LLM', async () => {
  let sent = 0;
  // as the real ones: nothing goes out with the signal already aborted
  const send = async (_input, { signal }) => { if (!signal.aborted) sent++; throw new Error('sem resposta'); };
  const provider = { name: 'x', model: 'y', tools: true, open: () => ({ send }) };
  await whileLoading(async ({ srv, took }) => {
    const ctl = new AbortController();
    const asked = [['ask', { question: 'o que há?' }], ['plan', { message: 'crie um sistema', history: [] }]].map(([path, body]) => assert.rejects(
      fetch(`${srv.url}/api/bases/lenta/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal }), { name: 'AbortError' }));
    await new Promise(r => setTimeout(r, 200));
    ctl.abort();
    await Promise.all(asked);
    assert.ok(took() < 1000, 'desistiu com a base ainda carregando');
    await srv.ready;
    await new Promise(r => setTimeout(r, 300));
    assert.equal(sent, 0);
  }, { delayMs: 1200, provider, config: { plan: { maxRounds: 8, timeoutMs: 20000, maxTokens: 100000 } } });
});

test('context: espera a primeira carga, e depois é o mesmo que get; fechar a termina', async () => {
  const dir = join(tmp(), 'architecture');
  cpSync(ex('telemedicina'), dir, { recursive: true });
  control(dirname(dir), { delayMs: 300 });
  const open = () => createBaseRegistry({ bases: [{ id: 't', path: dir }] }, { checkMs: 100000, worker: TEST_WORKER });
  const reg = open();
  assert.throws(() => reg.get('t'), /carregando/);
  assert.equal(await reg.context('t'), reg.get('t'));
  await reg.close();
  const other = open();
  const waiting = assert.rejects(other.context('t'), /o servidor foi encerrado/);
  await other.close();
  await waiting;
});
