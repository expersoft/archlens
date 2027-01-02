// Knowledge base as a folder (architecture/): manifest, model (model.json or model/*.json), views, changelog, notes.
// Saving writes each item back to the file it came from, in a stable format, so diffs show only real changes.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { relationshipIds } from '../merge.ts';
import { c4Orientation } from '../model.ts';
import { NOTE_NAMES } from '../doc.ts';
import { storeError } from './errors.ts';
import { isCanonicalFormat, FORMAT } from '../canonical.ts';
import { fileConnector } from './contract.ts';
import type { ApplyResult, Connector, FolderBase, Locator, ReadOptions } from './contract.ts';
import type { ModelRelationship } from '../model.ts';
import type { Notes } from '../doc.ts';
import type { RawElement, RawModel, RawRelationship } from '../formats.ts';

/** `layout` of archlens.json as written: modelLayout checks it. */
export interface Layout { model?: string; defaultFile?: string }
/** The file each item came from. */
export interface Origins { elements: Map<string, string>; relationships: Map<string, string> }
/** What writing the base back needs, from the reading. */
interface JsonContext { origins?: Origins; layout?: Layout; store?: object; outputs?: unknown }
export type JsonBase = { raw: RawModel; notes: Notes; origins: Origins; layout?: Layout; store?: object; outputs?: unknown };
/** An element of the 1.x format, with its children inside. */
type NestedElement = RawElement & { children?: NestedElement[] };
interface ModelFile { elements?: NestedElement[]; relationships?: RawRelationship[] }

export const MANIFEST = 'archlens.json';
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

/** Parses `text` as JSON; `path` names it in the error. */
export function parseJson(text: string, path: string): unknown {
  try { return JSON.parse(text); } catch (e) {
    throw storeError('E_STORE_JSON', `${path}: JSON inválido: ${(e as Error).message}`, { file: path });
  }
}

/** `value` when it is an object, as a manifest or a model file must be; otherwise E_STORE_JSON naming `path`. */
export function requireObject(value: unknown, path: string): object {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  throw storeError('E_STORE_JSON', `${path}: o conteúdo precisa ser um objeto JSON, como { … } (recebido ${JSON.stringify(value).slice(0, 40)})`, { file: path });
}

export function readJson(path: string): unknown {
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch (e) {
    throw storeError('E_STORE_JSON', `${path}: JSON inválido: ${(e as Error).message}`, { file: path, cause: e });
  }
  return parseJson(text, path);
}

/**
 * The connector the manifest's `store` names: "json" when it is absent or has no kind, "markdown", "gbrain", or
 * E_STORE_UNSUPPORTED for anything else (a non-object `store`, another kind).
 */
export function storeKind(manifest: { store?: unknown } | null | undefined, file = MANIFEST): 'json' | 'markdown' | 'gbrain' {
  const { store } = manifest ?? {};
  if (store === undefined) return 'json';
  const kind = store && typeof store === 'object' && !Array.isArray(store) ? (store as { kind?: unknown }).kind ?? 'json' : null;
  if (kind === 'json' || kind === 'markdown' || kind === 'gbrain') return kind;
  throw storeError('E_STORE_UNSUPPORTED', kind === null
    ? `"store" em ${file} deve ser um objeto como { "kind": "json" } (recebido ${JSON.stringify(store)})`
    : `"store.kind" ${JSON.stringify(kind)} em ${file} não é suportado ("store" aceita "json", "markdown" ou "gbrain")`);
}

/** Writes through a temp file and rename; leaves the file alone when the content is the same. */
function writeIfChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** A relative path inside the base folder: not absolute, no ".." segment. */
const inside = (p: unknown): p is string => typeof p === 'string' && p !== '' && !/^([\\/]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).includes('..');

/**
 * Where the model lives: one file ("model.json") or a folder ("model/") whose *.json files are joined. Anything
 * else is refused, because saving would write files that loading never reads back.
 */
function modelLayout(layout: Layout = {}): { model: string; split: boolean; defaultFile: string } {
  const bad = (why: string) => storeError('E_STORE_LAYOUT', `"layout" em ${MANIFEST}: ${why}`);
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) throw bad(`deve ser um objeto como { "model": "model/" } (recebido ${JSON.stringify(layout)})`);
  const model = layout.model ?? 'model.json';
  if (!inside(model) || !(model.endsWith('/') || model.endsWith('.json'))) {
    throw bad(`"model" deve ser um arquivo .json ou uma pasta terminada em "/", relativo à base e sem ".." (recebido ${JSON.stringify(model)})`);
  }
  const split = model.endsWith('/');
  if (!split) return { model, split, defaultFile: model };
  const defaultFile = layout.defaultFile ?? `${model}geral.json`;
  const name = typeof defaultFile === 'string' && defaultFile.startsWith(model) ? defaultFile.slice(model.length) : '';
  if (!inside(defaultFile) || !name.endsWith('.json') || /[\\/]/.test(name)) {
    throw bad(`"defaultFile" deve ser um arquivo .json direto em ${model} (recebido ${JSON.stringify(defaultFile)})`);
  }
  return { model, split, defaultFile };
}

