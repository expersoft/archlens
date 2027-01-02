// backup and restore: a copy is always whole and of a version that existed, and nothing is lost when it goes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs, { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BACKUP_FILE, backupBase, backupsIn, restoreBase } from '../scripts/lib/backup.ts';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { convertFolder } from '../scripts/lib/store/convert.ts';
import { initBase } from '../scripts/lib/store/config.ts';
import { startServer } from '../apps/gui/server/app.ts';
import { createBaseRegistry } from '../apps/gui/server/bases.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(ROOT, 'scripts/archlens.mjs');
const temp = () => mkdtempSync(join(tmpdir(), 'archlens-backup-'));
const storeOf = dir => openStore(resolveBase(dir));
const versionOf = dir => storeOf(dir).version();
const filesOf = dir => Object.fromEntries(readdirSync(dir, { recursive: true }).map(String).filter(f => statSync(join(dir, f)).isFile()).sort().map(f => [f, readFileSync(join(dir, f), 'base64')]));
/** A base to spoil, and a folder for its copies. */
function setup(name = 'telemedicina') {
  const top = temp();
  const base = join(top, 'loja/architecture');
  cpSync(join(ROOT, 'examples', name, 'architecture'), base, { recursive: true });
  return { top, base, out: join(top, 'copias') };
}
/** Writes the base with another description. */
async function describeIt(base, description) {
  const store = storeOf(base);
  const { raw, version } = await store.read();
  await store.apply([{ op: 'upsertElement', element: { ...raw.model.elements[0], description } }], { baseVersion: version });
  return versionOf(base);
}
const code = c => e => e.code === c && e.message.startsWith(`${c}: `);
/** `fn` with functions of fs/promises or fs changed. */
async function withFs(on, changed, fn) {
  const saved = Object.fromEntries(Object.keys(changed).map(k => [k, on[k]]));
  Object.assign(on, Object.fromEntries(Object.entries(changed).map(([k, make]) => [k, make(saved[k])])));
  syncBuiltinESMExports();
  try { return await fn(); } finally { Object.assign(on, saved); syncBuiltinESMExports(); }
}

