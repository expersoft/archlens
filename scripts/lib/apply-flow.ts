// Writing a base and, when it keeps it up to date (outputs.ts), its document: a final plan applied, the interpretation
// notes, and the refusal to replace a document the base does not own. What "archlens apply" and "doc" do, as functions.
import { writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { generateDoc, NOTE_NAMES } from './doc.ts';
import { apply as applyPlan, isFinal } from './api.ts';
import { docSource, keptOutputs, ownsDocument } from './outputs.ts';
import { assertWritable, storeError } from './store/index.ts';
import type { Author } from './author.ts';
import type { OutputName } from './outputs.ts';
import type { RawChangelogEntry, RawModel } from './formats.ts';
import type { Notes } from './doc.ts';
import type { Docs } from './node-doc.ts';
import type { Plan } from './merge.ts';
import type { StoreOp } from './store/ops.ts';
import type { Connector } from './store/contract.ts';
import type { OpenedStore } from './store/index.ts';

export interface ApplyStep { step: 'write' | 'doc'; state: 'start' | 'done'; detail?: string }
/**
 * The round written; `outputs`: what the base keeps up to date; `doc`: the path of the document, null when the base does not
 * keep it or it could not be regenerated (`docError`). `entry` alone, null: nothing to write.
 */
export type Documented = { entry: null; outputs?: undefined; doc?: undefined; docError?: undefined; preserved?: undefined; commit?: undefined }
  | { entry: RawChangelogEntry; outputs: OutputName[]; preserved: string[]; doc: string | null; docError?: unknown; commit?: string };

const relPath = (p: string): string => relative(process.cwd(), p) || '.';

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

/**
 * Refuses (E_STORE_DOC_FOREIGN) to replace a document this base does not own: `out` may be missing, generated from this
 * base (its `source:` points to the folder), or the file being converted (`replacing`, e.g. the old .md migrate read).
 */
export function assertDocOwned(store: Connector, out: string = store.locator.docPath!, { replacing }: { replacing?: string } = {}): void {
  const p = resolve(out);
  if (!existsSync(p) || (replacing && resolve(replacing) === p)) return;
  if (ownsDocument(store, p)) return;
  throw storeError('E_STORE_DOC_FOREIGN', `${relPath(p)} existe e não foi gerado por esta base (sem "source:" apontando para ${relPath(store.locator.path)}/); `
    + 'mova-o, gere em outro lugar com --out, ou transforme o conteúdo dele em um delta (texto livre) antes.');
}

/** Regenerates ARCHITECTURE.md (or `out`) from a folder base and returns its path; `source:` is the folder relative to it. */
export function writeDocument(store: Connector, raw: RawModel, notes: Notes | undefined, { docs, out = store.locator.docPath!, replacing }:
  { docs?: Docs; out?: string; replacing?: string } = {}): string {
  assertDocOwned(store, out, { replacing });
  atomicWrite(out, generateDoc(raw, { notes, docs, source: docSource(store, out) }));
  return out;
}

/** The document regenerated from what is on disk (a split model regroups items by file). */
export async function refreshDocument(store: Connector): Promise<string> {
  if (store.locator.kind === 'database') throw storeError('E_STORE_UNSUPPORTED', 'esta base mora num banco e não gera arquivos; copie-a para uma pasta com "archlens store copy"');
  const saved = await store.read();
  if (!saved) throw storeError('E_STORE_NOT_FOUND', `base não encontrada: ${store.describe()}`);
  return writeDocument(store, saved.raw, saved.notes, { docs: saved.docs });
}

/**
 * Writes a final plan through the connector and regenerates the document when the base keeps it (the diagrams are the
 * caller's: see buildDiagrams). The option and the document are checked before anything is written. `{ entry: null }` when the plan changes nothing. When the base was written but
 * the document could not be regenerated, `doc` is null and `docError` holds the error. Not for a gbrain MCP base.
 */
export async function applyAndDocument(store: OpenedStore, plan: Plan, { onStep, author }: { onStep?: (step: ApplyStep) => void; author?: Author } = {}): Promise<Documented> {
  if (store.remote) throw storeError('E_STORE_UNSUPPORTED', `${store.describe()} é uma base gbrain no modo mcp; grave com "archlens apply"`);
  await assertWritable(store);
  const outputs = isFinal(plan) && plan.ops?.length ? keptOutputs(store) : [];
  const keepsDoc = outputs.includes('document');
  if (keepsDoc) assertDocOwned(store);
  if (plan?.ops?.length) onStep?.({ step: 'write', state: 'start' });
  const res = await applyPlan(store, plan, { author });
  if (!res.entry) return { entry: null };
  const commit = res.commit ? { commit: res.commit } : {};
  onStep?.({ step: 'write', state: 'done', detail: res.commit ? `commit ${res.commit.slice(0, 7)}` : store.describe() });
  const written = { entry: res.entry, outputs, preserved: res.preserved, ...commit };
  if (!keepsDoc) return { ...written, doc: null };
  onStep?.({ step: 'doc', state: 'start' });
  try {
    const doc = await refreshDocument(store);
    onStep?.({ step: 'doc', state: 'done' });
    return { ...written, doc };
  } catch (e) {
    return { ...written, doc: null, docError: e };
  }
}

/** Writes the interpretation notes ({ overview?, notes? }) through the connector (op putNote) and regenerates the document when the base keeps it. */
export async function writeNotes(store: OpenedStore, notes: Partial<Record<keyof Notes, unknown>> | null | undefined, { author }: { author?: Author } = {}): Promise<{ doc: string | null; docError?: unknown }> {
  if (store.remote) throw storeError('E_STORE_UNSUPPORTED', `${store.describe()} é uma base gbrain no modo mcp; as notas não são gravadas por aqui`);
  await assertWritable(store);
  const keepsDoc = keptOutputs(store).includes('document');
  if (keepsDoc) assertDocOwned(store);
  const loaded = await store.read();
  if (!loaded?.raw) throw storeError('E_STORE_NOT_FOUND', `base não encontrada: ${store.describe()}`);
  const ops = NOTE_NAMES.filter(name => typeof notes?.[name] === 'string').map((name): StoreOp => ({ op: 'putNote', name, text: notes![name] as string }));
  if (ops.length) await store.apply(ops, { baseVersion: loaded.version, ...(author ? { author } : {}) });
  if (!keepsDoc) return { doc: null };
  try { return { doc: await refreshDocument(store) }; } catch (e) { return { doc: null, docError: e }; }
}
