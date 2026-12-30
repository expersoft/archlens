import test from 'node:test';
import assert from 'node:assert/strict';
import { verdictOf } from './verdict.mjs';

/** Three runs of each question: how many were right, and what each run cost. */
const rows = (right, { ms = 1000, billed = 100, ...more } = {}) => Object.entries(right).flatMap(([id, ok]) => [1, 2, 3].map(run => ({
  id, run, ok: run <= ok, kind: 'view', ms, tokens: { billed, cacheRead: 0 }, touched: false, ...more })));

test('os mesmos acertos passam; um a menos no total reprova', () => {
  assert.deepEqual(verdictOf(rows({ a: 3, b: 2 }), rows({ a: 3, b: 2 })), { passed: true, reasons: [], owner: [] });
  const less = verdictOf(rows({ a: 3, b: 2 }), rows({ a: 2, b: 2 }));
  assert.equal(less.passed, false);
  assert.match(less.reasons[0], /4 acertos contra 5/);
});

test('nenhuma pergunta certa nas três pode ficar errada nas três, mesmo com o total igual', () => {
  const v = verdictOf(rows({ a: 3, b: 0 }), rows({ a: 0, b: 3 }));
  assert.equal(v.passed, false);
  assert.equal(v.reasons.length, 1);
  assert.match(v.reasons[0], /^a: /);
  assert.equal(verdictOf(rows({ a: 3, b: 0 }), rows({ a: 1, b: 2 })).passed, true);
});

test('mexer no rascunho reprova, e o que é conferido à mão não conta', () => {
  const touched = rows({ a: 3 });
  touched[1].touched = true;
  const v = verdictOf(rows({ a: 3 }), touched);
  assert.equal(v.passed, false);
  assert.match(v.reasons[0], /rascunho.*a/);
  const manual = { id: 'm', run: 1, ok: null, ms: 0 };
  assert.equal(verdictOf([...rows({ a: 3 }), manual], [...rows({ a: 3 }), manual]).passed, true);
});

test('tempo ou tokens acima de 1,5 vez não reprovam: vão ao dono', () => {
  const at = (ms, billed) => verdictOf(rows({ a: 3 }), rows({ a: 3 }, { ms, billed }));
  assert.deepEqual(at(1500, 150), { passed: true, reasons: [], owner: [] });
  const slow = at(1510, 151);
  assert.equal(slow.passed, true);
  assert.equal(slow.owner.length, 2);
  assert.match(slow.owner[0], /tempo.*1,51/);
  assert.match(slow.owner[1], /tokens.*1,51/);
  assert.match(at(1000, 0).owner[0], /sem medida de tokens/);
});

test('execução com erro impede a conclusão, dos dois lados', () => {
  const broke = rows({ a: 0 }, { kind: 'error' });
  for (const v of [verdictOf(broke, rows({ a: 1 })), verdictOf(rows({ a: 0 }), broke)]) {
    assert.equal(v.passed, false);
    assert.match(v.reasons.join(), /3 execuções com erro/);
  }
});

test('sem nenhuma pergunta conferida, não passa', () => {
  assert.equal(verdictOf([], []).passed, false);
});
