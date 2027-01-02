// "Out of reach" told from "an answer that does not serve", and asking a remote whether it changed without reading it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { isUnreachable, probeStore } from '../scripts/lib/store/contact.ts';
import { storeError } from '../scripts/lib/store/errors.ts';
import { readJson } from '../scripts/lib/store/folder.ts';
import { openStore, resolveBase } from '../scripts/lib/store/index.ts';
import { initBase } from '../scripts/lib/store/config.ts';
import { diffRaw } from '../scripts/lib/store/ops.ts';

Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C', LANG: 'C' });
const sh = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const named = name => ({ notes: {}, raw: { archlens: '2.0', name: 'Empresa', model: { elements: [{ id: 'vendas', type: 'application-component', name, c4: { kind: 'softwareSystem' } }], relationships: [] } } });

/** A bare remote, its clone, and a base folder that points to it; `write(name)` pushes one commit. */
function world() {
  const root = mkdtempSync(join(tmpdir(), 'archlens-contact-'));
  const remote = join(root, 'remote.git'), clone = join(root, 'clone'), dir = join(root, 'base');
  sh(root, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(root, 'clone', '-q', remote, clone);
  sh(clone, 'config', 'user.name', 'ana');
  sh(clone, 'config', 'user.email', 'ana@example.com');
  initBase(dir, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: relative(dir, clone) } });
  // by another folder, so that `dir` is never read
  const other = join(root, 'outra');
  initBase(other, { name: 'Empresa', store: { kind: 'gbrain', mode: 'git', repo: relative(other, clone) } });
  const write = async name => { const s = openStore(resolveBase(other)); await s.apply(diffRaw(await s.read(), named(name)), { baseVersion: await s.version() }); };
  const store = change => {
    const file = join(dir, 'archlens.json'), m = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...m, store: { ...m.store, ...change } }));
  };
  return { root, remote, clone, dir, write, store };
}

test('erro de contato e resposta que não serve', () => {
  const coded = code => Object.assign(new Error('x'), { code });
  for (const code of ['EIO', 'ESTALE', 'ETIMEDOUT', 'EHOSTUNREACH']) assert.equal(isUnreachable(coded(code)), true, code);
  for (const code of ['ENOENT', 'ENOTDIR', 'EACCES', 'E_STORE_JSON']) assert.equal(isUnreachable(coded(code)), false, code);
  assert.equal(isUnreachable(storeError('E_STORE_JSON', 'x', { cause: coded('EIO') })), true);
  const loop = new Error('x'); loop.cause = loop;
  for (const e of [null, undefined, 'x', loop]) assert.equal(isUnreachable(e), false);
});

test('o arquivo que não pôde ser lido guarda a causa', () => {
  const at = mkdtempSync(join(tmpdir(), 'archlens-contact-'));
  assert.throws(() => readJson(at), e => e.code === 'E_STORE_JSON' && e.cause.code === 'EISDIR');
});

test('git: remoto fora é falta de contato; clone ou remoto que não existe, não', async () => {
  const w = world();
  await w.write('Vendas');
  const read = () => openStore(resolveBase(w.dir)).read();
  await read();
  renameSync(w.remote, `${w.remote}.fora`);
  await assert.rejects(read(), e => isUnreachable(e) && e.code === 'E_STORE_GIT');
  await assert.rejects(probeStore(w.dir), e => isUnreachable(e) && e.code === 'E_STORE_UNREACHABLE');
  renameSync(`${w.remote}.fora`, w.remote);
  w.store({ remote: 'errado' });
  await assert.rejects(read(), e => !isUnreachable(e));
  await probeStore(w.dir); // who reads says it
  w.store({ remote: 'origin' });
  renameSync(w.clone, `${w.clone}.fora`);
  await assert.rejects(read(), e => !isUnreachable(e));
  await probeStore(w.dir);
});

test('git: a primeira leitura sem o remoto também é falta de contato', async () => {
  const w = world();
  await w.write('Vendas');
  renameSync(w.remote, `${w.remote}.fora`);
  await assert.rejects(openStore(resolveBase(w.dir)).read(), isUnreachable);
});

test('probeStore muda com o remoto e com o ramo do manifesto, e não lê a base', async () => {
  const w = world();
  const empty = await probeStore(w.dir);
  await w.write('Vendas');
  const a = await probeStore(w.dir);
  assert.notEqual(a, empty);
  assert.equal(await probeStore(w.dir), a);
  await w.write('Compra');
  const b = await probeStore(w.dir);
  assert.notEqual(b, a);
  w.store({ branch: 'outra' });
  assert.notEqual(await probeStore(w.dir), b);
  assert.equal(existsSync(join(w.dir, '.archlens/tip')), false);
});

test('probeStore: quem só sabe lendo não responde', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-contact-')), 'arch');
  initBase(dir, { name: 'X', store: { kind: 'json' } });
  assert.equal(await probeStore(dir), undefined);
  assert.equal(await probeStore(join(dir, 'nada')), undefined);
});
