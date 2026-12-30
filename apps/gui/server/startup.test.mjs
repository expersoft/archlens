// What is said when the server starts: the same by "archlens serve" and by running the server directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, startupLines } from './index.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const BASE = resolve(HERE, '../../../examples/loja-online/architecture');
const SRV = { publicUrl: 'http://localhost:1', provider: null, askOff: null, planChatOff: null };
const AUTH = { issuer: 'https://login.exemplo.com', clientId: 'a', clientSecretEnv: 'T_SECRET', sessionKeyEnv: 'T_KEY', publicUrl: 'http://localhost:4321' };
/** A config file with login in a new git repository, its secrets in the .env next to it. */
function folder(extra = {}, { env = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'archlens-startup-'));
  spawnSync('git', ['init', '-q', dir]);
  if (env) writeFileSync(join(dir, '.env'), `T_SECRET=segredo-x\nT_KEY=${'k'.repeat(32)}\nANTHROPIC_API_KEY=sk-x\n`);
  const file = join(dir, 'gui.json');
  writeFileSync(file, JSON.stringify({ bases: [{ id: 'loja', path: BASE }], auth: AUTH, access: { loja: { e: 'editor' } }, ...extra }));
  return { dir, file };
}
const envWarnings = config => startupLines({ config, srv: SRV }).filter(l => l.warn && /\.gitignore/.test(l.text));

test('.env fora do .gitignore: avisa também quando só o login o usa, e uma vez só', () => {
  const { dir, file } = folder();
  assert.deepEqual(envWarnings(loadConfig({ file })).map(l => l.text), [`aviso: ${join(dir, '.env')} não está no .gitignore; os segredos dele podem ir para o repositório`]);
  const both = loadConfig({ file: folder({ llm: { provider: 'anthropic' } }).file });
  assert.equal(startupLines({ config: both, srv: { ...SRV, provider: { name: 'anthropic', model: 'm' } } }).filter(l => /\.gitignore/.test(l.text)).length, 1);
  writeFileSync(join(dir, '.gitignore'), '.env\n');
  assert.deepEqual(envWarnings(loadConfig({ file })), []);
  assert.deepEqual(envWarnings(loadConfig({ base: BASE })), []);
});

test('limite por pessoa sem arquivo: avisa que a conta recomeça ao reiniciar', () => {
  const said = extra => startupLines({ config: loadConfig({ file: folder(extra).file }), srv: SRV }).map(l => l.text).filter(t => /limite por pessoa/.test(t));
  const llm = { provider: 'anthropic', dailyTokens: 1000 };
  assert.deepEqual(said({ llm }), ['aviso: o limite por pessoa recomeça do zero quando o servidor reinicia; para guardar a conta, defina usage.file']);
  assert.deepEqual(said({ llm, usage: { file: 'uso.jsonl' } }), []);
  assert.deepEqual(said({ llm: { provider: 'anthropic' } }), []);
});

/** The server run directly, up to its first line: what it wrote. */
const direct = args => new Promise(done => {
  const child = spawn(process.execPath, [join(HERE, 'index.ts'), ...args, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const seen = d => { out += d; if (/^archlens GUI:/m.test(out)) setTimeout(() => child.kill('SIGKILL'), 300); };
  child.stdout.on('data', seen);
  child.stderr.on('data', seen);
  child.on('close', code => done({ code, out }));
});

test('servidor rodado direto: aceita --no-auth e mostra os avisos da configuração', { timeout: 60000 }, async () => {
  const [open, closed, warned] = await Promise.all([
    direct(['--base', BASE, '--host', '0.0.0.0', '--no-auth']),
    direct(['--base', BASE, '--host', '0.0.0.0']),
    direct(['--config', folder({ access: { loja: {} } }).file]),
  ]);
  assert.match(open.out, /^archlens GUI: http/m);
  assert.equal(closed.code, 1);
  assert.match(closed.out, /sem login.*--no-auth/);
  assert.doesNotMatch(closed.out, /\n\s+at /);
  assert.match(warned.out, /^archlens GUI: http:\/\/localhost:4321$/m);
  assert.match(warned.out, /^aviso: ninguém tem acesso à base "loja"/m);
  assert.doesNotMatch(warned.out, /segredo-x|kkkk/);
});

test('sem modelo, o planejamento ligado edita pela tela, e a subida diz por quê', () => {
  const text = startupLines({ config: { bases: [], plan: {}, host: '0.0.0.0' }, srv: { ...SRV, planChatOff: 'nenhum modelo' } }).map(l => l.text).join('\n');
  assert.match(text, /edita pela tela, sem a conversa: nenhum modelo/);
  assert.match(text, /qualquer um que alcance a porta/);
});
