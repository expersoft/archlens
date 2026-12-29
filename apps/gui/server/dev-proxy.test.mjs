import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../vite.config.ts';

test('npm run dev: a tela alcança a API e o login do servidor', () => {
  assert.deepEqual(Object.keys(config.server.proxy).sort(), ['/api', '/auth']);
});
