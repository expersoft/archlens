import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { toCanonical } from '../scripts/lib/canonical.ts';

/** A free-vocabulary fixture (c4:*, uses, children) as a 2.0 base, the way migrate writes it. */
export const asBase = raw => toCanonical(raw).raw;

/** Compares `actual` with the fixture at tests/<fixturePath>; the file is written only with UPDATE_SNAPSHOTS=1. */
export function matchSnapshot(actual, fixturePath) {
  const file = new URL(`./fixtures/${fixturePath}`, import.meta.url);
  if (process.env.UPDATE_SNAPSHOTS === '1') { writeFileSync(file, actual); return; }
  assert.ok(existsSync(file), `snapshot ausente: tests/fixtures/${fixturePath} (gere com UPDATE_SNAPSHOTS=1 e revise o arquivo)`);
  assert.equal(actual, readFileSync(file, 'utf8'));
}

/** Sets (or, with undefined, removes) the `outputs` option in the archlens.json of the base folder `dir`. */
export const setOutputs = (dir, outputs) => {
  const path = join(dir, 'archlens.json');
  const { outputs: _old, ...rest } = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, `${JSON.stringify({ ...rest, ...(outputs === undefined ? {} : { outputs }) }, null, 2)}\n`);
};
