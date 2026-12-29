// The layout of the base in the gbrain, under a prefix, as pure functions over file maps (relative path → text):
// toGbrainFiles turns the vault of the markdown connector into it, fromGbrainFiles turns it back. Element pages keep the
// vault format (wikilinks prefixed, plus the common tag); manifest, views and changelog are pages holding their JSON in an
// archlens-json block with a readable summary around it; notes are pages with the note text as body. readGbrainFiles and
// gbrainChanges read and write that layout without going through the vault, one reading of each page and only the pages a change touches.
import { parse as parseYaml } from '../../vendor/yaml/index.js';
import { isDeepStrictEqual } from 'node:util';
import { ELEMENT_TYPES } from '../registry.ts';
import { storeError } from './errors.ts';
import { MANIFEST, parseJson } from './folder.ts';
import { NOTE_NAMES } from '../doc.ts';
import { assertPages, pagesToMake, readVaultFiles, vaultFiles, REMOVED } from './markdown.ts';
import { link, pagePath, parsePage, yamlText } from './markdown-page.ts';
import { pageCache } from './page-cache.ts';
import { applyOps } from './ops.ts';
import { gbrainPack, PACK_FILE } from './gbrain-pack.ts';
import { authorName } from '../author.ts';
import type { ElementType } from '../registry.ts';
import type { NoteName } from '../doc.ts';
import type { RawModel } from '../formats.ts';
import type { FileMap, VaultBase } from './markdown.ts';
import type { ParsedPage } from './markdown-page.ts';
import type { PageCache } from './page-cache.ts';
import type { AppliedOps, StoreOp } from './ops.ts';
import type { FileChanges } from './atomic.ts';
import type { Carry } from './gbrain-git.ts';

type Frontmatter = Record<string, unknown>;

export const COMMON_TAG = 'archlens';
// Frontmatter keys gbrain stamps into the pages it keeps (src/core/utils.ts HASH_EPHEMERAL_FRONTMATTER_KEYS, the
// gate-owned keys of src/core/write-gate.ts, the extract-atoms markers, the slug stamp, and the provenance every
// put_page stamps: src/core/persistence/page-prepare.ts putProvenance): never base content. They are dropped when a
// page is read, and an element field with one of these names is refused.
export const GBRAIN_FRONTMATTER_KEYS = ['slug', 'captured_at', 'ingested_at', 'quarantine', 'quarantine_override', 'content_flag', 'embed_skip',
  'atoms_scan_hash', 'atoms_fail_hash', 'atoms_fail_count', 'trust_tier', 'source_kind', 'ingested_via'];
// gbrain's explicit timeline sentinel (src/core/markdown.ts splitBody). Every page ends with it, so gbrain never moves a
// "## Timeline" / "## History" section of dated bullets (from a description or people's text) out of its place.
export const TIMELINE_SENTINEL = '<!-- timeline -->';
const SEAL = `\n${TIMELINE_SENTINEL}\n`;
const seal = (text: string) => `${text}${text.endsWith('\n') ? '' : '\n'}${SEAL}`;
/** The page without the sentinel that ends it (only there: one inside the page is people's text). */
export const unseal = (text: string): string => (text.endsWith(`\n${SEAL}`) ? text.slice(0, -SEAL.length) : text);
// File names the gbrain keeps for itself (compared in lower case, without extension).
const RESERVED = new Set(['readme', 'index', 'schema', 'log', 'resolver']);
const FENCE = '```archlens-json\n';
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const display = (s: unknown) => String(s).replace(/[[\]|\n\r]/g, ' ').replace(/\s+/g, ' ').trim();
const norm = (prefix: string | undefined) => String(prefix ?? '').replace(/^\/+|\/+$/g, '');

