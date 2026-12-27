// The gbrain connector in MCP mode. The CLI cannot call the MCP server (its credentials live in the user's agent), so it
// keeps a mirror of the base in <base>/.archlens/mirror/ (the pages of gbrain-layout.ts under the prefix, as archlens
// writes them; revisions.json, slug → gbrain revision; sync.json, the updated_at of each page as last listed: a page listed with another one is fetched again) and trades files with the agent: a
// request lists the exact tool calls to make, the response holds the raw result of each call, in order. plan, show and
// query read the mirror; the version of an object is the gbrain revision of its page. apply builds the exact write calls
// (see the apply section below) and keeps a journal of them in <base>/.archlens/applies/<id>.json.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { parse as parseYaml, stringify as stringifyYaml } from '../../vendor/yaml/index.js';
import { canonicalJson } from '../merge.ts';
import { docOf } from '../node-doc.ts';
import { ELEMENT_TYPES } from '../registry.ts';
import { applyOps, contentVersion, relationshipsById } from './ops.ts';
import { writeSetOf, checkExpect } from './versions.ts';
import { conflictError, objectConflictError, appendedEntry } from './contract.ts';
import { changedSince, storedSnapshot } from './snapshot.ts';
import { writeFilesAtomically } from './atomic.ts';
import { storeError } from './errors.ts';
import { readVaultFiles, vaultFiles } from './markdown.ts';
import { toGbrainFiles, fromGbrainFiles, assertGbrainIds, unseal, COMMON_TAG, GBRAIN_FRONTMATTER_KEYS } from './gbrain-layout.ts';
import { prefixOf } from './gbrain-git.ts';
import type { StoredSnapshot } from './snapshot.ts';
import type { ElementType } from '../registry.ts';
import type { NoteName } from '../doc.ts';
import type { RawChangelogEntry } from '../formats.ts';
import type { MaybeEmpty, Snapshot, StoreOp } from './ops.ts';
import type { ApplyOptions, ApplyResult, Connector, Locator, ObjectConflict } from './contract.ts';
import type { FileChanges } from './atomic.ts';
import type { McpStore } from './config.ts';
import type { FileMap, VaultBase } from './markdown.ts';
import type { Carry, VaultView } from './gbrain-git.ts';

// ---- what goes to the agent ----
interface CallArguments {
  slug?: string; request_id?: string; expected_revision?: string; tag?: string; source_id?: string;
  pages?: { slug: string; content: string; expected_revision?: string }[]; [k: string]: unknown;
}
export interface ToolCall { tool: string; arguments: CallArguments }
/** A call as the journal keeps it while in flight: with the pages it writes or reads, in the order of its receipt. */
interface SlugCall extends ToolCall { slugs: string[] }
/** The request file: the exact calls the agent makes. */
export interface RemoteRequest { 'archlens-remote': string; id: string; step: string; calls: ToolCall[] }

// ---- what comes back: written by the agent, so every field is checked before it is used ----
/** A response file as read. */
export interface RemoteResponse { 'archlens-remote'?: unknown; request?: unknown; results?: unknown }
/** A tool's result out of its envelope: `value` is as gbrain sent it, `error` its text when the tool failed. */
interface ToolResult { error?: string; value?: unknown }
/** The MCP envelope a result may come in, unchecked. */
interface ToolEnvelope { content?: unknown; isError?: unknown; structuredContent?: unknown }
type ContentBlock = { type?: unknown; text?: unknown };
/** The results of whoami and request_tools, unchecked. */
type Identity = Record<string, unknown>;
interface Surface { surface?: unknown; reason?: unknown }
/** A get_page result whose slug, content and revision were checked (pageOfResult). */
interface RemotePage { slug: string; content: string; revision: string; source_id?: unknown; deleted_at?: unknown }
/** A list_pages row whose slug and updated_at_iso were checked (rowsOf). */
interface PageRow { slug: string; updated_at_iso: string; deleted_at?: unknown }
/** The receipt of a write, unchecked. */
interface Receipt {
  slug?: unknown; request_id?: unknown; state?: unknown; revision?: unknown;
  pages?: unknown; batch_request_id?: unknown; client_request_id?: unknown;
}
/** A page of a put_pages receipt, unchecked (current_revision goes to the journal as it came, only to be shown). */
interface BatchEntry { slug?: unknown; state?: unknown; revision?: unknown; duplicate_of?: unknown; error?: { error?: unknown; code?: unknown; current_revision?: unknown } }

// ---- the journal of an apply ----
type PageState = 'requested' | 'pending' | 'unsent' | 'committed' | 'revision_conflict' | 'failed' | 'reread';
/** One page to write: `expected` guards it (null: create only). `slug` is there while its call is made, and stays after a retry. */
interface PageWrite {
  slug?: string; op: 'put' | 'delete' | 'restore'; content?: string | null; expected?: string | null;
  state?: PageState; request_id?: string; revision?: string | null; current?: string | null; duplicateOf?: string;
}
type PageItem = PageWrite & { slug: string };
type JournalPages = Record<string, PageWrite>;
interface TagOp { tag: string; op: 'remove' | 'add' }
interface TagQueue {
  queue: TagOp[]; done: TagOp[]; state: PageState | 'waiting' | 'done'; request_id?: string; call?: ToolCall; current?: string | null;
}
type TagQueues = Record<string, TagQueue>;
export type JournalState = 'requested' | 'partial' | 'committed' | 'undoing' | 'undone' | 'undo-partial';
/** What a convert to the gbrain keeps in its journal (see convert.ts). */
export interface ConvertInfo { store: McpStore; from: string; version: string | null; own: string[] }
export interface ApplyJournal {
  'archlens-apply': string; id: string; createdAt: string; updatedAt?: string; finishedAt?: string;
  plan: { ops?: StoreOp[]; [k: string]: unknown } | null; ops?: StoreOp[]; convert?: ConvertInfo; entry: RawChangelogEntry | null;
  before: Record<string, { content: string | null; revision: string | null }>; pages: JournalPages; tagOps?: TagQueues;
  history: { tries: number }; calls: ToolCall[]; state: JournalState; request?: { id: string; step: string; calls: SlugCall[] } | null;
  undo?: { pages: JournalPages; tagOps?: TagQueues };
}
/** What a result says of a page (kind "tag": of its tag call). */
interface Outcome {
  kind?: 'tag'; slug: string; state: PageState; revision?: string | null; current?: string | null; duplicateOf?: string; page?: RemotePage | null;
}

// ---- the connector ----
interface Mirror { files: FileMap; flat: FileMap; base: VaultBase | null }
interface Sync { pages: Record<string, string>; pulledAt?: string }
type Flow = 'pull' | 'check' | 'read-check';
/** The request in flight of a flow, with what the flow found so far. */
interface FlowState { request: RemoteRequest; plan?: string; listed?: Record<string, string>; deleted?: string[]; removed?: string[] }
export interface Pulled { fetched: string[]; removed: string[] }
/** .archlens/session.json: what "remote check" found. */
export interface Session {
  server: string; checkedAt: string; identity: Record<string, unknown>; surface: unknown; write: boolean; reason?: unknown;
}
/** Where an apply (or its undo) is after its receipts. */
export interface ApplyProgress {
  id: string; state: JournalState; entry: RawChangelogEntry | null; committed: string[]; conflicts: string[]; pending: string[];
  duplicates: { slug: string; of: string }[]; request?: RemoteRequest;
}
/** A request for the agent; `apply` is the journal it opened (none for the read-check that comes first). */
export interface Issued { request: RemoteRequest; apply?: string; entry?: RawChangelogEntry | null }
export interface GbrainRemote {
  requestPath(req: RemoteRequest): string;
  pull(): RemoteRequest;
  pullIngest(responses: RemoteResponse[]): { request: RemoteRequest; done?: undefined } | { done: Pulled; request?: undefined };
  check(): RemoteRequest;
  checkIngest(responses: RemoteResponse[]): Session;
  receipts(responses: RemoteResponse[]): ApplyProgress;
  resume(id?: string): { id: string; request: RemoteRequest };
  undo(id?: string): { id: string; request: RemoteRequest };
}
export interface GbrainMcpConnector extends Connector<ApplyResult | Issued> {
  kind: 'gbrain'; mode: 'mcp'; remote: GbrainRemote;
  vault(): Promise<VaultView | null>;
  assertWrite(): void;
  apply(ops: StoreOp[], opts?: ApplyOptions): Promise<ApplyResult | Issued>;
  create(cur: Snapshot, opts?: { carry?: Carry; convert?: ConvertInfo }): Issued & { apply: string; pages: number };
}