/** Model files relative to the base folder ("model.json", or "model/a.json", "model/b.json"… in name order). */
function modelFiles(dir: string, layout: Layout | undefined): string[] {
  const L = modelLayout(layout);
  if (!L.split) return [L.model];
  const d = join(dir, L.model);
  return existsSync(d) ? readdirSync(d).filter(n => n.endsWith('.json')).sort().map(n => L.model + n) : [];
}

/** id → id of the top-level element that holds it (nested children travel with their root). */
function rootIndex(elements: NestedElement[]): Map<string, string> {
  const root = new Map<string, string>();
  const walk = (list: NestedElement[] | undefined, top: string | null) => {
    for (const el of list ?? []) {
      if (!el || typeof el.id !== 'string') continue;
      root.set(el.id, top ?? el.id);
      walk(el.children, top ?? el.id);
    }
  };
  walk(elements, null);
  return root;
}

export function loadFolder(dir: string, { anyFormat = false }: ReadOptions = {}): JsonBase {
  const manifestPath = join(dir, MANIFEST);
  if (!existsSync(manifestPath)) throw storeError('E_STORE_NOT_BASE', `${dir} não é uma base archlens (falta ${MANIFEST})`);
  // `outputs` (see outputs.ts) is of this folder, as `store` and `layout`: carried as written, never part of the content.
  const { layout, store, outputs, ...top } = requireObject(readJson(manifestPath), manifestPath) as Omit<RawModel, 'model'> & { layout?: Layout; store?: object; outputs?: unknown };
  const kind = storeKind({ store }, manifestPath);
  if (kind !== 'json') {
    throw storeError('E_STORE_UNSUPPORTED', `"store" em ${manifestPath} indica o conector "${kind}"; esta pasta não é uma base json`);
  }
  if (!anyFormat && !isCanonicalFormat(top.archlens)) {
    throw storeError('E_STORE_FORMAT', `${dir} está no formato ${top.archlens ?? '1.x'}; o archlens lê só o formato ${FORMAT}. `
      + `Rode "archlens migrate ${dir}" para converter (a skill pergunta antes de gravar)`);
  }
  const elements: NestedElement[] = [];
  const relationships: RawRelationship[] = [];
  const relFiles: string[] = [];
  const origins: Origins = { elements: new Map(), relationships: new Map() };
  const seen = new Map<string, string>(); // element id (nested included) → file
  for (const rel of modelFiles(dir, layout)) {
    const path = join(dir, rel);
    const part = existsSync(path) ? requireObject(readJson(path), path) as ModelFile : {};
    for (const f of ['elements', 'relationships'] as const) {
      if (part[f] != null && !Array.isArray(part[f])) throw storeError('E_STORE_JSON', `${path}: "${f}" precisa ser uma lista`, { file: path });
    }
    for (const el of part.elements ?? []) {
      for (const id of rootIndex([el]).keys()) {
        if (seen.has(id) && seen.get(id) !== rel) throw storeError('E_STORE_DUP_ID', `elemento "${id}" aparece em ${seen.get(id)} e em ${rel}`);
        seen.set(id, rel);
      }
      if (el && typeof el.id === 'string') origins.elements.set(el.id, rel);
      elements.push(el);
    }
    for (const r of part.relationships ?? []) { relationships.push(r); relFiles.push(rel); }
  }
  const raw: RawModel = { ...top, model: { elements, relationships } };
  if (existsSync(join(dir, 'views.json'))) raw.views = readJson(join(dir, 'views.json')) as RawModel['views'];
  if (existsSync(join(dir, 'changelog.json'))) raw.changelog = readJson(join(dir, 'changelog.json')) as RawModel['changelog'];
  const ids = relationshipIds(raw);
  relationships.forEach((r, i) => origins.relationships.set(ids.get(r)!, relFiles[i]));
  const notes = readNotes(dir);
  return { raw, notes, origins, layout, store, outputs };
}

/** The notes of a base folder (notes/<name>.md), without the trailing newline. */
export function readNotes(dir: string): Notes {
  const notes: Notes = {};
  for (const name of NOTE_NAMES) {
    const p = join(dir, 'notes', `${name}.md`);
    if (existsSync(p)) notes[name] = readFileSync(p, 'utf8').replace(/\n$/, '');
  }
  return notes;
}

