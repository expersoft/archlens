// The provider that tells what each call spent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimatedTokens, metered } from './ask/metered.ts';
import { scripted } from './ask/scripted.ts';

const USAGE = { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 };
const failing = extra => Object.assign(new Error('x'), { code: 'E_LLM_ABORT', ...extra });
function open(turns, tools = null) {
  const told = [];
  const inner = scripted(turns);
  const p = metered(inner, (usage, estimated) => told.push([usage, estimated]));
  return { p, told, conv: p.open({ system: ['ab', 'cd'], tools }) };
}

test('o uso informado passa como veio, e o provedor é o mesmo por fora', async () => {
  const { p, told, conv } = open([{ text: 'ok', calls: [], usage: USAGE }]);
  assert.deepEqual([p.name, p.model, p.tools], ['scripted', 'scripted', true]);
  assert.equal((await conv.send({ text: 'oi' })).text, 'ok');
  assert.deepEqual(told, [[USAGE, false]]);
});

test('sem uso informado, estima a conversa inteira enviada e a resposta', async () => {
  const tools = [{ name: 't', description: 'd', input_schema: {} }];
  const calls = [{ id: 'c', name: 't', input: { a: 1 } }];
  const { told, conv } = open([{ text: 'abc', calls }, { text: 'fim', calls: [] }], tools);
  const first = 'abcd'.length + JSON.stringify(tools).length + 'pergunta'.length, reply = 'abc'.length + JSON.stringify(calls).length;
  await conv.send({ text: 'pergunta' });
  await conv.send({ results: [{ id: 'c', content: 'resultado' }] });
  assert.deepEqual(told, [
    [{ input: estimatedTokens(first), output: estimatedTokens(reply), cacheRead: 0, cacheWrite: 0 }, true],
    [{ input: estimatedTokens(first + reply + 'resultado'.length), output: estimatedTokens('fim'.length + 2), cacheRead: 0, cacheWrite: 0 }, true],
  ]);
  assert.deepEqual([0, 1, 3, 4].map(estimatedTokens), [0, 1, 1, 2]);
});

test('chamada que falha: conta o que se sabe, estima o enviado, ou nada', async () => {
  const known = failing({ spent: USAGE }), unknown = failing({ spent: 'unknown' }), nothing = failing();
  const { told, conv } = open([known, unknown, nothing]);
  for (const e of [known, unknown, nothing]) await assert.rejects(conv.send({ text: 'xx' }), got => got === e);
  assert.deepEqual(told, [[USAGE, false], [{ input: estimatedTokens(8), output: 0, cacheRead: 0, cacheWrite: 0 }, true]]);
});
