// npm run same-output: what it says is different, and that its scenes of the CLI cover every command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../scripts/same-output/compare.mjs';
import { SCENES } from '../scripts/same-output/cli-scenes.mjs';
import { cliCommands, cliHelp } from '../scripts/gen-cli-doc.mjs';

const page = (js, hash) => `<meta content="script-src 'sha256-${hash}'"><p>x</p><script>${js}</script>`;

test('igual não acusa nada', () => assert.deepEqual(compare({ a: '1' }, { a: '1' }), []));

test('acusa o que difere e o que só um lado tem', () => {
  assert.deepEqual(compare({ a: '1', b: '1' }, { a: '2', c: '1' }), ['a', 'b', 'c']);
});

test('--ignore-client deixa de fora o script e o hash dele, e nada mais', () => {
  const a = page('um', 'AAA='), b = page('dois', 'BBB=');
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b }), ['html/x']);
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b }, { ignoreClient: true }), []);
  assert.deepEqual(compare({ 'html/x': a }, { 'html/x': b.replace('<p>x', '<p>y') }, { ignoreClient: true }), ['html/x']);
  assert.deepEqual(compare({ 'client/x': a }, { 'client/x': b }, { ignoreClient: true }), ['client/x'], 'o que o cliente desenha conta sempre');
  const file = (page, whole) => `→ 0\n--arquivos--\nr.html ${page.repeat(16)} script ${whole.repeat(16)}`;
  assert.deepEqual(compare({ 'cli/x': file('a', '1') }, { 'cli/x': file('a', '2') }), ['cli/x']);
  assert.deepEqual(compare({ 'cli/x': file('a', '1') }, { 'cli/x': file('a', '2') }, { ignoreClient: true }), []);
  assert.deepEqual(compare({ 'cli/x': file('a', '1') }, { 'cli/x': file('b', '2') }, { ignoreClient: true }), ['cli/x']);
});

test('as cenas da CLI cobrem todo comando da ajuda', () => {
  const used = new Set(SCENES.flatMap(s => s.steps.filter(Array.isArray).map(c => c[0])));
  assert.deepEqual(cliCommands(cliHelp()).filter(c => !used.has(c)), []);
});