/** Port of gbrain's slugifySegment (src/core/sync.ts): accents out, lower case, only letters, digits, ._- and CJK. */
export function gbrainSlug(segment: string): string {
  return String(segment)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9._\s\-\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Refuses what the gbrain would file under another name (ids that are not slugs) or keep for itself (reserved names). */
export function assertGbrainIds(raw: RawModel): void {
  const ids = [
    ...(raw.model?.elements ?? []).map(e => e?.id),
    ...(raw.views || []).map(v => v?.key),
  ].filter(id => typeof id === 'string');
  const reserved = ids.filter(id => RESERVED.has(id.toLowerCase()));
  if (reserved.length) {
    throw storeError('E_STORE_GBRAIN_RESERVED', `${reserved.map(i => `"${i}"`).join(', ')}: nome reservado do gbrain (${[...RESERVED].join(', ')}); renomeie o id`, { ids: reserved });
  }
  const stamped = (raw.model?.elements ?? []).filter(e => e && GBRAIN_FRONTMATTER_KEYS.some(k => Object.hasOwn(e, k)));
  if (stamped.length) {
    const names = stamped.map(e => `"${e.id}" (${GBRAIN_FRONTMATTER_KEYS.filter(k => Object.hasOwn(e, k)).join(', ')})`);
    throw storeError('E_STORE_GBRAIN_RESERVED', `campo(s) reservado(s) do gbrain em ${names.join(', ')}: o gbrain grava esses campos no cabeçalho da página por conta própria; renomeie o campo`, { ids: stamped.map(e => e.id) });
  }
  const bad = ids.filter(id => gbrainSlug(id) !== id);
  if (bad.length) {
    throw storeError('E_STORE_GBRAIN_SLUG', `ids que o gbrain gravaria com outro nome (só letras minúsculas sem acentos, dígitos, ".", "_" e "-", ou letras CJK; sem espaços): ${bad.map(i => `"${i}"`).join(', ')}`, { ids: bad });
  }
}

const frontmatter = (fm: Frontmatter) => `---\n${yamlText(fm, { gbrain: true })}---\n`;
// "`" is written as \u0060 so the block never holds a fence of its own; JSON reads it back the same.
const block = (value: unknown) => `${FENCE}${JSON.stringify(value, null, 2).replace(/`/g, '\\u0060')}\n\`\`\`\n`;
const readBlock = (text: string, rel: string) => {
  const at = text.lastIndexOf(FENCE);
  const end = at < 0 ? -1 : text.indexOf('\n```', at + FENCE.length);
  if (end < 0) throw storeError('E_STORE_MD', `${rel}: falta o bloco \`\`\`archlens-json`, { file: rel });
  return parseJson(text.slice(at + FENCE.length, end), rel);
};
const readFrontmatter = (text: string, rel: string) => {
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) throw storeError('E_STORE_MD', `${rel}: falta o frontmatter (--- … ---) no início do arquivo`, { file: rel });
  let fm: unknown;
  try { fm = parseYaml(m[1] ?? ''); } catch (e) {
    throw storeError('E_STORE_MD', `${rel}: YAML inválido no frontmatter: ${(e as Error).message}`, { file: rel });
  }
  return { fm: (fm ?? {}) as Frontmatter, body: text.slice(m[0].length) };
};
const page = (type: string, title: string, extra: Frontmatter, summary: string, value: unknown) => `${frontmatter({ type, title, ...extra, tags: [COMMON_TAG] })}# ${display(title)}\n\n${summary}${block(value)}`;

const isElementPage = (rel: string) => /^[^/]+\/[^/]+\.md$/.test(rel) && !!ELEMENT_TYPES[rel.split('/')[0] as ElementType];
const isViewPage = (rel: string) => /^views\/[^/]+\.md$/.test(rel);
const isKept = (rel: string) => (rel.startsWith(REMOVED) && rel.endsWith('.md')) || (/^notes\/[^/]+\.md$/.test(rel) && NOTE_NAMES.includes(rel.slice(6, -3) as NoteName));
/** How vaultFiles writes the element pages of this layout: prefixed wikilinks and the common tag. */
const shape = (p: string) => ({ linkPrefix: p ? `${p}/` : '', extraTags: [COMMON_TAG], gbrain: true });
/** The page of a note, or of the text of a removed element, that the vault keeps in `rel`. */
const notePage = (rel: string, text: string) => `${frontmatter({ type: 'archlens-note', title: rel.startsWith(REMOVED) ? rel.slice(REMOVED.length, -3) : rel.slice(6, -3), tags: [COMMON_TAG] })}${text}`;

