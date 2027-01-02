// Whether the folder of a base answers: a hung one is given up on, and never asked twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReach } from './reach.ts';

/** `stat` answers as `as` says, in what is imported from here on and before. */
function statAs(t, as) {
  const original = fsp.stat;
  fsp.stat = as;
  syncBuiltinESMExports();
  t.after(() => { fsp.stat = original; syncBuiltinESMExports(); });
}

test('uma pasta que existe, ou que não existe, respondeu', async () => {
  const reach = createReach();
  await reach(tmpdir());
  await reach(join(tmpdir(), 'archlens-nao-existe'));
});

test('erro de disco é falta de contato; acesso negado é resposta', async t => {
  let code = 'EIO';
  statAs(t, async () => { throw Object.assign(new Error('x'), { code }); });
  const reach = createReach();
  await assert.rejects(reach('/x'), { code: 'E_STORE_UNREACHABLE', unreachable: true });
  code = 'EACCES';
  await reach('/x');
});

test('a pasta que não responde é largada no prazo, e perguntada uma vez só', async t => {
  let asked = 0, answer;
  statAs(t, () => { asked++; return new Promise(ok => { answer = ok; }); });
  const reach = createReach(30);
  for (let i = 0; i < 3; i++) await assert.rejects(reach('/x'), { unreachable: true });
  assert.equal(asked, 1);
  const last = reach('/x');
  answer({});
  await last;
  const again = reach('/x');
  assert.equal(asked, 2);
  answer({});
  await again;
});