/**
 * Note files for `notes`; a note file without its trailing newline that already holds the note stays as written.
 * `read(rel)` gives the current text of a file (undefined when absent); by default it reads from `dir`.
 */
export function noteFiles(dir: string | null, notes: Notes = {}, read: (rel: string) => string | undefined = rel => (existsSync(join(dir!, rel)) ? readFileSync(join(dir!, rel), 'utf8') : undefined)) {
  const files = new Map<string, string>();
  for (const name of NOTE_NAMES) {
    if (notes[name] == null) continue;
    const rel = `notes/${name}.md`;
    files.set(rel, read(rel) === notes[name] ? notes[name] : `${notes[name]}\n`);
  }
  return files;
}

/** Every file of the base for `raw` (relative path → text), without writing: each item goes back to its file. */
export function folderContents(dir: string, raw: RawModel, { notes = {}, origins, layout, store, outputs }: JsonContext & { notes?: Notes } = {}): Map<string, string> {
  const { model, views, changelog, ...top } = raw;
  const L = modelLayout(layout);
  const parts = new Map<string, Required<ModelFile>>(); // relative file → { elements, relationships }
  const part = (rel: string) => {
    if (!parts.has(rel)) parts.set(rel, { elements: [], relationships: [] });
    return parts.get(rel)!;
  };
  if (L.split) for (const rel of modelFiles(dir, layout)) part(rel); // existing files stay, even if emptied
  else part(L.model);

  const elements = model?.elements ?? [];
  const tops = new Map(elements.filter(e => e && typeof e.id === 'string').map(e => [e.id, e]));
  const rootOf = rootIndex(elements);
  const fileOf = new Map<string, string>();
  const fileFor = (id: string, visiting = new Set<string>()): string => {
    if (!L.split) return L.model;
    if (fileOf.has(id)) return fileOf.get(id)!;
    let rel = origins?.elements.get(id);
    const parent = tops.get(id)?.parent;
    if (!rel && parent != null && !visiting.has(id)) {
      visiting.add(id);
      const pr = rootOf.get(parent);
      if (pr && pr !== id) rel = fileFor(pr, visiting);
    }
    rel ??= L.defaultFile;
    fileOf.set(id, rel);
    return rel;
  };
  for (const el of elements) part(el && typeof el.id === 'string' ? fileFor(el.id) : L.defaultFile).elements.push(el);

  const ids = relationshipIds(raw);
  for (const r of model?.relationships ?? []) {
    let rel = L.split ? origins?.relationships.get(ids.get(r)!) : L.model;
    // A new relationship goes with the side that depends on it (the consumer of a serving), like a C4 "uses".
    const owner = r && typeof r === 'object' ? (c4Orientation(r as ModelRelationship)?.from ?? r.from) : undefined;
    if (!rel) rel = rootOf.has(owner!) ? fileFor(rootOf.get(owner!)!) : L.defaultFile;
    part(rel).relationships.push(r);
  }

  const files = new Map<string, string>();
  files.set(MANIFEST, json({ ...top, ...(outputs !== undefined ? { outputs } : {}), ...(store ? { store } : {}), ...(layout ? { layout } : {}) }));
  for (const [rel, content] of parts) files.set(rel, json(content));
  if (views !== undefined) files.set('views.json', json(views));
  if (changelog !== undefined) files.set('changelog.json', json(changelog));
  for (const [rel, text] of noteFiles(dir, notes)) files.set(rel, text);
  return files;
}

export function saveFolder(dir: string, raw: RawModel, opts: JsonContext & { notes?: Notes } = {}): void {
  for (const [rel, text] of folderContents(dir, raw, opts)) writeIfChanged(join(dir, rel), text);
}

/** The json connector: model.json (or model/*.json) next to the manifest, views, changelog and notes. */
export function jsonConnector(locator: Locator, describe: string): Connector<ApplyResult> {
  const dir = locator.path;
  const load = (opts?: ReadOptions) => (existsSync(join(dir, MANIFEST)) ? toBase(loadFolder(dir, opts)) : null);
  return fileConnector({
    kind: 'json', dir, locator, describe, load, versioning: 'base',
    contents: (next, cur) => folderContents(dir, next.raw, { notes: next.notes, ...cur?.ctx }),
  });
}

const toBase = ({ raw, notes, origins, layout, store, outputs }: JsonBase): FolderBase<JsonContext> => ({ raw, notes, ctx: { origins, layout, store, outputs } });
