// Bases and pools for the tests of the routes that draw views.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createViewPool } from './view-pool.mjs';
import { asBase } from '../../../tests/helpers.mjs';
import { initBase } from '../../../scripts/lib/store/config.mjs';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.mjs';
import { diffRaw } from '../../../scripts/lib/store/ops.mjs';

export const PANORAMA = { key: 'panorama', title: 'Panorama', notation: 'c4', level: 'landscape' };
export const PERTO = { key: 'perto', title: 'Perto do Sistema 0', notation: 'c4', level: 'landscape', focus: ['s0'], depth: 1 };

/**
 * A base on disk with `n` systems in two units (or none), linked in a row, and two saved views: with more than 150 systems,
 * PANORAMA does not fit; PERTO always does. Returns its folder.
 */
export function chainBase({ n = 151, units = true } = {}) {
  const raw = asBase({ name: 'Cadeia', model: {
    elements: [
      ...(units ? [{ id: 'u0', type: 'grouping', name: 'Vendas' }, { id: 'u1', type: 'grouping', name: 'Frete' }] : []),
      ...Array.from({ length: n }, (_, i) => ({ id: `s${i}`, type: 'application-component', name: `Sistema ${i}`, c4: { kind: 'softwareSystem' }, ...(units ? { group: `u${i % 2}` } : {}) })),
    ],
    relationships: Array.from({ length: n - 1 }, (_, i) => ({ id: `r${i}`, from: `s${i + 1}`, to: `s${i}`, type: 'serving' })),
  }, views: [PANORAMA, PERTO] });
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-chain-')), 'architecture');
  initBase(dir, { name: 'Cadeia', store: { kind: 'json' } });
  const store = openStore(resolveBase(dir));
  store.apply(diffRaw(store.read(), { notes: {}, raw }), { baseVersion: store.version() });
  return dir;
}

export const viewError = (code, cause) => Object.assign(new Error(`falhou: ${code}`, cause ? { cause } : undefined), { code });

/** The real pool with some of its functions replaced: `over(real)` returns them. */
export function poolWith(over) {
  const real = createViewPool();
  return { ...real, ...over(real) };
}
