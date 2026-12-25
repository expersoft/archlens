// scripts/forward-merge.mjs: brings develop-v2 (0.x) into next (v1), and the check that CI uses as a lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeChangelog, withVersion } from '../scripts/forward-merge.mjs';

const sec = (v, t) => `## [${v}] — 2026-12-25\n\n- ${t}\n\n`;
const link = v => `[${v}]: https://x/${v}\n`;
const log = (open, ...vs) => `# Changelog\n\n## [Não lançado]\n\n${open}${vs.map(v => sec(v, `nota ${v}`)).join('')}[Não lançado]: https://x/HEAD\n${vs.map(link).join('')}`;

test('withVersion troca só a versão do pacote, no package.json e no lockfile', () => {
  const lock = `${JSON.stringify({ name: 'archlens', version: '0.7.1', packages: { '': { version: '0.7.1' }, 'node_modules/ws': { version: '8.23.2' } } }, null, 2)}\n`;
  const out = JSON.parse(withVersion(lock, '1.0.0-alpha.0'));
  assert.equal(out.version, '1.0.0-alpha.0');
  assert.equal(out.packages[''].version, '1.0.0-alpha.0');
  assert.equal(out.packages['node_modules/ws'].version, '8.23.2');
  assert.equal(withVersion(lock, '0.7.1'), lock);
});

test('withVersion mantém os package*.json reais iguais quando a versão é a mesma', () => {
  for (const name of ['package.json', 'package-lock.json']) {
    const text = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    assert.equal(withVersion(text, JSON.parse(text).version), text, name);
  }
});

test('mergeChangelog traz só as seções fechadas que faltam, no lugar certo, com os links', () => {
  const out = mergeChangelog(log('- v1.\n\n', '1.0.0-alpha.0', '0.7.0'), log('- pendente.\n\n', '0.7.2', '0.7.1', '0.7.0'));
  assert.equal(out, log('- v1.\n\n', '1.0.0-alpha.0', '0.7.2', '0.7.1', '0.7.0'));
  assert.doesNotMatch(out, /pendente/);
});

test('mergeChangelog não muda nada quando não falta seção', () => {
  const ours = log('', '1.0.0-alpha.0', '0.7.0');
  assert.equal(mergeChangelog(ours, log('- pendente.\n\n', '0.7.0')), ours);
  const real = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.equal(mergeChangelog(real, real), real);
});