for (const kind of ['json', 'markdown']) test(`a cópia é igual à base ${kind}, sem temporários velhos nem .archlens`, async () => {
  const { base, out } = setup();
  if (kind === 'markdown') await convertFolder(resolveBase(base), 'markdown');
  const expected = filesOf(base);
  mkdirSync(join(base, '.archlens'));
  writeFileSync(join(base, '.archlens/x.json'), '{}');
  const old = join(base, 'model.json.tmp-123');
  writeFileSync(old, 'resto');
  utimesSync(old, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  const r = await backupBase(base, out, { now: () => new Date('2027-01-01T12:00:00.123Z') });
  assert.equal(r.path, join(out, 'loja-20270101T120000Z'));
  assert.deepEqual(readdirSync(r.path).sort(), [BACKUP_FILE, 'architecture'].sort());
  assert.deepEqual(filesOf(join(r.path, 'architecture')), expected);
  assert.deepEqual(r.info, { archlens: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version, id: 'loja', version: await versionOf(base), at: '2027-01-01T12:00:00.123Z' });
  assert.deepEqual(JSON.parse(readFileSync(join(r.path, BACKUP_FILE), 'utf8')), r.info);
  assert.deepEqual(r.removed, []);
});

test('uma base recém-criada também tem cópia', async () => {
  const { top, out } = setup();
  initBase(join(top, 'nova'), { name: 'Nova', store: { kind: 'json' } });
  const { path, info } = await backupBase(join(top, 'nova'), out);
  assert.equal(info.id, 'nova');
  const to = join(top, 'outra');
  assert.equal((await restoreBase(path, to)).version, info.version);
});

test('duas no mesmo segundo têm nomes diferentes; o id com barras não vira caminho', async () => {
  const { base, out } = setup();
  const now = () => new Date('2027-01-01T12:00:00Z');
  const names = [];
  for (let i = 0; i < 3; i++) names.push((await backupBase(base, out, { id: '../a/b', now })).path);
  assert.deepEqual(names, ['', '-2', '-3'].map(s => join(out, `.._a_b-20270101T120000Z${s}`)));
  assert.deepEqual(backupsIn(out).map(b => b.info.id), ['../a/b', '../a/b', '../a/b']);
});

test('a pasta das cópias dentro da base é recusada', async () => {
  const { base } = setup();
  await assert.rejects(backupBase(base, join(base, 'copias/hoje')), code('E_BACKUP_INVALID'));
  assert.equal(existsSync(join(base, 'copias')), false);
});

test('copiar durante gravações seguidas dá uma cópia que abre e é de uma versão que existiu', async () => {
  const { base, out } = setup();
  const seen = new Set([await versionOf(base)]);
  let done = false;
  // the pauses grow: one of them is long enough for a copy, whatever else the machine is doing
  const writer = (async () => { for (let i = 0; !done; i++) { seen.add(await describeIt(base, `n${i}`)); await new Promise(ok => setTimeout(ok, i % 5 ? 2 : 150 + 40 * i)); } })();
  let copy;
  try { copy = await backupBase(base, out); } finally { done = true; await writer; }
  const { path, info } = copy;
  assert.ok(seen.size > 1);
  assert.ok(seen.has(info.version));
  assert.equal(await versionOf(join(path, 'architecture')), info.version);
});

test('uma base que muda sem parar: cinco tentativas, E_BACKUP_BUSY, e nada com nome de cópia', { timeout: 60000 }, async () => {
  const { base, out } = setup();
  let n = 0;
  const copyFile = real => async (...a) => { appendFileSync(join(base, 'notes.txt'), 'x'); n++; return real(...a); };
  await withFs(fs.promises, { copyFile }, () => assert.rejects(backupBase(base, out), code('E_BACKUP_BUSY')));
  assert.deepEqual(readdirSync(out), []);
  assert.ok(n >= 5);
});

test('um temporário de agora faz esperar a troca acabar', async () => {
  const { base, out } = setup();
  const tmp = join(base, `model.json.tmp-${process.pid}`);
  writeFileSync(tmp, 'pela metade');
  setTimeout(() => unlinkSync(tmp), 300);
  const t0 = Date.now();
  const { path } = await backupBase(base, out);
  assert.ok(Date.now() - t0 >= 290);
  assert.ok(!readdirSync(join(path, 'architecture')).some(f => f.includes('.tmp-')));
});

test('processo morto no meio: não conta como cópia, e a próxima remove a sobra', { timeout: 60000 }, async () => {
  const { base, out } = setup();
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const real = fs.promises.copyFile; let n = 0;
    fs.promises.copyFile = async (...a) => { if (n++ === 2) { console.log('no meio'); await new Promise(ok => setTimeout(ok, 60000)); } return real(...a); };
    syncBuiltinESMExports();
    const { backupBase } = await import(${JSON.stringify(join(ROOT, 'scripts/lib/backup.ts'))});
    await backupBase(${JSON.stringify(base)}, ${JSON.stringify(out)});`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(ok => child.stdout.once('data', ok));
  const gone = new Promise(ok => child.on('exit', ok));
  child.kill('SIGKILL');
  await gone;
  assert.equal(readdirSync(out).length, 1);
  assert.deepEqual(backupsIn(out), []);
  const { path } = await backupBase(base, out);
  assert.deepEqual(readdirSync(out).map(f => join(out, f)), [path]);
});

test('disco cheio: erro claro, sem sobra, e as cópias de antes ficam', async () => {
  const { base, out } = setup();
  const before = await backupBase(base, out, { keep: 1 });
  const copyFile = () => async () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  await withFs(fs.promises, { copyFile }, () => assert.rejects(backupBase(base, out, { keep: 1 }), e => code('E_BACKUP_WRITE')(e) && /ENOSPC/.test(e.message)));
  assert.deepEqual(readdirSync(out).map(f => join(out, f)), [before.path]);
});

test('keep apaga as mais antigas da mesma base, e só o que é cópia', async () => {
  const { base, out } = setup();
  const at = h => ({ now: () => new Date(`2027-01-01T${h}:00:00Z`) });
  const first = await backupBase(base, out, at('01'));
  const other = await backupBase(base, out, { id: 'outra', ...at('00') });
  const second = await backupBase(base, out, at('02'));
  mkdirSync(join(out, 'loja-20200101T000000Z'));
  const third = await backupBase(base, out, { keep: 2, ...at('03') });
  assert.deepEqual(third.removed, [first.path]);
  assert.deepEqual(backupsIn(out).map(b => b.path), [third.path, second.path, other.path]);
  assert.ok(existsSync(join(out, 'loja-20200101T000000Z')));
});

test('keep nunca apaga a cópia que acabou de fazer, nem com outra de data no futuro', async () => {
  const { base, out } = setup();
  const future = await backupBase(base, out, { now: () => new Date('2030-01-01T00:00:00Z') });
  const made = await backupBase(base, out, { keep: 1, now: () => new Date('2027-01-01T00:00:00Z') });
  assert.deepEqual(made.removed, [future.path]);
  assert.deepEqual(backupsIn(out).map(b => b.path), [made.path]);
});

test('um link dentro da base é recusado, com o nome dele', async () => {
  const { top, base, out } = setup();
  writeFileSync(join(top, 'segredo'), 'x');
  symlinkSync(join(top, 'segredo'), join(base, 'atalho.md'));
  await assert.rejects(backupBase(base, out), e => code('E_BACKUP_LINK')(e) && /atalho\.md/.test(e.message));
  assert.ok(!existsSync(out) || !readdirSync(out).length);
});

test('uma base gbrain é recusada: quem a copia é o repositório dela', async () => {
  const { top, out } = setup();
  const dir = join(top, 'g');
  mkdirSync(dir);
  writeFileSync(join(dir, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'g', store: { kind: 'gbrain', mode: 'mcp', server: 's' } }));
  await assert.rejects(backupBase(dir, out), code('E_BACKUP_REMOTE'));
});

test('restaura numa pasta que não existe e numa vazia', async () => {
  const { top, base, out } = setup();
  const { path, info } = await backupBase(base, out);
  mkdirSync(join(top, 'vazia'));
  for (const to of [join(top, 'a/b/architecture'), join(top, 'vazia')]) {
    assert.deepEqual(await restoreBase(path, to), { path: to, version: info.version, previous: null, changed: false });
    assert.deepEqual(filesOf(to), filesOf(base));
  }
});

test('pasta com conteúdo: recusada sem --replace; com ele, a de antes fica ao lado e abre', async () => {
  const { top, base, out } = setup();
  const { path, info } = await backupBase(base, out);
  const later = await describeIt(base, 'depois');
  await assert.rejects(restoreBase(path, base), code('E_RESTORE_NOT_EMPTY'));
  assert.equal(await versionOf(base), later);
  const r = await restoreBase(path, base, { replace: true, now: () => new Date('2027-01-02T00:00:00Z') });
  assert.equal(r.previous, `${base}.antes-20270102T000000Z`);
  assert.deepEqual([await versionOf(base), await versionOf(r.previous)], [info.version, later]);
  assert.deepEqual(readdirSync(join(top, 'loja')).sort(), ['architecture', 'architecture.antes-20270102T000000Z']);
});

test('cópia adulterada, ou que não é cópia: recusada antes de tocar no destino', async () => {
  const { base, out } = setup();
  const { path } = await backupBase(base, out);
  const before = filesOf(base);
  const model = join(path, 'architecture/model.json');
  writeFileSync(model, readFileSync(model, 'utf8').replace('"name": "', '"name": "X'));
  for (const copy of [path, join(path, 'architecture'), join(out, 'nada')]) await assert.rejects(restoreBase(copy, base, { replace: true }), code('E_BACKUP_INVALID'));
  rmSync(model);
  await assert.rejects(restoreBase(path, base, { replace: true }), code('E_BACKUP_INVALID'));
  assert.deepEqual(filesOf(base), before);
});

test('o destino é um ponto de montagem: diz para usar uma subpasta, e nada muda', async () => {
  const { top, base, out } = setup();
  const { path } = await backupBase(base, out);
  const before = filesOf(base);
  for (const errno of ['EBUSY', 'EXDEV']) {
    const renameSync = real => (from, to) => { if (from === base) throw Object.assign(new Error(errno), { code: errno }); return real(from, to); };
    await withFs(fs, { renameSync }, () => assert.rejects(restoreBase(path, base, { replace: true }), e => code('E_RESTORE_MOUNT')(e) && /subpasta/.test(e.message)));
  }
  assert.deepEqual(filesOf(base), before);
  assert.deepEqual(readdirSync(join(top, 'loja')), ['architecture']);
});

test('um ponto de montagem é visto antes de preparar qualquer coisa ao lado; sem escrita ao lado, o erro explica', async () => {
  const { base, out } = setup();
  const { path } = await backupBase(base, out);
  const before = filesOf(base);
  const mkdir = real => (dir, ...rest) => { if (String(dir).startsWith(`${base}.restaurando`)) throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS', syscall: 'mkdir' }); return real(dir, ...rest); };
  const lstatSync = real => (p, ...rest) => { const s = real(p, ...rest); if (p === base) s.dev += 1; return s; };
  await withFs(fs, { mkdirSync: mkdir }, () => withFs(fs.promises, { mkdir }, async () => {
    await withFs(fs, { lstatSync }, () => assert.rejects(restoreBase(path, base, { replace: true }), code('E_RESTORE_MOUNT')));
    await assert.rejects(restoreBase(path, base, { replace: true }), e => code('E_BACKUP_WRITE')(e) && /subpasta/.test(e.message) && !/restaurando/.test(e.message));
  }));
  assert.deepEqual(filesOf(base), before);
});

test('a segunda troca falha: a base de antes volta', async () => {
  const { top, base, out } = setup();
  const { path } = await backupBase(base, out);
  const later = await describeIt(base, 'depois');
  let failed = false;
  const renameSync = real => (from, to) => { if (to === base && !failed) { failed = true; throw Object.assign(new Error('EIO'), { code: 'EIO' }); } return real(from, to); };
  await withFs(fs, { renameSync }, () => assert.rejects(restoreBase(path, base, { replace: true }), /EIO/));
  assert.equal(await versionOf(base), later);
  assert.deepEqual(readdirSync(join(top, 'loja')), ['architecture']);
});

test('com o servidor no ar: ele mostra a base restaurada, e recusa o que foi preparado antes', { timeout: 60000 }, async () => {
  const { base, out } = setup();
  const { path, info } = await backupBase(base, out);
  await describeIt(base, 'depois');
  const plan = { maxRounds: 4, timeoutMs: 60000, maxTokens: 1e6, gitUser: 'x', cloneTimeoutMs: 1000, cloneMaxMb: 1, allowFileUrls: false };
  const config = { port: 0, bases: [{ id: 'loja', path: base }], plan };
  const registry = createBaseRegistry(config, { checkMs: 0 });
  const srv = await startServer({ config, registry });
  await srv.ready;
  try {
    const post = async (p, body) => { const r = await fetch(`${srv.url}/api/bases/loja/plan/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
    const first = (await storeOf(base).read()).raw.model.elements[0].id;
    const edited = await post('edit', { edit: { op: 'properties', id: first, properties: { dono: 'ana' } } });
    assert.ok(edited.opsHash, JSON.stringify(edited));
    await restoreBase(path, base, { replace: true });
    assert.equal((await registry.context('loja')).version, info.version);
    const applied = await post('apply', { draft: edited.draft, confirm: edited.opsHash });
    assert.equal(applied.status, 409, JSON.stringify(applied));
    assert.equal(await versionOf(base), info.version);
  } finally { await srv.close(registry.close()); }
});

