// What the log says of a base that cannot be opened: whoever runs the server hears of it once, and not at every check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseRegistry } from './bases.ts';
import { log } from './log.ts';

const example = fileURLToPath(new URL('../../../examples/telemedicina/architecture', import.meta.url));
const until = async fn => { for (let i = 0; i < 200 && !fn(); i++) await new Promise(ok => setTimeout(ok, 50)); assert.ok(fn()); };

test('uma base que sai do ar é dita uma vez, com o código e sem o conteúdo, e de novo quando volta', async t => {
  const top = mkdtempSync(join(tmpdir(), 'archlens-down-'));
  const path = join(top, 'a');
  cpSync(example, path, { recursive: true });
  const said = [];
  for (const level of ['info', 'warn', 'error']) t.mock.method(log, level, (msg, fields) => { said.push([level, msg, fields]); });
  const registry = createBaseRegistry({ bases: [{ id: 'a', path }, { id: 'nunca', path: join(top, 'nada') }] }, { pollMs: 30 });
  await registry.ready;
  try {
    const ok = () => registry.list()[0].ok === true;
    assert.deepEqual(said.map(([level, , f]) => [level, f.base]), [['error', 'nunca']], 'a que não abriu ao subir');
    said.length = 0;
    renameSync(path, join(top, 'longe'));
    await until(() => !ok());
    await new Promise(r => setTimeout(r, 300));
    assert.deepEqual(said.map(([level, , f]) => [level, f.base]), [['error', 'a']]);
    assert.match(said[0][1], /"a" saiu do ar \(E\w+\)/);
    said.length = 0;
    renameSync(join(top, 'longe'), path);
    await until(ok);
    assert.deepEqual(said.map(([level, , f]) => [level, f.base]), [['info', 'a']]);
    said.length = 0;
    writeFileSync(join(path, 'archlens.json'), '{ conteudo-secreto');
    await until(() => !ok());
    assert.equal(said.length, 1);
    assert.doesNotMatch(JSON.stringify(said), /conteudo/);
  } finally { await registry.close(); }
});

test('se nenhuma abre ao subir, quem diz é o comando, e não o registro', async t => {
  const error = t.mock.method(log, 'error', () => {});
  const registry = createBaseRegistry({ bases: [{ id: 'a', path: join(tmpdir(), 'archlens-nada') }] });
  await registry.ready;
  await registry.close();
  assert.equal(error.mock.callCount(), 0);
});
