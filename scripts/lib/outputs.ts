// The saved outputs of a base: the document (ARCHITECTURE.md) and the diagrams (diagrams/architecture.html). The option
// `outputs` of archlens.json names the ones each write keeps up to date; without it they come out only when asked.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { MANIFEST, readJson } from './store/folder.ts';
import { frontmatterSource } from './store/index.ts';
import { storeError } from './store/errors.ts';
import { contentVersion } from './store/ops.ts';
import { canonicalJson } from './merge.ts';
import { generateDoc } from './doc.ts';
import type { RawModel } from './formats.ts';
import type { Docs } from './node-doc.ts';
import type { Connector, Locator } from './store/contract.ts';
import type { Snapshot } from './store/ops.ts';

export type OutputName = 'document' | 'diagrams';
export const OUTPUT_NAMES: readonly OutputName[] = ['document', 'diagrams'];

/** The outputs archlens.json of `dir` keeps up to date, in OUTPUT_NAMES order; [] without the manifest or the option. Throws E_STORE_CONFIG. */
export function readOutputs(dir: string): OutputName[] {
  const path = join(dir, MANIFEST);
  const outputs = existsSync(path) ? (readJson(path) as { outputs?: unknown } | null)?.outputs : undefined;
  if (outputs === undefined) return [];
  const bad = (why: string) => storeError('E_STORE_CONFIG', `"outputs" em ${MANIFEST}: ${why}; use uma lista com "document" e/ou "diagrams"`);
  if (!Array.isArray(outputs)) throw bad(`deve ser uma lista (recebido ${JSON.stringify(outputs)})`);
  const unknown = outputs.filter(o => !OUTPUT_NAMES.includes(o));
  if (unknown.length) throw bad(`valor desconhecido ${unknown.map(o => JSON.stringify(o)).join(', ')}`);
  return OUTPUT_NAMES.filter(o => outputs.includes(o));
}

/** What the base keeps up to date; nothing, for one in a database: it has no folder to keep it in. Throws like readOutputs. */
export const keptOutputs = ({ locator }: Pick<Connector, 'locator'>): OutputName[] => (locator.kind === 'database' ? [] : readOutputs(locator.path));

/** In the mark of a page made with only some of the saved views: it never matches a version, so the page is not up to date. */
export const PARTIAL = 'partial';

/** Hash of what a diagram page depends on: model, views, history and node docs; not the notes. */
export function pageVersion({ raw, docs = {} }: { raw: RawModel; docs?: Docs }): string {
  return `sha256:${createHash('sha256').update(`${contentVersion({ raw, notes: {} })}\n${canonicalJson(docs)}`).digest('hex')}`;
}

/** The first `bytes` of a file as text: where a saved output says what it came from (the document of a large base has hundreds of MB). */
export function head(path: string, bytes = 65536): string {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    return buf.toString('utf8', 0, readSync(fd, buf, 0, bytes, 0));
  } finally { closeSync(fd); }
}

/** The `source:` value of the document at `out`: the folder base relative to it, with a trailing slash. */
export const docSource = (store: Pick<Connector, 'locator'>, out: string = store.locator.docPath!): string =>
  `${relative(dirname(resolve(out)), store.locator.path).split(sep).join('/') || '.'}/`;

/** Whether the document at `path` was generated from this base: its `source:` points to the folder. */
export function ownsDocument(store: Pick<Connector, 'locator'>, path: string): boolean {
  const src = frontmatterSource(head(path));
  return !!src && resolve(dirname(resolve(path)), src) === resolve(store.locator.path);
}

/** The folder of the saved diagrams of a base (next to an old single-file one), and the name of their page: where buildDiagrams writes by default. */
export const diagramsDir = (loc: Locator): string => (loc.kind === 'folder' && existsSync(join(loc.path, MANIFEST)) ? join(loc.path, 'diagrams') : dirname(loc.path));
export const pageName = (loc: Locator): string => (loc.kind === 'folder' ? 'architecture'
  : basename(loc.path).replace(/\.(json|md)$/i, '').replace(/^ARCHITECTURE$/i, 'architecture').replace(/\.model$/, ''));

/** A saved file: `revision` null when it does not say (a page made before the pages said it). */
export interface SavedFile { output: OutputName; path: string; revision: number | null }
const pathOf = (locator: Locator, output: OutputName) => (output === 'document' ? locator.docPath! : join(diagramsDir(locator), `${pageName(locator)}.html`));
const PAGE_MARK = /<meta name="archlens-source" content="revision=(\d+) version=([^"]+)">/;
/** `make()`, or `otherwise` when the file cannot be read: listing the saved files comes after a write, and must not make it look failed. */
const readable = <T>(make: () => T, otherwise: T): T => { try { return make(); } catch { return otherwise; } };
const revisionIn = (match: RegExpExecArray | null) => (match ? Number(match[1]) : null);

/** The saved files that exist, in OUTPUT_NAMES order. A document this base does not own, or that cannot be read, is left out. */
export function savedFiles(store: Pick<Connector, 'locator'>): SavedFile[] {
  if (store.locator.kind === 'database') return [];
  return OUTPUT_NAMES.flatMap((output): SavedFile[] => {
    const path = pathOf(store.locator, output);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile() || (output === 'document' && !readable(() => ownsDocument(store, path), false))) return [];
    return [{ output, path, revision: revisionIn((output === 'document' ? /^revision: (\d+)\r?$/m : PAGE_MARK).exec(readable(() => head(path), ''))) }];
  });
}

/** The saved files a write left behind: those that exist minus `fresh`, just generated. Notes are not in the diagrams. */
export function behindAfter(store: Pick<Connector, 'locator'>, fresh: OutputName[], by: 'base' | 'notes' = 'base'): SavedFile[] {
  return savedFiles(store).filter(f => !fresh.includes(f.output) && (by === 'base' || f.output === 'document'));
}

export interface OutputState extends SavedFile { kept: boolean; missing: boolean; current: boolean }
/** Each output the base keeps or that exists, compared with it: the document by its text, the diagrams by their mark. */
export function outputStates(store: Pick<Connector, 'locator'>, base: Snapshot): OutputState[] {
  const kept = keptOutputs(store);
  const saved = savedFiles(store);
  const lf = (t: string) => t.replace(/\r\n/g, '\n');
  const current = ({ output, path }: SavedFile) => (output === 'document'
    ? lf(readFileSync(path, 'utf8')) === lf(generateDoc(base.raw, { notes: base.notes, docs: base.docs, source: docSource(store) }))
    : PAGE_MARK.exec(readable(() => head(path), ''))?.[2] === pageVersion(base));
  return OUTPUT_NAMES.flatMap((output): OutputState[] => {
    const file = saved.find(f => f.output === output);
    if (file) return [{ ...file, kept: kept.includes(output), missing: false, current: current(file) }];
    const path = pathOf(store.locator, output);
    // a document of another origin where the base should keep its own is out of date, not missing
    return kept.includes(output) ? [{ output, path, revision: null, kept: true, missing: !existsSync(path), current: false }] : [];
  });
}
