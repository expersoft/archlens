// The record of who logged in, was refused and wrote: one JSON line per event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAudit } from './auth/audit.ts';

const ANA = { org: 'default', id: 'u-ana', name: 'Ana\nSouza', email: 'ana@exemplo.com', groups: ['editores'] };
const folder = () => mkdtempSync(join(tmpdir(), 'archlens-audit-'));
const linesOf = file => readFileSync(file, 'utf8').trimEnd().split('\n');
const at = '2026-12-29T10:00:00.000Z';
/** An audit whose clock is moved by hand; `out` keeps the lines. */
function clocked() {
  const c = { time: Date.parse(at), out: [] };
  c.audit = createAudit({ now: () => new Date(c.time), out: line => c.out.push(line) });
  return c;
}

test('uma linha JSON por evento, na ordem, só com o identificador e o nome da pessoa', () => {
  const file = join(folder(), 'logs', 'acesso.jsonl');
  const audit = createAudit({ file, now: () => new Date(at) });
  audit.record({ event: 'write', user: ANA, base: 'loja', action: 'apply', result: 'ok', round: '2026-12-29-01', commit: 'abc' });
  audit.record({ event: 'login-refused', result: 'expirado' });
  assert.deepEqual(linesOf(file), [
    '{"at":"2026-12-29T10:00:00.000Z","event":"write","id":"u-ana","name":"Ana\\nSouza","base":"loja","action":"apply","result":"ok","round":"2026-12-29-01","commit":"abc"}',
    '{"at":"2026-12-29T10:00:00.000Z","event":"login-refused","result":"expirado"}',
  ]);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('sem arquivo, a mesma linha vai para a saída', () => {
  const c = clocked();
  c.audit.record({ event: 'login', user: ANA, result: 'ok' });
  assert.deepEqual(c.out, ['{"at":"2026-12-29T10:00:00.000Z","event":"login","id":"u-ana","name":"Ana\\nSouza","result":"ok"}']);
});

test('recusas iguais no mesmo minuto viram uma linha; gravação e entrada nunca', () => {
  const c = clocked();
  const denied = { event: 'denied', user: ANA, base: 'loja', action: 'aplicar', result: 'E_GUI_FORBIDDEN' };
  const refused = { event: 'login-refused', result: 'recusado' };
  for (const e of [denied, denied, refused, refused, { ...denied, action: 'planejar' }, { ...denied, user: { ...ANA, id: 'u-2' } }]) c.audit.record(e);
  assert.equal(c.out.length, 4);
  c.time += 59_999;
  c.audit.record(denied);
  assert.equal(c.out.length, 4);
  c.time += 1;
  c.audit.record(denied);
  assert.equal(c.out.length, 5);
  for (const event of ['write', 'login', 'logout']) for (let i = 0; i < 2; i++) c.audit.record({ event, user: ANA, result: 'ok' });
  assert.equal(c.out.length, 11);
});

test('registro que não se consegue escrever: avisa uma vez, não lança, e volta a avisar se falhar de novo', () => {
  const dir = folder();
  const blocked = join(dir, 'logs');
  writeFileSync(blocked, ''); // a file where the folder should be
  const warned = [];
  const audit = createAudit({ file: join(blocked, 'a.jsonl'), warn: line => warned.push(line) });
  const write = () => audit.record({ event: 'write', user: ANA, base: 'loja', action: 'apply', result: 'ok' });
  write(); write(); write();
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^aviso: não consegui escrever o registro/);
  rmSync(blocked);
  write();
  assert.equal(linesOf(join(blocked, 'a.jsonl')).length, 1);
  rmSync(blocked, { recursive: true });
  writeFileSync(blocked, '');
  write(); write();
  assert.equal(warned.length, 2);
});
