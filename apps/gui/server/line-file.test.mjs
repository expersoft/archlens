// A file that only grows, for what the server records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('um pipe nomeado, lido por outro programa, recebe as linhas sem travar o servidor', { skip: process.platform === 'win32' && 'sem mkfifo' }, () => {
  const fifo = join(mkdtempSync(join(tmpdir(), 'archlens-fifo-')), 'registro');
  execFileSync('mkfifo', [fifo]);
  // In another process: the defect blocks the event loop of the one that writes.
  const code = `
    import { spawn } from 'node:child_process';
    import { lineFile } from ${JSON.stringify(new URL('./line-file.ts', import.meta.url).href)};
    const reader = spawn('cat', [process.argv[1]], { stdio: ['ignore', 'inherit', 'inherit'] });
    lineFile(process.argv[1], 'o registro', console.error)('uma linha');
    reader.on('exit', () => process.exit(0));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, fifo], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' });
  if (r.error) execFileSync('sh', ['-c', 'timeout 2 sh -c ": > \\"$0\\"" || true', fifo]); // lets the orphan reader go
  assert.equal(r.error, undefined);
  assert.equal(r.stdout, 'uma linha\n');
});
