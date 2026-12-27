// Bases and pools for the tests of the routes that draw views.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createViewPool } from './view-pool.ts';
import { toCanonical } from '../../../scripts/lib/canonical.ts';
import { initBase } from '../../../scripts/lib/store/config.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { diffRaw } from '../../../scripts/lib/store/ops.ts';
import type { DeltaElement, DeltaRelationship, SpecInput } from '../../../scripts/lib/index.ts';
import type { ViewPool } from './view-pool.ts';

export const PANORAMA: SpecInput = { key: 'panorama', title: 'Panorama', notation: 'c4', level: 'landscape' };
export const PERTO: SpecInput = { key: 'perto', title: 'Perto do Sistema 0', notation: 'c4', level: 'landscape', focus: ['s0'], depth: 1 };

/** Links of `n` systems in a row, each to the `reach` before it: with 3, more than 100 systems have too many links to fit. */
export const chainLinks = (n: number, reach = n > 100 ? 3 : 1) => Array.from({ length: reach }, (_, k) => k + 1)
  .flatMap(step => Array.from({ length: n - step }, (_, i): DeltaRelationship => ({ id: `r${i}-${step}`, from: `s${i + step}`, to: `s${i}`, type: 'serving' })));

/**
 * A base on disk with `n` systems in two units (or none), linked by chainLinks, and two saved views: with the default `n`,
 * PANORAMA does not fit; PERTO always does. Returns its folder.
 */
export async function chainBase({ n = 151, units = true } = {}): Promise<string> {
  const { raw } = toCanonical({ name: 'Cadeia', model: {
    elements: [
      ...(units ? [{ id: 'u0', type: 'grouping', name: 'Vendas' }, { id: 'u1', type: 'grouping', name: 'Frete' }] as DeltaElement[] : []),
      ...Array.from({ length: n }, (_, i): DeltaElement => ({ id: `s${i}`, type: 'application-component', name: `Sistema ${i}`, c4: { kind: 'softwareSystem' }, ...(units ? { group: `u${i % 2}` } : {}) })),
    ],
    relationships: chainLinks(n),
  }, views: [PANORAMA, PERTO] });
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-chain-')), 'architecture');
  initBase(dir, { name: 'Cadeia', store: { kind: 'json' } });
  const store = openStore(resolveBase(dir));
  await store.apply(diffRaw(await store.read(), { notes: {}, raw }), { baseVersion: await store.version() });
  return dir;
}

export const viewError = (code: string, cause?: unknown) => Object.assign(new Error(`falhou: ${code}`, cause ? { cause } : undefined), { code });

/** The real pool with some of its functions replaced: `over(real)` returns them. */
export function poolWith(over: (real: ViewPool) => Partial<ViewPool>): ViewPool {
  const real = createViewPool();
  return { ...real, ...over(real) };
}