export const MIRROR = join('.archlens', 'mirror');
export const REMOTE = join('.archlens', 'remote'); // the requests in flight (and, without --out, their files)
export const SESSION = join('.archlens', 'session.json');
export const APPLIES = join('.archlens', 'applies'); // the journal of each apply: what it asked, what gbrain answered, what was there before
const REVISIONS = 'revisions.json';
const SYNC = 'sync.json';
const PROTOCOL = '1.0';
const LIMIT = 100; // list_pages rows per call (gbrain's cap for remote callers)
const BATCH_PAGES = 50; // put_pages limits (gbrain src/core/persistence/page-batch.ts)
const BATCH_BYTES = 8 * 1024 * 1024;
const HISTORY_RETRIES = 5; // rereads of the history page after a revision_conflict
// Error codes of a write refused because the page is not at the revision given (or exists when created, or is gone).
const CONFLICT_CODES = new Set<unknown>(['revision_conflict', 'revision_required', 'page_not_found']);
const PENDING_STATES = new Set<unknown>(['queued', 'running', 'recovering']); // a batch page accepted and still publishing
const FRONTMATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const rel = (p: string) => relative(process.cwd(), p) || '.';
const responseError = (why: string) => storeError('E_REMOTE_RESPONSE', `${why}; nada foi gravado no espelho`);

/**
 * A page as get_page gives it back (gbrain's canonical serialization: type and title first, the rest of the frontmatter
 * in its storage order, tags last, a blank line, the trimmed body) as the page text the layout reads: the keys gbrain
 * stamped, the blank line and a sentinel ending the page go; the text after the archlens block stays. The layout ends
 * every page with the sentinel, so gbrain never splits a timeline off it.
 */
export function archlensPage(content: string): string {
  const m = FRONTMATTER.exec(content);
  if (!m) return content;
  let fm: Record<string, unknown> | null;
  try { fm = parseYaml(m[1] ?? '') as typeof fm; } catch { return content; } // the layout reports the page
  if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return content;
  for (const k of GBRAIN_FRONTMATTER_KEYS) delete fm[k];
  const body = unseal(content.slice(m[0].length).replace(/^\r?\n/, ''));
  return `---\n${stringifyYaml(fm, { lineWidth: 0 })}---\n${body}`;
}

/**
 * The pages under `prefix` as archlens writes them: read through the layout and rendered again (key order, YAML style
 * and link names as archlens writes them, the text people wrote kept). Pages the layout does not own are left out.
 */
export function normalizeMirror(files: FileMap, prefix: string): FileMap {
  return new Map([...toGbrainFiles(fromGbrainFiles(files, { prefix }), { prefix })].filter(([path]) => path.endsWith('.md')));
}

