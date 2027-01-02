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

  test('produção: o serviço "banco-migrar" roda uma vez, antes do archlens, e só existe no perfil "postgres"', opts, async () => {
    const dir = `${bundle()}/producao`;
    const services = async vars => JSON.parse(await project(dir, vars).must('config', '--format', 'json')).services;
    writeFileSync(`${dir}/.env`, envFile({ ...VARS, ARCHLENS_DB_URL: 'postgres://app@banco/x' }));
    const without = await services();
    assert.equal(without['banco-migrar'], undefined);
    writeFileSync(`${dir}/.env.migrar`, 'ARCHLENS_DB_ADMIN_URL=postgres://dono@banco/x\n');
    const { archlens, 'banco-migrar': job } = await services({ COMPOSE_PROFILES: 'postgres' });
    assert.deepEqual([job.command, job.restart, job.ports], [['db', 'migrate', '--config', '/config/archlens-gui.json'], undefined, undefined]);
    assert.equal(archlens.depends_on['banco-migrar'].condition, 'service_completed_successfully');
    assert.ok(job.environment.ARCHLENS_DB_URL && job.environment.ARCHLENS_DB_ADMIN_URL);
    assert.equal(archlens.environment.ARCHLENS_DB_ADMIN_URL, undefined, 'o servidor não recebe o endereço de administração');
    for (const k of ['read_only', 'cap_drop', 'security_opt', 'tmpfs']) assert.deepEqual(job[k], archlens[k], k);
  });

  // Only the service, so that Caddy does not ask for a certificate.
  test('com o segredo do exemplo, desiste no prazo e o log diz a variável', opts, async () => {
    const dir = `${bundle()}/producao`;
    writeFileSync(`${dir}/.env`, envFile({ ...VARS, ARCHLENS_SESSION_KEY: 'chave-de-exemplo-com-mais-de-32-bytes' }));
    const p = project(dir);
    try {
      assert.notEqual((await p.run('up', '-d', '--wait', '--wait-timeout', '15', '--no-deps', 'archlens')).code, 0);
      assert.match(await p.logs('archlens'), /ARCHLENS_SESSION_KEY está com o segredo do exemplo/);
    } finally { await p.end(); }
  });

  test('trocar a porta do exemplo no ar refaz também o archlens, que a guarda na configuração', opts, async () => {
    const dir = `${bundle()}/exemplo`;
    const hash = port => project(dir, { ARCHLENS_HTTPS_PORT: port }).must('config', '--hash', 'archlens');
    assert.notEqual(await hash('443'), await hash('8443'));
  });
});
