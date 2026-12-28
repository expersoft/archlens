// The base a command works on: opened, read, checked before a write.
import { assertDocOwned as docOwned, writeDocument } from '../apply-flow.ts';
import { readOutputs } from '../outputs.ts';
import { assertWritable as storeWritable, openStore, resolveBase } from '../store/index.ts';
import { fail, failFrom } from './errors.ts';
import type { OutputName } from '../outputs.ts';
import type { Connector, ReadOptions } from '../store/contract.ts';
import type { OpenedStore } from '../store/index.ts';
import type { MaybeEmpty, Snapshot } from '../store/ops.ts';

/** The knowledge base named by `arg` (or found from the cwd); exits with the store's message on errors. */
export function openBase(arg: string | undefined, { create = false }: { create?: boolean } = {}): OpenedStore {
  try { return openStore(resolveBase(arg, { create })); } catch (e) { failFrom(e); }
}

export async function loadBase(store: Pick<Connector, 'read'>, opts?: ReadOptions): Promise<MaybeEmpty> {
  try { return await store.read(opts) ?? { raw: null, notes: {} }; } catch (e) { failFrom(e); }
}

export async function requireRaw(store: OpenedStore): Promise<Snapshot> {
  const res = await loadBase(store);
  if (!res.raw) fail(`base não encontrada: ${store.describe()} (crie-a com "archlens plan <base> delta.json --out plano.json" e "archlens apply")`);
  return res as Snapshot;
}

export async function assertWritable(store: Connector): Promise<void> {
  try { await storeWritable(store); } catch (e) { failFrom(e); }
}

/** Exits with E_STORE_DOC_FOREIGN when `out` is a document this base does not own (see apply-flow). */
export function assertDocOwned(store: Connector, out?: string, opts?: { replacing?: string }): void {
  try { docOwned(store, out, opts); } catch (e) { failFrom(e); }
}

/** Regenerates ARCHITECTURE.md (or `out`) from a folder base; exits when the document is not this base's. */
export function writeDoc(store: Connector, { raw, notes, docs }: MaybeEmpty, out?: string, { replacing }: { replacing?: string } = {}): string {
  try { return writeDocument(store, raw!, notes, { docs, out, replacing }); } catch (e) { failFrom(e); }
}

/** The option of what the base keeps up to date, checked before a write; exits when it is invalid or the document is not this base's. */
export function outputsToKeep(store: Connector): OutputName[] {
  let outputs: OutputName[];
  try { outputs = readOutputs(store.locator.path); } catch (e) { failFrom(e); }
  if (outputs.includes('document')) assertDocOwned(store);
  return outputs;
}