/** Every .md file under `<root>/<sub>/`, as root-relative path (with "/") → text. */
function readTree(root: string, sub: string): FileMap {
  const out: FileMap = new Map();
  const walk = (at: string) => {
    const abs = join(root, at);
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = `${at}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (e.isFile() && e.name.endsWith('.md')) out.set(r, readFileSync(join(root, r), 'utf8'));
    }
  };
  walk(sub);
  return out;
}

/** A file this module wrote: `T` is what it writes there. */
const readJsonFile = <T>(path: string, fallback: T): T => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback);

/**
 * The raw result of a call: as the tool returned it, or as the MCP tool result that carries it (structuredContent, or
 * the JSON in content[0]; gbrain adds one text block per notice after it). { error } when the tool failed.
 */
function unwrap(result: ToolEnvelope | null | undefined, where: string): ToolResult {
  const envelope = result && typeof result === 'object' && !Array.isArray(result) && Array.isArray(result.content);
  const text = envelope && (result.content as ContentBlock[])[0]?.type === 'text' ? (result.content as ContentBlock[])[0].text as string : null;
  if (result?.isError) return { error: text || JSON.stringify(result) };
  if (!envelope) return { value: result };
  if (result.structuredContent !== undefined) return { value: result.structuredContent };
  try { return { value: JSON.parse(text!) }; } catch { throw responseError(`${where}: o resultado não é o JSON que a ferramenta devolve`); }
}

/** `<prefix>/...` page slug of an object of `snapshot`, or null when the object is not there. */
export function pageOf(ref: string, snapshot: MaybeEmpty | null | undefined, prefix: string): string | null {
  const raw = snapshot?.raw;
  if (!raw) return null;
  const at = ref.indexOf(':');
  const [kind, id] = (at < 0 ? [ref, null] : [ref.slice(0, at), ref.slice(at + 1)]) as [string, string]; // only "manifest" has no id, and does not read it
  const elementPage = (eid: string) => { const e = (raw.model?.elements ?? []).find(x => x?.id === eid); return e ? `${prefix}/${e.type}/${e.id}` : null; };
  switch (kind) {
    case 'element':
    case 'doc': return elementPage(id); // the documentation is the end of the element's page
    case 'relationship': { const r = relationshipsById(raw).get(id); return r ? elementPage(r.from) : null; } // it lives on its origin's page
    case 'view': return (raw.views || []).some(v => v?.key === id) ? `${prefix}/views/${id}` : null;
    case 'note': return snapshot.notes?.[id as NoteName] != null ? `${prefix}/notes/${id}` : null;
    case 'manifest': return `${prefix}/manifest`;
    default: return null;
  }
}

/**
 * `store` is the validated `store` of archlens.json ({ kind: 'gbrain', mode: 'mcp', server, sourceId?, prefix }).
 * `remote` builds the request files and takes in their responses (archlens remote <base> pull | check).
 */
export function gbrainMcpConnector(locator: Locator, store: McpStore, { describe = `${rel(locator.path)}/ (gbrain mcp)` }: { describe?: string } = {}): GbrainMcpConnector {
  const dir = locator.path;
  const prefix = prefixOf(store.prefix);
  const mirror = join(dir, MIRROR);
  const scope = store.sourceId ? { source_id: store.sourceId } : {};
  const manifestPage = `${prefix}/manifest.md`;
  const stale = () => storeError('E_REMOTE_STALE',
    `${describe}: a base está no gbrain (modo mcp) e o espelho local ainda não foi sincronizado; rode "archlens remote ${rel(dir)} pull" e siga os pedidos`);

  const revisions = () => readJsonFile<Record<string, string>>(join(mirror, REVISIONS), {});
  const sync = () => readJsonFile<Sync | null>(join(mirror, SYNC), null);

  /** The mirror: { files, flat, base } (base null when gbrain has no manifest under the prefix); E_REMOTE_STALE before a pull. */
  function load(): Mirror {
    if (!existsSync(join(mirror, SYNC))) throw stale();
    const files = readTree(mirror, prefix);
    if (!files.has(manifestPage)) return { files, flat: new Map(), base: null };
    const flat = fromGbrainFiles(files, { prefix });
    return { files, flat, base: readVaultFiles(flat) };
  }
  const read = () => { const { base } = load(); return base && storedSnapshot({ raw: base.raw, notes: base.notes, docs: base.docs, revisions: revisions() }); };

  // The request in flight of each flow (pull, check): a response must answer it, and a new request replaces it.
  const pendingPath = (flow: Flow) => join(dir, REMOTE, `${flow}.json`);
  const pending = (flow: Flow) => readJsonFile<FlowState | null>(pendingPath(flow), null);
  const keep = (flow: Flow, state: FlowState) => writeFilesAtomically(join(dir, REMOTE), new Map([[`${flow}.json`, json(state)]]));
  const request = (step: string, calls: ToolCall[]): RemoteRequest => ({ 'archlens-remote': PROTOCOL, id: randomUUID(), step, calls });

  /** The results of the responses to the request in flight, in order (several files are joined); E_REMOTE_RESPONSE otherwise. */
  function resultsOf(flow: Flow, responses: RemoteResponse[]): { state: FlowState; results: ToolResult[] } {
    const state = pending(flow);
    if (!state) throw responseError(`nenhum pedido de ${flow} em aberto; rode "archlens remote ${rel(dir)} ${flow}"`);
    const req = state.request;
    const results: ToolEnvelope[] = [];
    for (const r of responses) {
      if (r?.['archlens-remote'] !== PROTOCOL) throw responseError(`a resposta não é do protocolo archlens-remote ${PROTOCOL}`);
      if (r.request !== req.id) throw responseError(`a resposta é do pedido ${JSON.stringify(r.request)}, não do pedido em aberto (${req.id}, passo ${req.step})`);
      if (!Array.isArray(r.results)) throw responseError('a resposta não tem a lista "results"');
      results.push(...r.results);
    }
    if (results.length !== req.calls.length) throw responseError(`o pedido ${req.id} tem ${req.calls.length} chamada(s) e a resposta traz ${results.length} resultado(s)`);
    return { state, results: results.map((r, i) => unwrap(r, `resultado ${i + 1} (${req.calls[i].tool})`)) };
  }

  const listCall = (cursor: { since: string; slug: string } | null): ToolCall => ({ tool: 'list_pages', arguments: {
    tag: COMMON_TAG, include_deleted: true, sort: 'updated_asc', limit: LIMIT,
    ...(cursor ? { updated_after: cursor.since, updated_after_slug: cursor.slug } : {}), ...scope } });

  /**
   * Writes what a pull found: the pages fetched (archlens bytes again), without the ones gone; their revisions; the
   * updated_at of each page listed. All or nothing.
   */
  function commit({ fetched, removed, listed }: { fetched: { slug: string; revision: string; content: string }[]; removed: string[]; listed: Record<string, string> }): Pulled {
    const cur: FileMap = existsSync(join(mirror, SYNC)) ? readTree(mirror, prefix) : new Map();
    const revs = revisions();
    const files = new Map(cur);
    for (const slug of removed) { files.delete(`${slug}.md`); delete revs[slug]; }
    for (const { slug, revision, content } of fetched) { files.set(`${slug}.md`, archlensPage(content)); revs[slug] = revision; }
    const next = files.has(manifestPage) ? normalizeMirror(files, prefix) : files;
    const changes: FileChanges = new Map();
    for (const path of new Set([...cur.keys(), ...next.keys()])) if (cur.get(path) !== next.get(path)) changes.set(path, next.get(path) ?? null);
    changes.set(REVISIONS, json(Object.fromEntries(Object.entries(revs).sort(([a], [b]) => (a < b ? -1 : 1)))));
    changes.set(SYNC, json({ pages: listed, pulledAt: new Date().toISOString() }));
    writeFilesAtomically(mirror, changes);
    rmSync(pendingPath('pull'), { force: true });
    return { fetched: fetched.map(f => f.slug), removed };
  }

  /** The rows of a list_pages result; E_REMOTE_RESPONSE when it is not one. */
  function rowsOf(res: ToolResult, i: number): PageRow[] {
    if (res.error) throw responseError(`a chamada ${i + 1} (list_pages) falhou: ${res.error}`);
    const ok = Array.isArray(res.value) && res.value.every(r => r && typeof r.slug === 'string' && typeof r.updated_at_iso === 'string');
    if (!ok) throw responseError(`o resultado ${i + 1} (list_pages) não é uma lista de páginas com "slug" e "updated_at_iso"`);
    return res.value as PageRow[];
  }

  /** The page of a get_page result; E_REMOTE_RESPONSE when it is not the page asked for, with its content and revision. */
  function pageOfResult(res: ToolResult, call: ToolCall, i: number): RemotePage {
    const slug = call.arguments.slug;
    if (res.error) throw responseError(`a chamada ${i + 1} (get_page ${slug}) falhou: ${res.error}; rode o pull de novo`);
    const p = res.value as RemotePage | null | undefined; // the three checks below make it one
    if (!p || p.slug !== slug) throw responseError(`o resultado ${i + 1} deveria ser a página ${slug} (veio ${JSON.stringify(p?.slug)})`);
    if (typeof p.content !== 'string' || typeof p.revision !== 'string') throw responseError(`o resultado ${i + 1} (${slug}) não traz "content" e "revision" (get_page com include_content e content_only)`);
    if (store.sourceId && p.source_id !== undefined && p.source_id !== store.sourceId) throw responseError(`a página ${slug} veio da fonte ${p.source_id}, não de ${store.sourceId}`);
    return p;
  }

  // ---- apply --------------------------------------------------------------------------------------------------------
  // apply <plan> asks first for the pages the plan reads and writes (read-check: get_page), then for the writes (apply:
  // put_pages batches with each page's expected_revision, delete_page, the history page last, one request_id per call)
  // and opens the journal; --receipts takes gbrain's answer page by page (committed, revision_conflict, pending; failed
  // for a coded error, unsent when the call may not have run) into the mirror and the journal; --resume asks again for
  // what is left, --undo puts back what the apply wrote. A receipt carries no updated_at, so the pages written leave sync.json: the next pull fetches
  // them once (and finds the bytes archlens wrote).
  const historySlug = `${prefix}/changelog`;
  const journalRel = (id: string) => join(APPLIES, `${id}.json`);
  const sha = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');
  const strip = (calls: ToolCall[]): ToolCall[] => calls.map(({ tool, arguments: a }) => ({ tool, arguments: a }));
  const asRequest = (r: { id: string; step: string; calls: ToolCall[] }): RemoteRequest => ({ 'archlens-remote': PROTOCOL, id: r.id, step: r.step, calls: strip(r.calls) });
  const opsOf = (j: ApplyJournal) => j.plan?.ops ?? j.ops;

  /** Writing needs a session checked by "remote check" with gbrain's full tool surface; E_STORE_GBRAIN_SURFACE otherwise. */
  function assertWrite(checkArgs = '') {
    const s = readJsonFile<Session | null>(join(dir, SESSION), null);
    if (s?.write === true && s.server === store.server) return;
    const why = s?.server === store.server ? `a sessão conferida não tem esse conjunto (${s.reason ?? s.surface})` : 'a sessão do MCP ainda não foi conferida';
    throw storeError('E_STORE_GBRAIN_SURFACE', `${describe}: gravar pelo MCP exige o conjunto completo de ferramentas do gbrain (put_pages, delete_page, restore_page) e ${why}. `
      + `Rode "archlens remote ${rel(dir)} check${checkArgs}" e siga o pedido; se o servidor não liberar o conjunto completo, use o modo git`);
  }

  /** The pages `next` changes over the mirror `cur` ({ files, flat, base }): [{ slug, op: 'put', content } | { slug, op: 'delete' }]. */
  function writesOf(cur: Mirror, next: Snapshot): PageItem[] {
    const vault = new Map(cur.flat);
    for (const [r, text] of vaultFiles(next, cur.base, { read: r => cur.flat.get(r) })) { if (text === null) vault.delete(r); else vault.set(r, text); }
    const files = new Map([...toGbrainFiles(vault, { prefix })].filter(([path]) => path.endsWith('.md')));
    const out: PageItem[] = [];
    for (const [path, content] of files) if (cur.files.get(path) !== content) out.push({ slug: path.slice(0, -3), op: 'put', content });
    // Element and view pages that are no longer in the base go; anything else under the prefix stays.
    const owned = (path: string) => { const r = path.slice(prefix.length + 1); return /^views\/[^/]+\.md$/.test(r) || (/^[^/]+\/[^/]+\.md$/.test(r) && !!ELEMENT_TYPES[r.split('/')[0] as ElementType]); };
    for (const path of cur.files.keys()) if (owned(path) && !files.has(path)) out.push({ slug: path.slice(0, -3), op: 'delete' });
    return out;
  }

  /** Pages in put_pages batches of at most BATCH_PAGES pages and BATCH_BYTES of content, in order. */
  function batches(pages: PageItem[]): PageItem[][] {
    const out: PageItem[][] = [];
    let at: PageItem[] = [], bytes = 0;
    for (const p of pages) {
      const n = Buffer.byteLength(p.content!);
      if (n > BATCH_BYTES) throw storeError('E_STORE_GBRAIN_SIZE', `a página ${p.slug} tem ${n} bytes; o put_pages do gbrain aceita até ${BATCH_BYTES} bytes por chamada`);
      if (at.length === BATCH_PAGES || (at.length && bytes + n > BATCH_BYTES)) { out.push(at); at = []; bytes = 0; }
      at.push(p);
      bytes += n;
    }
    if (at.length) out.push(at);
    return out;
  }
  // A call as the journal keeps it: the tool call, plus the slugs it writes (in the order of its receipt).
  const withRevision = (r: string | null | undefined) => (r ? { expected_revision: r } : {}); // none: create only
  const putCall = (pages: PageItem[]): SlugCall => ({ tool: 'put_pages', arguments: { request_id: randomUUID(), pages: pages.map(p => ({ slug: p.slug, content: p.content!, ...withRevision(p.expected) })), ...scope }, slugs: pages.map(p => p.slug) });
  const oneCall = (tool: string, p: PageItem): SlugCall => ({ tool, arguments: { slug: p.slug, ...withRevision(p.expected), request_id: randomUUID(), ...scope }, slugs: [p.slug] });
  const getCall = (slug: string, { deleted = false }: { deleted?: boolean } = {}): SlugCall => ({ tool: 'get_page', arguments: { slug, include_content: true, content_only: true, ...(deleted ? { include_deleted: true } : {}), ...scope }, slugs: [slug] });
  const isPoll = (call: ToolCall) => call.tool === 'put_pages' && !call.arguments.pages;
  const isHistory = (call: SlugCall) => call.slugs.includes(historySlug);
  // gbrain's put_page keeps the tags a page had and adds the ones sent (src/core/persistence/page-prepare.ts:832): a
  // tag the apply drops is taken off with remove_tag (src/core/ops/tags.ts), the undo calls the inverse. Tag calls never
  // go with the page writes: once a page's put committed, its receipts ask for the first tag call of the page, guarded
  // by the revision that put gave, and each tag receipt for the next one, guarded by the revision the tag call gave. The
  // journal keeps them per page in tagOps: slug → { queue: [{ tag, op }], done, state, request_id?, call? }, state
  // waiting | requested | unsent | pending | failed | revision_conflict | done.
  const TAG_TOOLS = { remove: 'remove_tag', add: 'add_tag' };
  const isTagCall = (call: ToolCall) => call.tool === 'remove_tag' || call.tool === 'add_tag';
  const tagsOf = (content: string | null | undefined): string[] => {
    const m = typeof content === 'string' && FRONTMATTER.exec(content);
    let fm: { tags?: unknown } | null = null;
    try { fm = m ? parseYaml(m[1] ?? '') as { tags?: unknown } | null : null; } catch { /* the layout reports the page */ }
    return Array.isArray(fm?.tags) ? fm.tags.filter(t => typeof t === 'string') : [];
  };
  /** `content` (get_page) with the tag calls of `queue` made: the page as it will be once they are done. */
  const afterTags = (content: string, queue: TagOp[]): string => {
    const m = FRONTMATTER.exec(content);
    let fm: { tags?: unknown } | null = null;
    try { fm = m ? parseYaml(m[1] ?? '') as { tags?: unknown } | null : null; } catch { /* the layout reports the page */ }
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return content;
    let tags = Array.isArray(fm.tags) ? fm.tags : [];
    for (const { tag, op } of queue) tags = op === 'remove' ? tags.filter(t => t !== tag) : tags.includes(tag) ? tags : [...tags, tag];
    return `---\n${stringifyYaml({ ...fm, tags }, { lineWidth: 0 })}---\n${content.slice(m![0].length)}`;
  };
  /** tagOps for `ops` ([{ slug, tag, op }]): one queue per page, waiting for the page's write. */
  const tagQueues = (ops: (TagOp & { slug: string })[]): TagQueues => {
    const out: TagQueues = {};
    for (const { slug, tag, op } of ops) (out[slug] ??= { queue: [], done: [], state: 'waiting' }).queue.push({ tag, op });
    return out;
  };
  /** The next tag call of `slug`, guarded by `expected` (no source_id: the tag tools refuse it and write to the session's source). */
  function tagCall(slug: string, t: TagQueue, expected: string): SlugCall {
    const { tag, op } = t.queue[0];
    const call = { tool: TAG_TOOLS[op], arguments: { slug, tag, expected_revision: expected, request_id: randomUUID() }, slugs: [slug] };
    Object.assign(t, { state: 'requested', request_id: call.arguments.request_id, call: strip([call])[0] });
    return call;
  }
  /** The tag calls ready to go: pages committed in this apply (or undo), with a revision to guard them. */
  const readyTagCalls = (pages: JournalPages, tagOps: TagQueues) => Object.entries(tagOps)
    .filter(([slug, t]) => t.state === 'waiting' && t.queue.length && pages[slug]?.state === 'committed' && typeof pages[slug].revision === 'string')
    .map(([slug, t]) => tagCall(slug, t, pages[slug].revision!));
  /** The rereads of pages committed without revision (gbrain's receipt had none) whose tag calls wait: state reread. */
  const tagRereads = (pages: JournalPages, tagOps: TagQueues) => Object.entries(tagOps)
    .filter(([slug, t]) => t.state === 'waiting' && t.queue.length && pages[slug]?.state === 'committed' && typeof pages[slug].revision !== 'string')
    .map(([slug, t]) => { t.state = 'reread'; return getCall(slug); });

  /**
   * The calls that write `items` ({ slug, op: put | delete | restore, content?, expected? }): put batches, deletes,
   * restores, the history last; each item is marked requested by its call.
   */
  function writeCalls(items: PageItem[]): SlugCall[] {
    const rest = items.filter(i => i.slug !== historySlug);
    const calls = [...batches(rest.filter(i => i.op === 'put')).map(putCall),
      ...rest.filter(i => i.op !== 'put').map(i => oneCall(i.op === 'delete' ? 'delete_page' : 'restore_page', i)),
      ...items.filter(i => i.slug === historySlug).map(i => (i.op === 'put' ? putCall([i]) : oneCall('delete_page', i)))];
    const bySlug = new Map(items.map(i => [i.slug, i]));
    for (const c of calls) for (const slug of c.slugs) Object.assign(bySlug.get(slug)!, { state: 'requested', request_id: c.arguments.request_id });
    return calls;
  }

  /**
   * The calls for the pages of `pages` (slug → page of the journal) not written yet: a batch still publishing is read
   * again by its request_id; a call without a receipt (never answered, or not sent: the response cannot tell a call that
   * did not run from one that ran before the agent stopped) is sent again exactly as it was, same request_id, which gbrain
   * executes once (it runs if it never ran, it returns its first receipt if it did); only a page that failed for good
   * (not a conflict) goes in a new call. The history last.
   */
  function retryCalls(j: ApplyJournal, pages: JournalPages, tagOps: TagQueues = {}): SlugCall[] {
    // The call a request_id was first sent with (the one with its pages; polls reuse the id).
    const sent = new Map<string | undefined, ToolCall>();
    for (const c of j.calls) if (!sent.has(c.arguments.request_id)) sent.set(c.arguments.request_id, c);
    const slugsOf = (c: ToolCall) => (c.arguments.pages ? c.arguments.pages.map(p => p.slug) : [c.arguments.slug!]);
    const again = new Map<string | undefined, SlugCall>();
    const fresh: PageItem[] = [];
    for (const [slug, p] of Object.entries(pages)) {
      if (p.state === 'pending' || p.state === 'requested' || p.state === 'unsent') {
        const call = sent.get(p.request_id)!;
        if (!again.has(p.request_id)) {
          again.set(p.request_id, p.state === 'pending' && call.tool === 'put_pages'
            ? { tool: 'put_pages', arguments: { request_id: p.request_id, ...scope }, slugs: slugsOf(call) }
            : { ...structuredClone(call), slugs: slugsOf(call) });
        }
      } else if (p.state === 'failed') fresh.push(Object.assign(p, { slug }));
      else if (p.state === 'reread') again.set(`get:${slug}`, getCall(slug, { deleted: p.op === 'restore' }));
    }
    const calls = [...again.values(), ...writeCalls(fresh)];
    // Tag calls: one without a receipt goes again as it was (same request_id and guard); one that failed for good is
    // asked again with a new request_id and the page's revision; a page committed earlier is waited on no more.
    const tags: SlugCall[] = [];
    for (const [slug, t] of Object.entries(tagOps)) {
      if (['pending', 'requested', 'unsent'].includes(t.state)) { tags.push({ ...structuredClone(t.call!), slugs: [slug] }); t.state = 'requested'; }
      else if (t.state === 'failed' || t.state === 'reread') t.state = 'waiting'; // a reread lost is asked again
    }
    return [...calls.filter(c => !isHistory(c)), ...calls.filter(isHistory), ...tags, ...readyTagCalls(pages, tagOps), ...tagRereads(pages, tagOps)];
  }

  const readJournal = (id: string): ApplyJournal => {
    const path = join(dir, journalRel(id));
    if (!existsSync(path)) throw storeError('E_STORE_APPLY', `não há o apply ${id} em ${rel(join(dir, APPLIES))}`);
    return JSON.parse(readFileSync(path, 'utf8'));
  };
  const journals = (): ApplyJournal[] => {
    const d = join(dir, APPLIES);
    return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.json')).map((f): ApplyJournal => JSON.parse(readFileSync(join(d, f), 'utf8')))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)) : [];
  };
  const journalFile = (j: ApplyJournal): [string, string] => [journalRel(j.id), json({ ...j, updatedAt: new Date().toISOString() })];
  const saveJournal = (j: ApplyJournal) => writeFilesAtomically(dir, new Map([journalFile(j)]));
  /** Puts `calls` in flight for `j`; the request file for the agent. */
  function issue(j: ApplyJournal, step: string, calls: SlugCall[]): RemoteRequest {
    j.request = { id: randomUUID(), step, calls };
    j.calls.push(...strip(calls));
    return asRequest(j.request);
  }
  const UNDO_STATES = ['undoing', 'undone', 'undo-partial'];
  const summary = (j: ApplyJournal, request: RemoteRequest | null): ApplyProgress => {
    const pages = UNDO_STATES.includes(j.state) ? j.undo!.pages : j.pages;
    const tagOps = Object.entries((UNDO_STATES.includes(j.state) ? j.undo! : j).tagOps ?? {});
    const tagged = (test: (s: TagQueue['state']) => boolean) => tagOps.filter(([, t]) => test(t.state)).flatMap(([slug, t]) => t.queue.map(q => `${slug} (${TAG_TOOLS[q.op]} ${q.tag})`)).sort();
    const slugs = Object.keys(pages).sort();
    const by = (test: (s: PageWrite['state']) => boolean) => slugs.filter(s => test(pages[s].state));
    return { id: j.id, state: j.state, entry: j.entry, committed: by(s => s === 'committed'),
      conflicts: [...by(s => s === 'revision_conflict'), ...tagged(s => s === 'revision_conflict')],
      pending: [...by(s => s !== 'committed' && s !== 'revision_conflict'), ...tagged(s => s !== 'done' && s !== 'revision_conflict')],
      duplicates: slugs.filter(s => pages[s].state === 'failed' && pages[s].duplicateOf).map(s => ({ slug: s, of: pages[s].duplicateOf! })), ...(request ? { request } : {}) };
  };

  /** The code of a tool error (gbrain's error JSON: `error`, else `code`), or null. */
  const codeOf = (text: string): unknown => { try { const e = JSON.parse(text); return e?.error ?? e?.code ?? null; } catch { return null; } };

  /**
   * What a call's result says of each page it writes: [{ slug, state, revision?, current? }] (E_REMOTE_RESPONSE when it is
   * not its receipt). `pages`: the journal's pages, for a poll's receipt, which gbrain rebuilds from the admitted pages only.
   */
  function outcomesOf(call: SlugCall, res: ToolResult, i: number, pages: JournalPages): Outcome[] {
    const where = `resultado ${i + 1} (${call.tool})`;
    if (call.tool === 'get_page') {
      // An error without gbrain's error JSON (an MCP client timeout) says nothing: as a lost reread, asked again.
      if (res.error && codeOf(res.error) === null) return [];
      // A page gone from gbrain (deleted, or a soft delete purged) is an answer too: page null.
      const gone = res.error && codeOf(res.error) === 'page_not_found';
      return [{ slug: call.arguments.slug!, state: 'reread', page: gone ? null : pageOfResult(res, call, i) }];
    }
    if (isTagCall(call)) {
      const slug = call.slugs[0];
      if (res.error) {
        const code = codeOf(res.error);
        let current: string | null = null;
        try { current = JSON.parse(res.error).current_revision ?? null; } catch { /* not gbrain's error JSON */ }
        // A page gone (gbrain: page_identity_changed) changed too; an error without a code (see below) is sent again as it was.
        return [{ kind: 'tag', slug, state: code === null ? 'unsent' : code === 'write_pending' ? 'pending' : CONFLICT_CODES.has(code) || code === 'page_identity_changed' ? 'revision_conflict' : 'failed', current }];
      }
      const v = res.value as Receipt | null | undefined;
      if (!v || typeof v !== 'object' || (v.slug !== undefined && v.slug !== slug) || (v.request_id !== undefined && v.request_id !== call.arguments.request_id)) {
        throw responseError(`${where}: não é o recibo de ${call.tool} em ${slug} (request_id ${call.arguments.request_id})`);
      }
      return [{ kind: 'tag', slug, state: v.state === undefined || v.state === 'committed' ? 'committed' : 'pending', revision: typeof v.revision === 'string' ? v.revision : null }];
    }
    const all = (state: PageState): Outcome[] => call.slugs.map(slug => ({ slug, state }));
    if (res.error) {
      const code = codeOf(res.error);
      // An error without gbrain's error JSON (an MCP client timeout, a dropped connection) does not say whether the call
      // ran: like a call without a result, it goes again as it was, with its request_id (a poll says nothing new). Only
      // a coded error that is not a conflict failed for good.
      if (code === null) return isPoll(call) ? [] : all('unsent');
      return all(code === 'write_pending' ? 'pending' : CONFLICT_CODES.has(code) ? 'revision_conflict' : 'failed');
    }
    const v = res.value as Receipt | null | undefined;
    const id = call.arguments.request_id;
    if (call.tool !== 'put_pages') {
      if (!v || typeof v !== 'object' || (v.slug !== undefined && v.slug !== call.slugs[0]) || (v.request_id !== undefined && v.request_id !== id)) {
        throw responseError(`${where}: não é o recibo de ${call.slugs[0]} (request_id ${id})`);
      }
      return [{ slug: call.slugs[0], state: v.state === 'committed' ? 'committed' : 'pending', revision: typeof v.revision === 'string' ? v.revision : null }];
    }
    if (!v || !Array.isArray(v.pages)) throw responseError(`${where}: não é o recibo de um lote (falta "pages")`);
    if (v.batch_request_id !== id && v.client_request_id !== id) throw responseError(`${where}: o recibo é do lote ${JSON.stringify(v.batch_request_id)}, não do lote ${id}`);
    if (v.pages.length !== call.slugs.length) throw responseError(`${where}: o lote tem ${call.slugs.length} página(s) e o recibo traz ${v.pages.length}`);
    const poll = !call.arguments.pages;
    return v.pages.flatMap((pg: BatchEntry | null | undefined, k: number): Outcome | Outcome[] => {
      const slug = call.slugs[k];
      if (poll && pg?.state === 'not_admitted' && !pg.slug) {
        // Refused before admission, so no row: no news of a page that has left this batch or is not waiting on it.
        const p = pages[slug];
        return p?.request_id === id && p.state === 'pending' ? [{ slug, state: 'failed' }] : [];
      }
      if (pg?.slug !== slug) throw responseError(`${where}: a página ${k + 1} do recibo deveria ser ${slug} (veio ${JSON.stringify(pg?.slug)})`);
      // A page whose content matches another page with the same frontmatter id was not written: gbrain answers committed,
      // without revision, naming that page (src/core/import-identity.ts, src/core/persistence/page-batch.ts pageEntry).
      if (pg.state === 'committed' && typeof pg.duplicate_of === 'string' && pg.duplicate_of !== slug) return { slug, state: 'failed', duplicateOf: pg.duplicate_of };
      if (pg.state === 'committed') {
        // gbrain reports `revision: null` when the receipt has none: the page then leaves revisions.json, and the next pull fetches it.
        if (typeof pg.revision !== 'string' && pg.revision !== null) throw responseError(`${where}: ${slug} gravada sem "revision"`);
        return { slug, state: 'committed', revision: pg.revision };
      }
      const code = pg.error?.error ?? pg.error?.code ?? null;
      if (CONFLICT_CODES.has(code)) return { slug, state: 'revision_conflict', current: (pg.error!.current_revision ?? null) as string | null };
      return { slug, state: PENDING_STATES.has(pg.state) ? 'pending' : 'failed' };
    });
  }

  /**
   * The apply of `ops` over the mirror, checked against `expect` (or `baseVersion`) and the caller's `check`: the read-check request
   * first (the pages the plan only read), then, with its response (`readCheck`), the apply request; the journal opens
   * with it. { request, apply?: journal id, entry? }.
   */
  function apply(ops: StoreOp[], { expect, baseVersion = null, check, plan, readCheck }: ApplyOptions = {}): ApplyResult | Issued {
    assertWrite();
    const cur = load();
    const revs = revisions();
    const snapshot = cur.base && { raw: cur.base.raw, notes: cur.base.notes, docs: cur.base.docs, revisions: revs };
    if (expect) {
      const conflicts = checkExpect(c.objectVersions(Object.keys(expect), snapshot), expect);
      if (conflicts.length) throw objectConflictError(conflicts, snapshot);
    } else if (contentVersion(snapshot) !== baseVersion) throw conflictError(baseVersion, contentVersion(snapshot));
    const next = applyOps(snapshot, ops);
    const refused = check?.(snapshot, next) ?? [];
    if (refused.length) throw objectConflictError(refused, snapshot);
    assertGbrainIds(next.raw);
    const writes = writesOf(cur, next);
    const written = new Set(writes.map(w => w.slug));
    // The read-check, right before the writes: the pages the plan only read, and (for a plan) the pages it writes, but
    // the history, retried on its own. A page written that changed in gbrain after the pull is then a conflict with
    // nothing written, not a partial apply.
    const readSet = new Map<string, string[]>();
    const writeSet = writeSetOf(ops, snapshot);
    for (const ref of Object.keys(expect ?? {})) {
      const slug = writeSet.has(ref) ? null : pageOf(ref, snapshot, prefix);
      if (slug && !written.has(slug)) readSet.set(slug, [...(readSet.get(slug) ?? []), ref]);
    }
    const writeCheck = new Map<string | null, string[]>(); // slug → the refs of the plan on that page (an object the plan creates: its page in `next`)
    if (expect) {
      for (const w of writes) if (w.slug !== historySlug) writeCheck.set(w.slug, []);
      for (const ref of Object.keys(expect)) {
        const slug = pageOf(ref, snapshot, prefix) ?? pageOf(ref, next, prefix);
        if (writeCheck.has(slug)) writeCheck.get(slug)!.push(ref);
      }
    }
    const checked = [...readSet.keys(), ...writeCheck.keys() as Iterable<string>].sort();
    const planKey = sha(plan ?? ops);
    if (!readCheck && checked.length) {
      const req = request('read-check', strip(checked.map(slug => getCall(slug))));
      keep('read-check', { request: req, plan: planKey });
      return { request: req };
    }
    if (readCheck) {
      const { state, results } = resultsOf('read-check', readCheck);
      const asked = state.request.calls.map(call => call.arguments.slug);
      if (state.plan !== planKey || canonicalJson(asked) !== canonicalJson(checked)) {
        throw responseError(`a releitura é de outro plano, ou o espelho mudou depois dela; rode "archlens apply ${rel(dir)} <plano>" de novo`);
      }
      const conflicts: ObjectConflict[] = [];
      results.forEach((res, i) => {
        const call = state.request.calls[i];
        const slug = call.arguments.slug!;
        const current = res.error && codeOf(res.error) === 'page_not_found' ? null : pageOfResult(res, call, i).revision;
        if (readSet.has(slug)) {
          for (const ref of readSet.get(slug)!) if ((expect![ref] ?? null) !== current) conflicts.push({ ref, planned: expect![ref] ?? null, current });
          return;
        }
        // A page written: still at the revision its write is guarded by (the mirror's; none for a page created).
        const planned = revs[slug] ?? null;
        if (planned === current) return;
        const refs = writeCheck.get(slug)!;
        for (const ref of refs.length ? refs : [`page:${slug}`]) conflicts.push({ ref, planned, current });
      });
      rmSync(pendingPath('read-check'), { force: true });
      if (conflicts.length) throw objectConflictError(conflicts, snapshot);
    }
    const entry = appendedEntry(next, ops);
    if (!writes.length) return { version: contentVersion(next), entry, preserved: [] };
    const before: ApplyJournal['before'] = {};
    const pages: JournalPages = {};
    for (const w of writes) {
      before[w.slug] = { content: cur.files.get(`${w.slug}.md`) ?? null, revision: revs[w.slug] ?? null };
      // The mirror's revision; for the plan's objects it is the one in plan.objects (checked above).
      pages[w.slug] = { ...w, expected: revs[w.slug] ?? null };
    }
    // The tags each rewritten page loses: gbrain would keep them.
    const dropped = writes.filter(w => w.op === 'put' && before[w.slug].content !== null).flatMap(w => {
      const now = new Set(tagsOf(w.content));
      return tagsOf(before[w.slug].content).filter(tag => !now.has(tag)).map(tag => ({ slug: w.slug, tag, op: 'remove' as const }));
    });
    const tagOps = tagQueues(dropped);
    const calls = writeCalls(Object.values(pages) as PageItem[]);
    for (const p of Object.values(pages)) delete p.slug;
    const j: ApplyJournal = { 'archlens-apply': PROTOCOL, id: randomUUID(), createdAt: new Date().toISOString(), plan: plan ?? null, ...(plan ? {} : { ops }),
      entry, before, pages, tagOps, history: { tries: 0 }, calls: [], state: 'requested' };
    const req = issue(j, 'apply', calls);
    saveJournal(j);
    return { request: req, apply: j.id, entry };
  }

  /**
   * The apply that creates the whole base `cur` ({ raw, notes }) in an empty prefix (store convert): every page create-only
   * (no expected_revision), the history last, no read-check; `carry` ({ base, removed }) brings the text people wrote in
   * the pages of a vault and the text kept of removed elements; `convert` is kept in the journal (see convert.ts). A page
   * that already exists fails create-only on its own. { request, apply: journal id, pages: count }.
   */
  function create(cur: Snapshot, { carry, convert }: { carry?: Carry; convert?: ConvertInfo } = {}): Issued & { apply: string; pages: number } {
    assertWrite(` --server ${store.server}`); // the base is still a local one: the check is told the server
    assertGbrainIds(cur.raw); // before any request
    const flat: FileMap = carry?.removed ?? new Map();
    const vault = new Map(flat);
    for (const [r, text] of vaultFiles(cur, carry?.base ?? null, { read: r => flat.get(r) })) { if (text === null) vault.delete(r); else vault.set(r, text); }
    const writes = [...toGbrainFiles(vault, { prefix })].filter(([path]) => path.endsWith('.md')).map(([path, content]) => ({ slug: path.slice(0, -3), op: 'put' as const, content }));
    const pages: JournalPages = Object.fromEntries(writes.map(w => [w.slug, { ...w, expected: null }]));
    const calls = writeCalls(Object.values(pages) as PageItem[]);
    for (const p of Object.values(pages)) delete p.slug;
    const j: ApplyJournal = { 'archlens-apply': PROTOCOL, id: randomUUID(), createdAt: new Date().toISOString(), plan: null, convert,
      entry: cur.raw.changelog?.at(-1) ?? null, before: Object.fromEntries(writes.map(w => [w.slug, { content: null, revision: null }])), pages,
      history: { tries: 0 }, calls: [], state: 'requested' };
    const req = issue(j, 'apply', calls);
    saveJournal(j);
    return { request: req, apply: j.id, pages: writes.length };
  }

  /**
   * The history page with the apply's round appended again to `page` (gbrain's history now), over the mirror `files`;
   * { written } instead when `page` holds the round (same content but the id) more times than the history the apply
   * last wrote over: a write of this apply whose receipt was lost, not to be appended twice.
   */
  function historyAgain(j: ApplyJournal, files: FileMap, page: RemotePage): { written: RawChangelogEntry; before: string } | { written?: undefined; entry: RawChangelogEntry; content?: string | null; before: string } {
    const baseWith = (content: string) => {
      const all = new Map(files);
      all.set(`${historySlug}.md`, content);
      const normalized = normalizeMirror(all, prefix);
      const flat = fromGbrainFiles(normalized, { prefix });
      return { files: normalized, flat, base: readVaultFiles(flat) };
    };
    const cur = baseWith(archlensPage(page.content));
    const normalized = cur.files;
    const round = (e: RawChangelogEntry) => canonicalJson({ ...e, id: null });
    const rounds = (b: Snapshot) => (b.raw.changelog ?? []).filter(e => j.entry && round(e) === round(j.entry));
    const was = j.before[historySlug]?.content;
    const mine = rounds(cur.base);
    if (mine.length > (was ? rounds(baseWith(was).base).length : 0)) return { written: mine.at(-1)!, before: normalized.get(`${historySlug}.md`)! };
    const next = applyOps({ raw: cur.base.raw, notes: cur.base.notes }, opsOf(j)!.filter(o => o.op === 'appendHistory'));
    const content = writesOf(cur, next).find(w => w.slug === historySlug)?.content;
    return { entry: next.raw.changelog!.at(-1)!, content, before: normalized.get(`${historySlug}.md`)! };
  }

  /**
   * Whether `page` (get_page, gbrain's serialization) is still what `item` ({ op, content }: a write of the apply, or of
   * its undo) left at `slug`: deleted, for a delete; otherwise the same base and the same text people wrote as the mirror
   * `files` hold with the item's bytes (compared as content: gbrain gives nested keys back in another order).
   */
  function stillWritten(item: PageWrite, files: FileMap, slug: string, page: RemotePage): boolean {
    if (item.op === 'delete') return !!page.deleted_at;
    if (page.deleted_at) return false;
    const view = (fs: FileMap) => {
      const flat = fromGbrainFiles(normalizeMirror(fs, prefix), { prefix });
      const b = readVaultFiles(flat);
      return canonicalJson({ version: contentVersion(b), text: [...b.ctx.pages].map(([id, x]) => [id, x.userText ?? '']),
        removed: [...flat].filter(([k]) => k.startsWith('notes/removidos/')) });
    };
    const mine = new Map(files);
    mine.set(`${slug}.md`, item.content!);
    const theirs = new Map(files);
    theirs.set(`${slug}.md`, archlensPage(page.content));
    return view(mine) === view(theirs);
  }

  /** Takes the receipts of the request in flight of an apply (or of its undo) into the mirror and the journal. */
  function receipts(responses: RemoteResponse[]): ApplyProgress {
    for (const r of responses) if (r?.['archlens-remote'] !== PROTOCOL) throw responseError(`a resposta não é do protocolo archlens-remote ${PROTOCOL}`);
    const id = responses[0]?.request;
    if (typeof id !== 'string') throw responseError('a resposta não diz de qual pedido é: falta "request", com o id do pedido');
    if (responses.some(r => r.request !== id)) throw responseError('as respostas são de pedidos diferentes');
    const j = journals().find(x => x.request?.id === id);
    if (!j) throw responseError(`a resposta é do pedido ${JSON.stringify(id)}, que nenhum apply espera (os applies ficam em ${rel(join(dir, APPLIES))})`);
    const results: ToolEnvelope[] = [];
    for (const r of responses) {
      if (!Array.isArray(r.results)) throw responseError('a resposta não tem a lista "results"');
      results.push(...r.results);
    }
    const calls = j.request!.calls;
    if (results.length > calls.length) throw responseError(`o pedido ${id} tem ${calls.length} chamada(s) e a resposta traz ${results.length} resultado(s)`);
    // A call without a result was not sent (the agent stopped before it).
    const undoing = j.request!.step === 'undo';
    const pages = undoing ? j.undo!.pages : j.pages;
    const tagOps = (undoing ? j.undo! : j).tagOps ?? {};
    const outcomes = calls.flatMap((call, i) => (i < results.length ? outcomesOf(call, unwrap(results[i], `resultado ${i + 1} (${call.tool})`), i, pages)
      // A lost poll or reread says nothing new: its pages stay as they were (pending, committed, or waiting for the reread).
      : call.tool === 'get_page' || isPoll(call) ? [] : call.slugs.map((slug): Outcome => ({ slug, state: 'unsent', ...(isTagCall(call) ? { kind: 'tag' as const } : {}) }))).map(o => ({ ...o, request_id: call.arguments.request_id })));
    for (const o of outcomes) if (o.kind !== 'tag' && o.state !== 'reread' && !pages[o.slug]) throw responseError(`${o.slug} não faz parte deste ${undoing ? 'undo' : 'apply'}`);

    const files = readTree(mirror, prefix);
    const revs = revisions();
    const listed: Sync = sync() ?? { pages: {} };
    const changed: FileChanges = new Map();
    const rereads = new Map<string, RemotePage | null | undefined>();
    let historyConflict = false;
    for (const o of outcomes) {
      if (o.state === 'reread') { rereads.set(o.slug, o.page); continue; }
      if (o.kind === 'tag') {
        const t = tagOps[o.slug];
        if (!t || t.request_id !== o.request_id) continue; // a call the page has left
        if (o.state !== 'committed') { t.state = o.state; if (o.state === 'revision_conflict') t.current = o.current; continue; }
        t.done.push(t.queue.shift()!);
        Object.assign(t, { state: t.queue.length ? 'waiting' : 'done' });
        delete t.request_id;
        delete t.call;
        // The tag call is the last write of a page this apply wrote: its revision is the page's now (the guard of the next one).
        const p = pages[o.slug];
        if (p?.state === 'committed' && o.revision) { p.revision = o.revision; if (p.op !== 'delete') revs[o.slug] = o.revision; }
        continue;
      }
      const p = pages[o.slug];
      if (p.request_id !== o.request_id) continue; // a call the page has left: it went again in another one
      if (o.state === 'unsent' && p.state === 'committed') continue;
      p.state = o.state;
      if (o.duplicateOf) p.duplicateOf = o.duplicateOf; else delete p.duplicateOf;
      if (o.state === 'revision_conflict') { p.current = o.current; if (o.slug === historySlug && !j.convert) historyConflict = true; }
      if (o.state !== 'committed') continue;
      p.revision = o.revision;
      const content = p.op === 'delete' ? null : p.content!;
      const path = `${o.slug}.md`;
      if (content === null) files.delete(path); else files.set(path, content);
      changed.set(path, content);
      if (content !== null && o.revision) revs[o.slug] = o.revision; else delete revs[o.slug];
      delete listed.pages[o.slug];
    }

    // A page committed without revision whose tags are still to go was read again: its tag calls go guarded by the
    // revision read, only while the page is still as this apply (or undo) wrote it (as undo does), but the tags gbrain
    // kept, which those calls are there to change.
    for (const [slug, page] of rereads) {
      const t = tagOps[slug];
      if (t?.state !== 'reread') continue;
      rereads.delete(slug);
      if (page && pages[slug]?.state === 'committed' && stillWritten(pages[slug], files, slug, { ...page, content: afterTags(page.content, t.queue) })) {
        pages[slug].revision = page.revision;
        if (pages[slug].op !== 'delete') revs[slug] = page.revision;
        t.state = 'waiting';
      } else Object.assign(t, { state: 'revision_conflict', current: page?.revision ?? null });
    }

    let next: SlugCall[] | null = null;
    let exhausted = false;
    let historyGone = false;
    const hist = pages[historySlug];
    const reread = rereads.get(historySlug);
    if (undoing && rereads.size) {
      // Undo of pages whose receipt had no revision: put back only a page still as the apply wrote it, with the revision
      // it has now; one that changed since is left out (a conflict).
      const ready: PageItem[] = [];
      for (const [slug, page] of rereads) {
        const u = pages[slug];
        if (u?.state !== 'reread') continue;
        if (page && stillWritten(j.pages[slug], files, slug, page)) ready.push(Object.assign(u, { slug, expected: page.revision }));
        else Object.assign(u, { state: 'revision_conflict', current: page?.revision ?? null });
      }
      if (ready.length) next = writeCalls(ready);
      for (const u of ready as PageWrite[]) delete u.slug;
    } else if (!undoing && hist && rereads.has(historySlug) && !reread) {
      // Someone deleted the history page: the apply stops there rather than write a history of its own over it.
      Object.assign(hist, { state: 'revision_conflict', current: null });
      historyGone = true;
    } else if (!undoing && reread && hist) {
      const again = historyAgain(j, files, reread);
      delete hist.current;
      if (again.written) {
        // The round is in gbrain already: taken as this apply's write, with the revision read.
        j.entry = again.written;
        Object.assign(hist, { state: 'committed', revision: reread.revision, content: again.before });
        files.set(`${historySlug}.md`, again.before);
        changed.set(`${historySlug}.md`, again.before);
        revs[historySlug] = reread.revision;
        delete listed.pages[historySlug];
      } else {
        j.entry = again.entry;
        j.before[historySlug] = { content: again.before, revision: reread.revision };
        Object.assign(hist, { op: 'put', content: again.content, expected: reread.revision });
        next = writeCalls([Object.assign(hist, { slug: historySlug })]);
        delete hist.slug;
      }
    } else if (!undoing && historyConflict) {
      if (j.history.tries >= HISTORY_RETRIES) exhausted = true;
      else { j.history.tries++; next = [getCall(historySlug)]; }
    }
    const tagsNext = [...readyTagCalls(pages, tagOps), ...tagRereads(pages, tagOps)];
    if (tagsNext.length) next = [...(next ?? []), ...tagsNext];
    const done = Object.values(pages).every(p => p.state === 'committed') && Object.values(tagOps).every(t => t.state === 'done');
    j.state = undoing ? (done ? 'undone' : 'undo-partial') : done ? 'committed' : 'partial';
    j.request = null;
    if (next && undoing) j.state = 'undoing';
    const request = next ? issue(j, undoing ? 'undo' : 'apply', next) : null;
    const out = new Map([...changed].map(([path, text]) => [join(MIRROR, path), text]));
    out.set(join(MIRROR, REVISIONS), json(Object.fromEntries(Object.entries(revs).sort(([a], [b]) => (a < b ? -1 : 1)))));
    out.set(join(MIRROR, SYNC), json(listed));
    out.set(...journalFile(j));
    writeFilesAtomically(dir, out);
    if (historyGone) {
      throw storeError('E_STORE_HISTORY_RETRY', `a página de histórico ${historySlug} sumiu do gbrain (removida por alguém) enquanto este apply gravava a rodada; as outras páginas já gravadas ficam, `
        + `e a rodada está guardada em ${rel(join(dir, journalRel(j.id)))}. Restaure a página (restore_page) e rode "archlens apply ${rel(dir)} --resume ${j.id}", ou desfaça com --undo ${j.id}`);
    }
    if (exhausted) {
      throw storeError('E_STORE_HISTORY_RETRY', `o histórico do gbrain mudou ${HISTORY_RETRIES + 1} vezes enquanto este apply gravava a rodada; as outras páginas já gravadas ficam, `
        + `e a rodada está guardada em ${rel(join(dir, journalRel(j.id)))}. Rode "archlens apply ${rel(dir)} --resume ${j.id}" para tentar de novo`);
    }
    return summary(j, request);
  }

  /** The request with what an apply has left to write (`id`, or the last one not finished). */
  function resume(id?: string): { id: string; request: RemoteRequest } {
    const open = ['partial', 'requested'];
    const j = id ? readJournal(id) : journals().filter(x => open.includes(x.state)).at(-1);
    if (!j) throw storeError('E_STORE_APPLY', `nenhum apply para retomar em ${rel(join(dir, APPLIES))}`);
    if (!open.includes(j.state)) throw storeError('E_STORE_APPLY', `o apply ${j.id} está "${j.state}": não há o que retomar`);
    const conflicts = [...Object.keys(j.pages).filter(s => (j.convert || s !== historySlug) && j.pages[s].state === 'revision_conflict'),
      ...Object.keys(j.tagOps ?? {}).filter(s => j.tagOps![s].state === 'revision_conflict')];
    if (conflicts.length) {
      throw storeError('E_STORE_APPLY', `o apply ${j.id} tem página(s) que mudaram no gbrain depois do plano (${conflicts.join(', ')}); o resto do plano não é forçado. `
        + `Desfaça com "archlens apply ${rel(dir)} --undo ${j.id}" e refaça o plano`);
    }
    const calls = retryCalls(j, j.pages, j.tagOps ??= {});
    if (j.pages[historySlug]?.state === 'revision_conflict') { j.history.tries = 0; calls.push(getCall(historySlug)); }
    if (!calls.length) throw storeError('E_STORE_APPLY', `o apply ${j.id} não tem nada a retomar`);
    const request = issue(j, 'apply', calls);
    saveJournal(j);
    return { id: j.id, request };
  }

  /** The request that puts back what an apply wrote (`id`, or the last one written): the content before, or a delete for what it created. */
  function undo(id?: string): { id: string; request: RemoteRequest } {
    const j = id ? readJournal(id) : journals().filter(x => ['committed', 'partial', 'undo-partial'].includes(x.state)).at(-1);
    if (!j) throw storeError('E_STORE_APPLY', `nenhum apply para desfazer em ${rel(join(dir, APPLIES))}`);
    if (j.state === 'requested' || j.state === 'undoing') {
      throw storeError('E_STORE_APPLY', `o apply ${j.id} ainda espera os recibos do pedido em aberto; rode "archlens apply ${rel(dir)} --receipts <resposta.json>" antes`);
    }
    if (j.state === 'undone') throw storeError('E_STORE_APPLY', `o apply ${j.id} já foi desfeito`);
    let calls: SlugCall[];
    if (j.state === 'undo-partial') calls = retryCalls(j, j.undo!.pages, j.undo!.tagOps ??= {});
    else {
      // A call without a final receipt may have written its page: the undo would leave it out. Its receipt first.
      const open = [...Object.keys(j.pages).filter(s => ['pending', 'requested', 'unsent'].includes(j.pages[s].state!)),
        ...Object.keys(j.tagOps ?? {}).filter(s => ['pending', 'requested', 'unsent'].includes(j.tagOps![s].state))];
      if (open.length) {
        throw storeError('E_STORE_APPLY', `o apply ${j.id} tem chamada(s) sem recibo final, que podem ter gravado: ${[...new Set(open)].sort().join(', ')}. `
          + `Rode "archlens apply ${rel(dir)} --resume ${j.id}" e passe a resposta em --receipts; depois o --undo desfaz tudo o que foi gravado`);
      }
      const items = Object.entries(j.pages).filter(([, p]) => p.state === 'committed').map(([slug, p]): PageItem => {
        const b = j.before[slug];
        if (p.op === 'delete') return { slug, op: 'restore', content: b.content, expected: p.revision };
        if (b.content === null) return { slug, op: 'delete', expected: p.revision };
        return { slug, op: 'put', content: b.content, expected: p.revision };
      });
      if (!items.length) throw storeError('E_STORE_APPLY', `o apply ${j.id} não gravou nenhuma página: nada a desfazer`);
      // A page whose receipt had no revision is never written unguarded: it is read again first (see receipts).
      const known = items.filter(i => i.expected);
      const unknown = items.filter(i => !i.expected);
      // The tags back as they were, once a page's content is back (its receipts ask for them): on the ones the apply took
      // off, off the ones it added. Only pages the apply wrote, whose tag calls did not conflict.
      const inverse: (TagOp & { slug: string })[] = [];
      for (const [slug, p] of Object.entries(j.pages)) {
        if (p.state !== 'committed' || p.op !== 'put' || j.before[slug].content === null || j.tagOps?.[slug]?.state === 'revision_conflict') continue;
        for (const { tag, op } of j.tagOps?.[slug]?.done ?? []) inverse.push({ slug, tag, op: op === 'remove' ? 'add' : 'remove' });
        const was = new Set(tagsOf(j.before[slug].content));
        for (const tag of tagsOf(p.content)) if (!was.has(tag)) inverse.push({ slug, tag, op: 'remove' });
      }
      calls = [...writeCalls(known), ...unknown.map(i => getCall(i.slug, { deleted: i.op === 'restore' }))];
      for (const i of unknown) i.state = 'reread';
      j.undo = { pages: Object.fromEntries(items.map(({ slug, ...i }) => [slug, i])), tagOps: tagQueues(inverse) };
    }
    if (!calls.length) {
      const stuck = Object.keys(j.undo!.pages).filter(s => j.undo!.pages[s].state === 'revision_conflict').sort();
      throw storeError('E_STORE_APPLY', `o undo do apply ${j.id} não tem mais o que pedir: ${stuck.length ? `as página(s) ${stuck.join(', ')} mudaram no gbrain depois do apply e não são forçadas` : 'nada ficou por desfazer'}`);
    }
    j.state = 'undoing';
    const request = issue(j, 'undo', calls);
    saveJournal(j);
    return { id: j.id, request };
  }

  const remote: GbrainRemote = {
    /** Where a request goes without --out. */
    requestPath: req => join(dir, REMOTE, `${req.step}-request.json`),

    /**
     * The first list request of a pull. Every pull lists the metadata of all the archlens pages from the start: a delete
     * does not move a page's updated_at in gbrain, and a write stamps the time its transaction started, which may come
     * before a listing made while it ran. A page is fetched when it is new to the mirror or listed with another
     * updated_at than the last time; the pages not listed alive leave the mirror.
     */
    pull() {
      const req = request('list', [listCall(null)]);
      keep('pull', { request: req, listed: {}, deleted: [] });
      return req;
    },

    /** Takes the response to the pull request in flight: { request } (the next one) or { done: { fetched, removed } }. */
    pullIngest(responses) {
      const { state, results } = resultsOf('pull', responses);
      if (state.request.step === 'get') {
        const fetched = results.map((r, i) => pageOfResult(r, state.request.calls[i], i))
          .map(p => ({ slug: p.slug, revision: p.revision, content: p.content, gone: !!p.deleted_at }));
        const gone = fetched.filter(p => p.gone).map(p => p.slug);
        const listed = Object.fromEntries(Object.entries(state.listed!).filter(([slug]) => !gone.includes(slug)));
        return { done: commit({ fetched: fetched.filter(p => !p.gone), removed: [...state.removed!, ...gone], listed }) };
      }
      const rows = rowsOf(results[0], 0);
      const listed = { ...state.listed };
      const deleted = new Set(state.deleted);
      for (const row of rows) {
        if (!row.slug.startsWith(`${prefix}/`)) continue; // another base in the same brain
        if (row.deleted_at) { deleted.add(row.slug); delete listed[row.slug]; } else { listed[row.slug] = row.updated_at_iso; deleted.delete(row.slug); }
      }
      if (rows.length >= LIMIT) {
        const last = rows.at(-1)!;
        const req = request('list', [listCall({ since: last.updated_at_iso, slug: last.slug })]); // the next page of the listing
        keep('pull', { request: req, listed, deleted: [...deleted] });
        return { request: req };
      }
      const before = sync()?.pages ?? {};
      const revs = revisions();
      const known = new Set([...Object.keys(before), ...Object.keys(revs)]);
      const removed = [...new Set([...deleted, ...[...known].filter(s => !(s in listed))])].filter(s => known.has(s)).sort();
      const get = Object.keys(listed).filter(s => before[s] !== listed[s] || !(s in revs)).sort();
      if (!get.length) return { done: commit({ fetched: [], removed, listed }) };
      const req = request('get', get.map(slug => ({ tool: 'get_page', arguments: { slug, include_content: true, content_only: true, ...scope } })));
      keep('pull', { request: req, removed, listed });
      return { request: req };
    },

    /** The session check: who the MCP says we are, and the full tool surface (writing needs put_pages, delete_page, restore_page). */
    check() {
      const req = request('tools', [{ tool: 'whoami', arguments: {} }, { tool: 'request_tools', arguments: { surface: 'full' } }]);
      keep('check', { request: req });
      return req;
    },

    /** Takes the response to the check in flight and records in .archlens/session.json whether writing is allowed. */
    checkIngest(responses) {
      const { results: [who, tools] } = resultsOf('check', responses);
      if (who.error) throw responseError(`whoami falhou (o MCP "${store.server}" está configurado e conectado?): ${who.error}`);
      if (typeof (who.value as Identity | null | undefined)?.transport !== 'string') throw responseError('o resultado de whoami não tem "transport"');
      const identity = Object.fromEntries(['transport', 'client_id', 'client_name', 'token_name', 'scopes', 'source_id']
        .filter(k => (who.value as Identity)[k] !== undefined).map(k => [k, (who.value as Identity)[k]]));
      const surface = (tools.value as Surface | null | undefined)?.surface ?? null;
      const write = !tools.error && surface === 'full';
      const reason = write ? undefined : tools.error ?? (tools.value as Surface | null | undefined)?.reason ?? `conjunto de ferramentas "${surface ?? 'desconhecido'}"`;
      const session = { server: store.server, checkedAt: new Date().toISOString(), identity, surface, write, ...(reason ? { reason } : {}) };
      writeFilesAtomically(dir, new Map([[SESSION, json(session)]]));
      rmSync(pendingPath('check'), { force: true });
      return session;
    },

    /** apply <base> --receipts | --resume [id] | --undo [id] (see the apply section). */
    receipts,
    resume,
    undo,
  };

  const c: GbrainMcpConnector = {
    kind: 'gbrain', mode: 'mcp', writable: true, locator, versioning: 'object', supportsDocs: true, remote,
    describe: () => describe,
    read: async () => read(),
    readIfChanged: async stamp => changedSince(stamp, read()),
    readDoc: async id => docOf(read()?.docs, id),
    version: async () => read()?.version ?? null,
    /** The gbrain revision of each object's page as read with `snapshot` (null when the object is not in the base). */
    objectVersions(refs, snapshot) {
      const revs = (snapshot as Partial<StoredSnapshot> | null)?.revisions ?? {};
      return new Map([...refs].map(ref => { const slug = pageOf(ref, snapshot, prefix); return [ref, slug ? revs[slug] ?? null : null]; }));
    },
    history: async () => read()?.raw.changelog ?? [],
    /** The mirror's base as the vault reads it ({ base: { raw, notes, ctx }, files }), with the text people wrote; null when none. */
    async vault() { const { base, flat } = load(); return base && { base, files: flat }; },
    assertWrite: () => assertWrite(),
    apply: async (ops, opts) => apply(ops, opts),
    create,
  };
  return c;
}
