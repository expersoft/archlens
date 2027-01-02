// Base as an Obsidian/gbrain vault: manifest, views, changelog and notes as in the json connector, and one page per
// element in a folder named after its ArchiMate type (<type>/<id>.md). Files outside the type folders are never read nor
// removed; the text people write after the archlens block of a page is the node's documentation (read().docs, op putDoc):
// kept as is by every other write, in notes/removidos/ once its element goes.
import { existsSync, readFileSync, readdirSync, statSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { ELEMENT_TYPES } from '../registry.ts';
import { sortParentsFirst, isCanonicalFormat, FORMAT } from '../canonical.ts';
import { storeError } from './errors.ts';
import { MANIFEST, parseJson, requireObject, noteFiles } from './folder.ts';
import { NOTE_NAMES } from '../doc.ts';
import { docOfUserText, userTextOfDoc } from '../node-doc.ts';
import { renderPage, pagePath, BEGIN, END } from './markdown-page.ts';
import { gbrainPack, PACK_FILE } from './gbrain-pack.ts';
import { fileConnector } from './contract.ts';
import { pageCache } from './page-cache.ts';
import { touchedPages } from './touched.ts';
import { relationshipIds } from '../merge.ts';
import type { ElementType } from '../registry.ts';
import type { RawElement, RawModel, RawRelationship } from '../formats.ts';
import type { Notes } from '../doc.ts';
import type { Docs } from '../node-doc.ts';
import type { FileChanges } from './atomic.ts';
import type { PageCache } from './page-cache.ts';
import type { ApplyResult, Connector, FolderBase, Locator, ReadOptions, VaultPages } from './contract.ts';
import type { AppliedOps, StoredRelationship, StoreOp } from './ops.ts';

/** Relative path → text. */
export type FileMap = Map<string, string>;
/** A base as a vault gives it, with the text people wrote in its pages. */
/** `stray`: some page holds a relationship that leaves another element (written by hand): writing one page is not enough to move it. */
export type VaultBase = FolderBase<{ pages: VaultPages; outputs?: unknown; stray?: true }> & { notes: Notes; docs: Docs };
/** What the vault files are made from. */
interface VaultContent { raw: RawModel; notes?: Notes; docChanges?: Docs }
/** The base there before: only its pages and the `outputs` of its folder are read. */
type PriorPages = { ctx: { pages: VaultPages; outputs?: unknown } } | null | undefined;
interface VaultOptions {
  exists?: (rel: string) => boolean; read?: (rel: string) => string | undefined;
  linkPrefix?: string; extraTags?: string[]; gbrain?: boolean; only?: Set<string>;
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
// A file name, and a wikilink target: no "[", "]" or "|" (link syntax) nor "#" or "^" (heading and block anchors).
const FILE_SAFE = /^[^/\\:*?"<>|\0[\]#^]+$/;
// Where the human text of the page of a removed element goes (never read as base content nor removed).
export const REMOVED = 'notes/removidos/';
export const LINT_FILE = '.markdownlint.json';
const typeFolders = (dir: string) => readdirSync(dir).filter(n => ELEMENT_TYPES[n as ElementType] && statSync(join(dir, n)).isDirectory()).sort();

/** `pages`: the pages parsed before; what comes from them is shared with the next readings. */
type VaultReadOptions = ReadOptions & { pages?: PageCache };

/** Reads the vault from `dir` into a file map (the files of the format only) and parses it. */
export function readVault(dir: string, { anyFormat = false, pages }: VaultReadOptions = {}): VaultBase {
  const files: FileMap = new Map();
  const take = (rel: string) => { if (existsSync(join(dir, rel))) files.set(rel, readFileSync(join(dir, rel), 'utf8')); };
  take(MANIFEST); // a missing manifest is reported by the parse, as an unreadable JSON
  take('views.json');
  take('changelog.json');
  for (const name of NOTE_NAMES) take(`notes/${name}.md`);
  if (existsSync(join(dir, MANIFEST))) {
    for (const type of typeFolders(dir)) for (const file of readdirSync(join(dir, type)).filter(f => f.endsWith('.md'))) take(`${type}/${file}`);
  }
  return readVaultFiles(files, { anyFormat, where: dir, pages });
}

/** The vault in a file map (relative path → text): what readVault reads, without the file system. */
export function readVaultFiles(files: FileMap, { anyFormat = false, where = '', pages: known = pageCache() }: VaultReadOptions & { where?: string } = {}): VaultBase {
  const at = (rel: string) => (where ? join(where, rel) : rel);
  const json = (rel: string) => {
    if (!files.has(rel)) throw storeError('E_STORE_JSON', `${at(rel)}: JSON inválido: arquivo ausente`, { file: at(rel) });
    return parseJson(files.get(rel)!, at(rel));
  };
  const { store, layout, outputs, ...top } = requireObject(json(MANIFEST), at(MANIFEST)) as Omit<RawModel, 'model'>;
  if (!anyFormat && !isCanonicalFormat(top.archlens)) {
    throw storeError('E_STORE_FORMAT', `${where || 'a base'} está no formato ${top.archlens ?? '1.x'}; o archlens lê só o formato ${FORMAT}`);
  }
  const pages: VaultPages = new Map();
  const elements: RawElement[] = [];
  const outgoing = new Map<string, StoredRelationship[]>();
  const rels = [...files.keys()].filter(r => /^[^/]+\/[^/]+\.md$/.test(r) && ELEMENT_TYPES[r.split('/')[0] as ElementType]).sort();
  for (const rel of rels) {
    const [type, file] = rel.split('/');
    const { element, relationships, userText } = known.page(rel, files.get(rel)!);
    if (element.type !== type || `${element.id}.md` !== file) {
      throw storeError('E_STORE_MD_PATH', `${rel}: o elemento "${element.id}" (${element.type}) deveria estar em ${pagePath(element)}`, { file: rel });
    }
    if (pages.has(element.id)) throw storeError('E_STORE_DUP_ID', `elemento "${element.id}" aparece em ${pages.get(element.id)!.rel} e em ${rel}`);
    pages.set(element.id, { rel, userText, name: element.name });
    elements.push(element);
    outgoing.set(element.id, relationships);
  }
  known.keep(new Set(rels));
  const ordered = sortParentsFirst(elements.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  const raw: RawModel = { ...top, model: { elements: ordered, relationships: ordered.flatMap(e => outgoing.get(e.id)!) } };
  if (files.has('views.json')) raw.views = json('views.json') as RawModel['views'];
  if (files.has('changelog.json')) raw.changelog = json('changelog.json') as RawModel['changelog'];
  const notes: Notes = {};
  for (const name of NOTE_NAMES) if (files.has(`notes/${name}.md`)) notes[name] = files.get(`notes/${name}.md`)!.replace(/\n$/, '');
  const stray = [...outgoing].some(([id, list]) => list.some(r => r.from !== id));
  const docs = Object.fromEntries([...pages].map(([id, p]) => [id, docOfUserText(p.userText)]).filter(([, text]) => text));
  return { raw, notes, docs, ctx: { pages, outputs, ...(stray ? { stray } : {}) } };
}

/** The pages to make when `ops` takes `cur` to `next` (see vaultFiles, `only`): the ones they touch, or every one when that cannot be told. */
export const pagesToMake = (cur: { raw: RawModel; ctx: { stray?: true } } | null, next: AppliedOps, ops: StoreOp[]): Set<string> | undefined => (!cur || (cur.ctx.stray && ops.length) ? undefined : touchedPages(cur.raw, next.raw, ops));

/** The files of the vault for `raw`, from the file system of `dir`; see vaultFiles. */
export function vaultContents(dir: string, base: VaultContent, cur: PriorPages, only?: Set<string>): FileChanges {
  const read = (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : undefined);
  return vaultFiles(base, cur, { exists: rel => existsSync(join(dir, rel)), read, only });
}

/** Refuses elements that cannot have a page of their own: an id that is no file name, two that are the same file, a description that would break the page. */
export function assertPages(els: RawElement[]): void {
  const byPath = new Map<string, string>(); // lower-cased page path → id: one file on a case-insensitive file system
  for (const el of els) {
    if (!FILE_SAFE.test(el.id) || !ELEMENT_TYPES[el.type]) throw storeError('E_STORE_MD_ID', `"${el.id}" (${el.type}) não pode virar o arquivo ${pagePath(el)}`);
    const key = pagePath(el).toLowerCase();
    if (byPath.has(key) && byPath.get(key) !== el.id) {
      throw storeError('E_STORE_MD_ID', `"${byPath.get(key)}" e "${el.id}" (${el.type}) só diferem em maiúsculas e minúsculas: seriam o mesmo arquivo ${pagePath(el)} em sistemas que não distinguem`);
    }
    byPath.set(key, el.id);
    if (typeof el.description === 'string' && (el.description.includes(BEGIN) || el.description.includes(END))) {
      throw storeError('E_STORE_MD', `a descrição de "${el.id}" contém o marcador ${el.description.includes(BEGIN) ? BEGIN : END}, que delimita o bloco do archlens na página`);
    }
  }
}

/**
 * Every file of the vault for `raw` (relative path → text, null for a page that goes). Pure: `exists(rel)` and
 * `read(rel)` stand for the files already there (the lint config, the notes, the file of removed text).
 * `docChanges` (id → text, see applyOps) replaces the text people wrote in those pages; every other page keeps its own.
 * `only`: the elements to make the page of (every one when absent); what is refused is looked for in all of them.
 * `linkPrefix`, `extraTags` and `gbrain` shape the pages for another layout (see gbrain-layout.ts).
 */
export function vaultFiles({ raw, notes, docChanges = {} }: VaultContent, cur: PriorPages, { exists, read = () => undefined, linkPrefix = '', extraTags = [], gbrain = false, only }: VaultOptions = {}): FileChanges {
  exists ??= rel => read(rel) !== undefined;
  const { model, views, changelog, ...top } = raw;
  const outputs = cur?.ctx.outputs;
  const files: FileChanges = new Map<string, string | null>([[MANIFEST, json({ ...top, ...(outputs !== undefined ? { outputs } : {}), store: { kind: 'markdown' } })]]);
  if (views !== undefined) files.set('views.json', json(views));
  if (changelog !== undefined) files.set('changelog.json', json(changelog));
  for (const [rel, text] of noteFiles(null, notes, read)) files.set(rel, text);
  // The frontmatter title is the page name, the "# Name" heading is for readers: markdownlint must not count two H1.
  // Written once; a config the people of the vault adjusted stays.
  if (!exists(LINT_FILE)) files.set(LINT_FILE, json({ MD025: { front_matter_title: '' } }));
  const els = (model?.elements ?? []).filter(e => e && typeof e.id === 'string');
  const byId = new Map(els.map(e => [e.id, e]));
  const info = (id: string) => { const e = byId.get(id); return e && { type: e.type, name: e.name }; };
  const outgoing = new Map(els.map((e): [string, RawRelationship[]] => [e.id, []]));
  const ids = relationshipIds(raw); // a page always names its relationships, so what is written reads back
  for (const r of model?.relationships ?? []) {
    if (!outgoing.has(r?.from)) throw storeError('E_STORE_MD_REL', `a relação ${r?.id ?? `${r?.from} → ${r?.to}`} sai de "${r?.from}", que não é um elemento da base`);
    outgoing.get(r.from)!.push(r.id == null && ids.has(r) ? { ...r, id: ids.get(r) } : r);
  }
  const children = new Map<string, string[]>();
  for (const e of els) if (e.parent != null && byId.has(e.parent)) children.set(e.parent, [...(children.get(e.parent) ?? []), e.id]);
  for (const list of children.values()) list.sort(); // by id, as the vault reads them back: same base, same bytes
  const old: VaultPages = cur?.ctx.pages ?? new Map();
  assertPages(els);
  for (const el of els) {
    if (only && !only.has(el.id)) continue;
    const userText = Object.hasOwn(docChanges, el.id) ? userTextOfDoc(docChanges[el.id]) : old.get(el.id)?.userText;
    files.set(pagePath(el), renderPage(el, { outgoing: outgoing.get(el.id) as StoredRelationship[], children: children.get(el.id) ?? [], info, userText, linkPrefix, extraTags, gbrain }));
  }
  const kept = new Set(els.map(pagePath));
  for (const { rel } of old.values()) if (!kept.has(rel)) files.set(rel, null);
  // The page of a removed element goes; what people wrote in it is kept (a retyped element carries it to its new page).
  for (const [id, { rel, userText, name }] of old) {
    if (byId.has(id) || !userText?.trim()) continue;
    const keep = `${REMOVED}${rel}`;
    const label = String(name ?? id).replace(/\s+/g, ' ').trim();
    // One H1 per file; each removal is a section of its own (markdownlint MD022/MD025).
    const before = exists(keep) ? `${read(keep)!.replace(/\n*$/, '')}\n\n` : `# ${label} ("${id}")\n\n`;
    files.set(keep, `${before}## ${label} ("${id}"): elemento removido da base; texto escrito em ${rel}\n\n${userText.replace(/^\n+/, '').replace(/\n*$/, '')}\n`);
  }
  files.set(PACK_FILE, gbrainPack(raw));
  return files;
}

/** Type folders this apply emptied go away (one with files the base does not own, or made by a person, stays). */
function removeEmptiedFolders(dir: string, folders: Iterable<string>): void {
  for (const type of folders) {
    const d = join(dir, type);
    if (existsSync(d) && statSync(d).isDirectory() && !readdirSync(d).length) rmdirSync(d);
  }
}

export function markdownConnector(locator: Locator, describe: string, { pages = pageCache() }: { pages?: PageCache } = {}): Connector<ApplyResult> {
  const dir = locator.path;
  let emptied = new Set<string>();
  let preserved: string[] = [];
  return fileConnector({
    kind: 'markdown', dir, locator, describe, versioning: 'object', generated: [PACK_FILE], docs: true, shared: true, // a page per element: its relationships live in it
    load: opts => (existsSync(join(dir, MANIFEST)) ? readVault(dir, { ...opts, pages }) : null),
    contents: (next, cur, ops) => {
      const files = vaultContents(dir, next, cur, pagesToMake(cur, next, ops));
      // The folders of the pages this apply deletes or moves away: the only ones it may remove once emptied.
      emptied = new Set([...files].filter(([rel, text]) => text === null && ELEMENT_TYPES[rel.split('/')[0] as ElementType]).map(([rel]) => rel.split('/')[0]));
      preserved = [...files.keys()].filter(rel => rel.startsWith(REMOVED));
      return files;
    },
    after: () => removeEmptiedFolders(dir, emptied),
    preserved: () => preserved,
  });
}
