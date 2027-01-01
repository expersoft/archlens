// The base for production, before anything runs: what is missing, and how it is protected. Needs Docker Compose and ARCHLENS_IMAGE.
//   ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/compose-config.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, writeFileSync } from 'node:fs';
import { bundle, project } from './compose.mjs';

const opts = { skip: !process.env.ARCHLENS_IMAGE && 'sem ARCHLENS_IMAGE', timeout: 60_000 };
const VARS = { ARCHLENS_DOMAIN: 'archlens.empresa.com.br', ARCHLENS_CLIENT_SECRET: 'um', ARCHLENS_SESSION_KEY: 'dois' };
const envFile = vars => Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join('');

describe('Docker Compose de produção, antes de subir', { concurrency: 4 }, () => {
  for (const name of Object.keys(VARS)) {
    test(`sem ${name}, diz qual falta`, opts, async () => {
      const dir = `${bundle()}/producao`;
      writeFileSync(`${dir}/.env`, envFile({ ...VARS, [name]: '' }));
      const r = await project(dir).run('config', '-q');
      assert.notEqual(r.code, 0);
      assert.match(r.all, new RegExp(`${name}.*\\.env`));
    });
  }

  test('com o .env de exemplo sem preencher, não sobe; preenchido, tem as proteções do exemplo e nenhuma porta', opts, async () => {
    const dir = bundle();
    cpSync(`${dir}/producao/.env.exemplo`, `${dir}/producao/.env`);
    assert.match((await project(`${dir}/producao`).run('config', '-q')).all, /ARCHLENS_\w+.*\.env/);
    writeFileSync(`${dir}/producao/.env`, envFile(VARS));
    const service = async folder => JSON.parse(await project(`${dir}/${folder}`).must('config', '--format', 'json')).services.archlens;
    const ours = await service('producao'), sample = await service('exemplo');
    for (const k of ['read_only', 'cap_drop', 'security_opt', 'tmpfs', 'stop_grace_period']) {
      assert.ok(ours[k], k);
      assert.deepEqual(ours[k], sample[k], k);
    }
    assert.equal(ours.ports, undefined);
  });
});
