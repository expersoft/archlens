// What several commands print the same way.
import { dirname, resolve } from 'node:path';
import { fail } from './errors.ts';
import { relPath } from './files.ts';
import type { Delivery } from '../build.ts';
import type { CheckProgress } from '../deliver.ts';
import type { OutputName, SavedFile } from '../outputs.ts';
import type { Connector } from '../store/contract.ts';
import type { Finding } from '../validate.ts';

/** The revision a saved file came from, as the CLI says it. */
export const revisionName = (f: SavedFile) => (f.revision === null ? 'revisão desconhecida' : `revisão ${f.revision}`);

/** The command that brings these saved outputs up to date. A document kept elsewhere is named itself: the folder alone would make another one. */
export function updateCommand({ locator }: Connector, outputs: OutputName[]): string {
  const { path, docPath } = locator;
  const elsewhere = docPath && resolve(docPath) !== resolve(dirname(path), 'ARCHITECTURE.md');
  return `archlens ${outputs.every(o => o === 'document') ? 'doc' : 'build'} ${relPath(elsewhere ? docPath : path)}`;
}

export const printCheck = ({ done, total, key, viewport }: CheckProgress) => console.log(`  visão ${done} de ${total}: ${key} ${viewport}`);

export function printIssues(list: Finding[], label: string): void {
  for (const i of list) console.log(`  ${label} ${i.code}  ${i.message}\n      em ${i.path} — ${i.hint}`);
}

/** The rendering lines: the layout of each view on stdout, the warnings on stderr. */
export function printWarnings(lines: string[]): void {
  for (const l of lines) (l.startsWith('  aviso:') ? console.warn : console.log)(l);
}

/** The lines of a delivery; exits 3 when --strict refused it. */
export function reportDelivery(res: Delivery): void {
  printWarnings(res.warnings);
  if (!res.available) {
    console.warn(`  aviso: checagem visual pulada: ${res.reason}`);
  } else {
    console.log('  visão                          viewport    largura  fonte');
    for (const r of res.results) {
      const status = r.issues.length ? '✗' : '✓';
      console.log(`  ${status} ${r.key.padEnd(30)} ${r.viewport.padEnd(10)} ${r.fill === null ? '   —' : `${(r.fill * 100).toFixed(0).padStart(3)}%`}   ${r.minFontPx ?? '—'}px`);
      for (const i of r.issues) console.log(`      ${i}`);
    }
    console.log(`  screenshots em ${res.shots}/`);
  }
  if (res.rejected) {
    const why = [res.problems && `${res.problems} checagem(ns) falharam`, res.failed.length && `${res.failed.length} visão(ões) fora da página`].filter(Boolean);
    fail(`${why.join(' e ')}; saída anterior mantida (--strict)`, 3);
  }
  console.log(`✓ ${res.out}${res.problems ? ` (com ${res.problems} alerta(s) de qualidade)` : ''}`);
}

/** The saved files that are behind the base, and the command that updates them; nothing when there are none. */
export function printBehind(store: Connector, files: SavedFile[]): void {
  if (!files.length) return;
  console.log(`  ficaram para trás: ${files.map(f => `${relPath(f.path)} (${revisionName(f)})`).join(', ')}`);
  console.log(`  para atualizar: ${updateCommand(store, files.map(f => f.output))}`);
}