const run = (args, env = {}) => { const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }); return { code: r.status, out: r.stdout, err: r.stderr }; };

test('CLI: backup e restore de uma base', { timeout: 60000 }, () => {
  const { top, base, out } = setup();
  const r = run(['backup', base, '--out', out, '--id', 'x', '--keep', '3', '--json']);
  assert.equal(r.code, 0, r.err);
  const copy = JSON.parse(r.out);
  assert.equal(copy.info.id, 'x');
  const to = join(top, 'volta');
  const back = run(['restore', copy.path, to]);
  assert.equal(back.code, 0, back.err);
  assert.match(back.out, /✓/);
  assert.match(run(['restore', copy.path, to]).err, /E_RESTORE_NOT_EMPTY/);
  const again = run(['restore', '--replace', copy.path, to]);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /volta\.antes-/);
  for (const args of [['backup', base], ['backup', '--out', out], ['backup', base, '--out', out, '--keep', '0'], ['backup', base, '--out', out, '--keep', 'x'], ['restore', copy.path], ['restore']]) {
    const bad = run(args);
    assert.equal(bad.code, 1, args.join(' '));
    assert.match(bad.err, /uso: archlens (backup|restore) |--keep/);
  }
});

test('CLI: backup --config copia todas; uma falha não para as outras, e gbrain é pulada com aviso', { timeout: 60000 }, () => {
  const { top, base, out } = setup();
  const g = join(top, 'g');
  mkdirSync(g);
  writeFileSync(join(g, 'archlens.json'), JSON.stringify({ archlens: '2.0', name: 'g', store: { kind: 'gbrain', mode: 'mcp', server: 's' } }));
  const file = join(top, 'archlens-gui.json');
  const auth = { issuer: 'https://login.exemplo.com', clientId: 'a', clientSecretEnv: 'SEM_ESTE', sessionKeyEnv: 'NEM_ESTE', publicUrl: 'http://localhost:1' };
  const write = bases => writeFileSync(file, JSON.stringify({ bases, auth, access: {} }));
  write([{ id: 'sumiu', path: 'nada' }, { id: 'g', path: 'g' }, { id: 'loja', path: base }]);
  const r = run(['backup', '--config', file, '--out', out]);
  assert.equal(r.code, 1);
  assert.match(r.err, /sumiu.*E_STORE_NOT_FOUND/);
  assert.match(r.err, /aviso:.*"g"/);
  assert.deepEqual(backupsIn(out).map(b => b.info.id), ['loja']);
  write([{ id: 'g', path: 'g' }, { id: 'loja', path: base }]);
  const ok = run(['backup', '--config', file, '--out', out, '--json']);
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(JSON.parse(ok.out).map(c => c.info.id), ['loja']);
});
