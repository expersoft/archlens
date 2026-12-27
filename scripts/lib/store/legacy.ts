// Read-only adapter for the old single-file base: ARCHITECTURE.md with the archlens-json block (or a raw model .json).
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { extractModel, NOTE_NAMES, noteDefaults } from '../doc.ts';
import { storeError } from './errors.ts';
import { isCanonicalFormat, FORMAT } from '../canonical.ts';
import { baseVersions } from './contract.ts';
import { changedSince, storedSnapshot } from './snapshot.ts';
import type { RawModel } from '../formats.ts';
import type { Notes } from '../doc.ts';
import type { CodedError } from '../coded-error.ts';
import type { Connector, Locator, ReadOptions } from './contract.ts';

/** The base as parsed, unchecked, and the text of its keep blocks by name. */
export interface LegacyBase { raw: RawModel; keeps: Map<string, string> }

const KEEP_RE = /<!-- keep:([\w-]+) -->\n?([\s\S]*?)\n?<!-- \/keep:\1 -->/g;

export function readKeepBlocks(markdown: string): Map<string, string> {
  return new Map([...markdown.matchAll(KEEP_RE)].map(m => [m[1], m[2]]));
}

function readLegacy(path: string): LegacyBase {
  const text = readFileSync(path, 'utf8');
  if (extname(path).toLowerCase() !== '.md') {
    try { return { raw: JSON.parse(text), keeps: new Map() }; } catch (e) {
      throw storeError('E_STORE_JSON', `${path}: JSON inválido: ${(e as Error).message}`, { file: path });
    }
  }
  try { return { raw: extractModel(text) as RawModel, keeps: readKeepBlocks(text) }; } catch (e) {
    throw storeError((e as CodedError).code === 'E_MODEL_JSON' ? 'E_STORE_JSON' : 'E_STORE_NOT_BASE', (e as Error).message, { file: path });
  }
}

export function loadLegacy(path: string, { anyFormat = false }: ReadOptions = {}): LegacyBase {
  const loaded = readLegacy(path);
  if (!anyFormat && !isCanonicalFormat(loaded.raw?.archlens)) {
    throw storeError('E_STORE_FORMAT', `${path} está no formato ${loaded.raw?.archlens ?? '1.x'}; o archlens lê só o formato ${FORMAT}. `
      + `Rode "archlens migrate ${path}" para converter (a skill pergunta antes de gravar)`);
  }
  return loaded;
}

/** An assumptions block that is only an old copy of (part of) the model's list: "- <text>" lines, all in the list. */
function staleAssumptions(text: string, list: string[] | undefined): boolean {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const known = new Set((Array.isArray(list) ? list : []).map(a => String(a).trim()));
  return lines.length > 0 && lines.every(l => /^- /.test(l.trim()) && known.has(l.trim().slice(2).trim()));
}

/** keep blocks → notes, leaving out the ones that only repeat what the document shows by default. */
export function legacyNotes(raw: RawModel, keeps: Map<string, string>): Notes {
  const defaults = noteDefaults(raw);
  const notes: Notes = {};
  for (const name of NOTE_NAMES) {
    const t = keeps.get(name);
    if (t == null || t.trim() === defaults[name].trim()) continue;
    if (name === 'assumptions' && staleAssumptions(t, raw.assumptions)) continue;
    notes[name] = t;
  }
  return notes;
}

/** The old single-file base, read only: apply refuses with `error()`. */
export function legacyConnector(locator: Locator, { describe, error }: { describe: string; error: () => Error }): Connector<never> {
  const read = (opts?: ReadOptions) => { const { raw, keeps } = loadLegacy(locator.path, opts); return storedSnapshot({ raw, notes: legacyNotes(raw, keeps) }); };
  return {
    kind: 'legacy', writable: false, locator, versioning: 'base', supportsDocs: false,
    describe: () => describe,
    read: async opts => read(opts),
    readIfChanged: async stamp => changedSince(stamp, read()),
    readDoc: async () => null,
    version: async () => read().version,
    objectVersions: baseVersions,
    history: async () => read().raw.changelog ?? [],
    async apply() { throw error(); },
  };
}
