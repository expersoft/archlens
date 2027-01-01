import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestIssuer } from './test-issuer.ts';

const CLI = fileURLToPath(new URL('../../../scripts/cli.ts', import.meta.url));
const SECRETS = { T_SECRET: 'segredo-que-nao-pode-sair', T_KEY: 'chave-que-nao-pode-sair-de-jeito-nenhum' };

/** `check(change, env)`: the command over a configuration that is right but for `change`. */
async function withCheck(t, fn) {
  const idp = await startTestIssuer();
  const dir = mkdtempSync(join(tmpdir(), 'archlens-check-'));
  t.after(async () => { await idp.close(); rmSync(dir, { recursive: true }); });
  const file = join(dir, 'archlens-gui.json');
  const run = (args, env = SECRETS) => new Promise(ok => {
    execFile(process.execPath, [CLI, 'login-check', ...args], { env: { PATH: process.env.PATH, ...env } }, (e, stdout, stderr) => {
      const out = stdout + stderr;
      for (const v of Object.values(SECRETS)) assert.ok(!out.includes(v), `um segredo saiu: ${out}`);
      ok({ code: e ? e.code : 0, out });
    });
  });
  const check = (change = {}, env = SECRETS) => {
    const { auth, ...rest } = change;
    const off = auth === false ? { auth } : {};
    writeFileSync(file, JSON.stringify({
      bases: [{ id: 'loja', path: 'loja' }, { id: 'rh', path: 'rh' }], access: { '*': { arquitetura: 'editor' } },
      auth: { issuer: idp.url, clientId: 'archlens', clientSecretEnv: 'T_SECRET', sessionKeyEnv: 'T_KEY', publicUrl: 'https://archlens.exemplo.com', ...auth }, ...rest, ...off,
    }));
    return run(['--config', file], env);
  };
  await fn({ idp, check, run, file });
}

test('tudo certo: código 0 e os endereços a registrar no provedor', t => withCheck(t, async ({ idp, check }) => {
  const { code, out } = await check();
  assert.equal(code, 0, out);
  assert.match(out, /https:\/\/archlens\.exemplo\.com\/auth\/callback/);
  assert.ok(out.includes(idp.url));
  assert.doesNotMatch(out, /✗/);
  assert.ok(!idp.seen.includes('/authorize') && !idp.seen.includes('/token'), 'não entra');
}));

test('cada problema, código 1 e a sua linha', t => withCheck(t, async ({ idp, check, run, file }) => {
  const fails = async (said, ...args) => { const { code, out } = await check(...args); assert.equal(code, 1, out); assert.match(out, said); };
  await fails(/✗ .*publicUrl deve ser/, { auth: { publicUrl: 'http://archlens.exemplo.com' } });
  await fails(/✗ .*a variável T_KEY não está no ambiente/, {}, { T_SECRET: SECRETS.T_SECRET });
  for (const pasted of ['Q~valor-do-segredo', 'ValorDoSegredo1']) {
    for (const change of [{ auth: { clientSecretEnv: pasted } }, { auth: { sessionKeyEnv: pasted } }]) {
      const { code, out } = await check(change);
      assert.equal(code, 1);
      assert.match(out, /clientSecretEnv|sessionKeyEnv/);
      assert.ok(!out.includes(pasted), `o valor colado saiu: ${out}`);
    }
  }
  await fails(/llm: apiKeyEnv.*nome/, { llm: { provider: 'anthropic', apiKeyEnv: 'sk-ant-colado' } });
  await fails(/llm: headersEnv.*nome/, { llm: { provider: 'anthropic', headersEnv: { 'x-a': 'Bearer colado' } } });
  await fails(/plan: gitTokenEnv.*nome/, { plan: { gitTokenEnv: 'ghp-colado', gitTokenHosts: ['github.com'] } });
  await fails(/✗ .*"rh"/, { access: { loja: { lojistas: 'editor' } } });
  await fails(/✗ .*não tem login/, { auth: false, access: undefined });
  writeFileSync(file, '{ "bases": ');
  const broken = await run(['--config', file]);
  assert.equal(broken.code, 1);
  assert.match(broken.out, /✗ .*JSON/);
  assert.match((await run(['--config', `${file}-nao`])).out, /✗ .*não encontrad/);
  assert.match((await run([])).out, /uso: archlens login-check/);
  idp.publishes = { issuer: `${idp.url}/outro-locatario/` };
  const other = await check();
  assert.equal(other.code, 1);
  assert.ok(other.out.includes(`${idp.url}/outro-locatario/`) && other.out.includes(`"${idp.url}"`), other.out);
  idp.publishes = { issuer: `${idp.url}/a/` };
  assert.match((await check({ auth: { issuer: `${idp.url}/a` } })).out, /404/);
  idp.publishes = undefined;
  idp.mode = 'down';
  await fails(/✗ .*não respondeu/);
}));

test('emissor que só difere pela barra do fim: diz que é a barra', t => withCheck(t, async ({ idp, check }) => {
  idp.prefix = '/dominio';
  idp.publishes = { issuer: `${idp.url}/dominio/` };
  const { code, out } = await check({ auth: { issuer: `${idp.url}/dominio` } });
  assert.equal(code, 1);
  assert.match(out, /barra no fim/);
}));

test('o que o emissor não lista é aviso, e não falha', t => withCheck(t, async ({ idp, check }) => {
  idp.publishes = { scopes_supported: ['openid', 'profile'], claims_supported: ['sub'] };
  const { code, out } = await check();
  assert.equal(code, 0, out);
  assert.match(out, /aviso: .*escopo.*"email"/);
  assert.match(out, /aviso: .*"groups"/);
}));
