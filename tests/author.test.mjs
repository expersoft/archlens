// The name of who wrote a round, made fit for a base: one line, short, and never an email's worth of surprises.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorName } from '../scripts/lib/author.ts';

test('authorName: uma linha, sem controle nem marca de direção, até 120 caracteres', () => {
  assert.equal(authorName('  Ana\n\tSouza\u202e '), 'Ana Souza');
  assert.equal(authorName('Ana\u0000Souza\u2028Lima'), 'Ana Souza Lima');
  assert.equal(authorName('é'.repeat(300)), 'é'.repeat(120));
  assert.equal(authorName('😀'.repeat(300)), '😀'.repeat(120));
  assert.equal(authorName('Ana\u200e \u200fSouza\u061c'), 'Ana Souza');
  assert.equal(authorName('علی\u200cرضا'), 'علی\u200cرضا');
  for (const v of ['\u200b', '\u2060 \u200d', '', ' \n ', '\u202e', null, undefined, 7, {}]) assert.equal(authorName(v), null);
});