/** What the layout says of the base besides its element pages and notes: manifest, views, history and the pack (path without the prefix → text). */
function basePages(raw: RawModel, p: string): FileMap {
  const out: FileMap = new Map();
  const { model, views, changelog, ...top } = raw;
  const info = (() => { const m = new Map((model.elements ?? []).map(e => [e.id, e])); return (id: string) => m.get(id); })();
  const cite = (ids: string[]) => ids.map(id => link(id, info, p ? `${p}/` : '')).join(', ');
  out.set('manifest.md', page('archlens-manifest', top.name ?? 'Arquitetura', {}, `${top.description ? `${top.description}\n\n` : ''}Manifesto da base de arquitetura mantida pelo archlens (formato ${top.archlens}).\n\n`, top)); // no "store": where it lives is not the manifest's to say here
  (views ?? []).forEach((v, i) => {
    const scope = Object.entries(v).filter(([k, x]) => !['key', 'title', 'notation', 'description'].includes(k) && (typeof x === 'string' || typeof x === 'number'));
    const summary = `Visão ${v.notation ?? ''}${scope.length ? ` (${scope.map(([k, x]) => `${k}: ${x}`).join(', ')})` : ''}.\n\n${v.description ? `${v.description}\n\n` : ''}`;
    out.set(`views/${v.key}.md`, page('archlens-view', v.title ?? v.key, { key: v.key, position: i }, summary, v));
  });
  if (changelog !== undefined) {
    const lines = changelog.map(r => {
      const parts = ([['adicionados', r.added], ['alterados', r.changed], ['removidos', r.removed]] as [string, string[] | undefined][])
        .map(([label, ids]) => (Array.isArray(ids) && ids.length ? `${label}: ${cite(ids)}` : null)).filter(Boolean);
      const author = display(authorName(r.author) ?? '');
      return `- **${display(r.id)}** (${display(r.date ?? '')}): ${display(r.summary ?? '')}${author ? ` — por ${author}` : ''}${parts.length ? ` — ${parts.join('; ')}` : ''}`;
    });
    out.set('changelog.md', page('archlens-changelog', 'Histórico', {}, lines.length ? `${lines.join('\n')}\n\n` : '', changelog));
  }
  for (const [rel, text] of out) out.set(rel, seal(text));
  out.set(PACK_FILE, gbrainPack(raw, { prefix: p, gbrain: true }));
  return out;
}

/** The vault (markdown connector format) as the files of the gbrain, under `prefix`. */
export function toGbrainFiles(vault: FileMap, { prefix }: { prefix?: string } = {}): FileMap {
  const p = norm(prefix);
  const { raw, ctx } = readVaultFiles(vault, { anyFormat: true });
  const out: FileMap = new Map();
  // Element pages: rendered again in the shape of this layout; what people wrote after the block stays.
  for (const [rel, text] of vaultFiles({ raw, notes: {} }, { ctx }, { exists: () => true, ...shape(p) })) if (isElementPage(rel)) out.set(rel, seal(text!));
  for (const [rel, text] of basePages(raw, p)) out.set(rel, text);
  // The text of removed elements (kept by the vault in notes/removidos/) travels as note pages too.
  for (const [rel, text] of vault) if (isKept(rel) && text != null) out.set(rel, seal(notePage(rel, text)));
  return p ? new Map([...out].map(([rel, text]) => [`${p}/${rel}`, text])) : out;
}

/** An element page without the frontmatter keys gbrain stamped (the text as it is when there are none). */
export function withoutGbrainKeys(text: string, rel: string): string {
  const { fm, body } = readFrontmatter(text, rel);
  if (!fm || typeof fm !== 'object' || !GBRAIN_FRONTMATTER_KEYS.some(k => Object.hasOwn(fm, k))) return text;
  for (const k of GBRAIN_FRONTMATTER_KEYS) delete fm[k];
  return `${frontmatter(fm)}${body}`;
}

/** The pages under the prefix as the files of a vault; `element` gives the text of an element page. */
function vaultOf(files: FileMap, p: string, element: (text: string, rel: string) => string): FileMap {
  const under = p ? `${p}/` : '';
  const flat: FileMap = new Map();
  const viewPages: { position: unknown; key: string; view: unknown }[] = [];
  for (const [path, sealed] of files) {
    if (!path.startsWith(under) || sealed == null) continue; // outside the prefix
    const rel = path.slice(under.length);
    if (isElementPage(rel)) { flat.set(rel, element(sealed, rel)); continue; }
    const text = unseal(sealed);
    if (rel === 'manifest.md') {
      const { outputs: _local, ...manifest } = readBlock(text, rel) as Record<string, unknown>; // a 0.x convert leaves it here; it is of each folder
      flat.set(MANIFEST, json(manifest));
    }
    else if (rel === 'changelog.md') flat.set('changelog.json', json(readBlock(text, rel)));
    else if (isViewPage(rel)) viewPages.push({ position: readFrontmatter(text, rel).fm.position, key: rel.slice(6, -3), view: readBlock(text, rel) });
    else if (isKept(rel)) flat.set(rel, readFrontmatter(text, rel).body);
  }
  if (viewPages.length) {
    const pos = (v: { position: unknown }) => (Number.isInteger(v.position) ? v.position as number : Infinity);
    viewPages.sort((a, b) => pos(a) - pos(b) || (a.key < b.key ? -1 : 1));
    flat.set('views.json', json(viewPages.map(v => v.view)));
  }
  return flat;
}

/** The inverse: the vault from the files of the gbrain under `prefix` (anything outside it, or foreign inside, is ignored). */
export function fromGbrainFiles(files: FileMap, { prefix, anyFormat = false }: { prefix?: string; anyFormat?: boolean } = {}): FileMap {
  const flat = vaultOf(files, norm(prefix), (text, rel) => withoutGbrainKeys(unseal(text), rel));
  const { raw, notes, ctx } = readVaultFiles(flat, { anyFormat });
  const out = vaultFiles({ raw, notes }, { ctx }, { read: rel => flat.get(rel) });
  for (const [rel, text] of flat) if (rel.startsWith(REMOVED) && !out.has(rel)) out.set(rel, text);
  return out as FileMap; // every page of the files is in the base: none is null
}

/** An element page of this layout, without the sentinel that ends it nor the keys gbrain stamped: what a PageCache of it parses with. */
export const parseGbrainPage = (text: string, rel: string): ParsedPage => parsePage(unseal(text), rel, { drop: GBRAIN_FRONTMATTER_KEYS });

/** The base in the gbrain, with the text of its notes and of removed elements as a vault keeps them (`kept`: notes/… → text). */
export function readGbrainFiles(files: FileMap, { prefix, pages = pageCache(parseGbrainPage) }: { prefix?: string; pages?: PageCache } = {}): { base: VaultBase; kept: FileMap } {
  const flat = vaultOf(files, norm(prefix), text => text);
  const base = readVaultFiles(flat, { pages });
  assertPages(base.raw.model.elements);
  return { base, kept: new Map([...flat].filter(([rel]) => isKept(rel))) };
}

const positionOf = (text: string, rel: string) => readFrontmatter(unseal(text), rel).fm.position;

/**
 * What to write under the prefix when `ops` takes `cur` to `next` (path → text, null to delete): the pages the change touches
 * and, of the rest, what is not the same before and after; a page as someone left it stays when nothing in it changes.
 * `preserved`: the files (without the prefix) with the text people wrote in pages that go. `cur.base` null: everything is written;
 * `carry` then brings the text people wrote in another vault.
 */
export function gbrainChanges(cur: { files: FileMap; base: VaultBase | null; kept: FileMap }, next: AppliedOps, ops: StoreOp[], { prefix, carry }: { prefix?: string; carry?: Carry } = {}): { out: FileChanges; preserved: string[] } {
  const p = norm(prefix);
  const at = (rel: string) => (p ? `${p}/${rel}` : rel);
  const kept = cur.base ? cur.kept : (carry?.removed ?? new Map<string, string>());
  const only = pagesToMake(cur.base, next, ops);
  const pages: FileMap = new Map(); // what the layout has for `next`, but the pages `ops` cannot change
  const notes: FileMap = cur.base ? new Map() : new Map(kept);
  const preserved: string[] = [];
  for (const [rel, text] of vaultFiles(next, cur.base ?? carry?.base ?? null, { read: rel => kept.get(rel), only, ...shape(p) })) {
    if (text === null) continue;
    if (isElementPage(rel)) pages.set(rel, seal(text));
    else if (isKept(rel) && !(cur.base && kept.get(rel) === text)) notes.set(rel, text);
    if (rel.startsWith(REMOVED)) preserved.push(rel);
  }
  const before = cur.base ? basePages(applyOps(cur.base, []).raw, p) : new Map<string, string>();
  const after = basePages(next.raw, p);
  // A view that comes or goes moves the others: a page whose position, as someone left it, is not its place is written too.
  const keysOf = (views: RawModel['views']) => (views ?? []).map(v => v.key);
  const moved = !isDeepStrictEqual(keysOf(cur.base?.raw.views), keysOf(next.raw.views));
  const misplaced = (rel: string, text: string) => moved && isViewPage(rel) && positionOf(cur.files.get(at(rel))!, rel) !== positionOf(text, rel);
  for (const [rel, text] of after) {
    const same = before.get(rel) === text && cur.files.has(at(rel));
    if (!same || rel === PACK_FILE || misplaced(rel, text)) pages.set(rel, text); // the pack is all generated: a damaged one is made again
  }
  for (const [rel, text] of notes) pages.set(rel, seal(notePage(rel, text)));
  const out: FileChanges = new Map();
  for (const [rel, text] of pages) if (cur.files.get(at(rel)) !== text) out.set(at(rel), text);
  // Element and view pages that are no longer in the base go; anything else under the prefix stays.
  const elements = new Set((next.raw.model.elements ?? []).map(pagePath));
  for (const path of cur.files.keys()) {
    const rel = p ? path.slice(p.length + 1) : path;
    if ((isElementPage(rel) && !elements.has(rel)) || (isViewPage(rel) && !after.has(rel))) out.set(path, null);
  }
  return { out, preserved };
}
