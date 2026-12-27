// Where the knowledge base lives and how to read and write it. Only this module and its adapters touch base
// files. Each adapter is a connector (contract.ts): describe(), read(), readIfChanged(), version(), apply()…
import { existsSync, statSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, relative, basename, extname } from 'node:path';
import { jsonConnector, readJson, storeKind, MANIFEST } from './folder.ts';
import { legacyConnector } from './legacy.ts';
import { markdownConnector } from './markdown.ts';
import { gbrainGitConnector } from './gbrain-git.ts';
import { gbrainMcpConnector } from './gbrain-mcp.ts';
import { storeError } from './errors.ts';
import { validateStore } from './config.ts';
import type { GitStore, McpStore } from './config.ts';
import type { GbrainMcpConnector } from './gbrain-mcp.ts';
import type { Connector, Locator } from './contract.ts';

type Resolved = Locator & { exists: boolean; docPath: string };
/** Any connector, with what only the gbrain ones have (`remote`, `mode` and `assertWrite`: only in MCP mode). */
export type OpenedStore = Connector & Partial<Pick<GbrainMcpConnector, 'mode' | 'remote' | 'vault' | 'assertWrite'>>;
type ManifestFile = { store?: Record<string, unknown> };

export { storeError, MANIFEST };

const BLOCK_RE = /```archlens-json/;
const rel = (p: string) => relative(process.cwd(), p) || '.';

/** The `source:` of a document's frontmatter (LF or CRLF line endings), or null. */
export function frontmatterSource(md: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  const line = fm && /^source:[ \t]*(.+?)\r?$/m.exec(fm[1]);
  return line ? line[1].trim().replace(/^"(.*)"$/, '$1') : null;
}

const folderAt = (path: string, docPath?: string): Resolved => ({
  kind: 'folder', path, exists: existsSync(join(path, MANIFEST)), docPath: docPath ?? join(dirname(path), 'ARCHITECTURE.md'),
});

const NOT_BASE_MD = (arg: string) => `${arg} não é uma base archlens (nem bloco archlens-json, nem "source:" no cabeçalho). `
  + 'Para começar uma base a partir dele, trate o conteúdo como texto livre (delta) e rode '
  + '"archlens plan architecture/ delta.json --out plano.json".';

/**
 * A folder as a base: with the manifest it is one; missing or empty it can become one (only with `create`);
 * anything else is refused, so the CLI never writes a base into a folder that holds other things.
 */
function folderBase(p: string, { create, label = rel(p), docPath, missing = `base não encontrada: ${label}` }: { create: boolean; label?: string; docPath?: string; missing?: string }): Resolved {
  if (existsSync(join(p, MANIFEST))) return folderAt(p, docPath);
  const empty = !existsSync(p) || (statSync(p).isDirectory() && !readdirSync(p).length);
  if (!empty) throw storeError('E_STORE_NOT_BASE', `${label} não é uma base archlens (falta ${MANIFEST}) e não está vazia`);
  if (create) return folderAt(p, docPath);
  throw storeError('E_STORE_NOT_FOUND', missing);
}

export function resolveBase(arg?: string | null, { cwd = process.cwd(), create = false }: { cwd?: string; create?: boolean } = {}): Resolved {
  if (arg == null) return discover(resolve(cwd), create);
  const p = resolve(cwd, arg);
  const ext = extname(p).toLowerCase();
  if (basename(p) === MANIFEST) return folderAt(dirname(p));
  if (ext === '.md') {
    if (!existsSync(p)) return folderBase(join(dirname(p), 'architecture'), { create, docPath: p, missing: `arquivo não encontrado: ${arg}` });
    const text = readFileSync(p, 'utf8');
    const src = frontmatterSource(text);
    if (src) return folderBase(resolve(dirname(p), src), { create, docPath: p, missing: `a fonte apontada por ${arg} (${src}) não existe` });
    if (BLOCK_RE.test(text)) return { kind: 'legacy', path: p, exists: true, docPath: p };
    throw storeError('E_STORE_NOT_BASE', NOT_BASE_MD(arg));
  }
  if (ext === '.json') {
    if (!existsSync(p)) throw storeError('E_STORE_NOT_FOUND', `arquivo não encontrado: ${arg}`);
    return { kind: 'legacy', path: p, exists: true, docPath: join(dirname(p), 'ARCHITECTURE.md') };
  }
  return folderBase(p, { create, label: arg });
}

/** Walks up from cwd: first architecture/archlens.json, then ARCHITECTURE.md. */
function discover(cwd: string, create: boolean): Resolved {
  const up = function* () { for (let d = cwd; ; d = dirname(d)) { yield d; if (dirname(d) === d) return; } };
  for (const d of up()) if (existsSync(join(d, 'architecture', MANIFEST))) return folderAt(join(d, 'architecture'));
  for (const d of up()) if (existsSync(join(d, 'ARCHITECTURE.md'))) return resolveBase(join(d, 'ARCHITECTURE.md'), { cwd, create });
  return folderBase(join(cwd, 'architecture'), {
    create, missing: `nenhuma base encontrada (architecture/${MANIFEST} ou ARCHITECTURE.md) a partir de ${rel(cwd)}; informe o caminho`,
  });
}

const legacyError = (locator: Locator) => () => storeError('E_STORE_LEGACY',
  `esta base está no formato antigo (bloco archlens-json no .md); rode "archlens migrate ${rel(locator.path)}" para convertê-la para a pasta architecture/`);

/** The connector `store.kind` names in the manifest (json when there is no manifest or no store). */
function folderKind(dir: string) {
  const p = join(dir, MANIFEST);
  return existsSync(p) ? storeKind(readJson(p) as ManifestFile, rel(p)) : 'json';
}

/** `env`: the environment of the git a connector runs, process.env by default. */
export interface StoreContext { env?: NodeJS.ProcessEnv }

export function openStore(locator: Locator, { env }: StoreContext = {}): OpenedStore {
  if (locator.kind !== 'folder') return legacyConnector(locator, { describe: `${rel(locator.path)} (formato antigo)`, error: legacyError(locator) });
  const kind = folderKind(locator.path);
  if (kind === 'markdown') return markdownConnector(locator, `${rel(locator.path)}/ (markdown)`);
  if (kind === 'gbrain') {
    const store = validateStore((readJson(join(locator.path, MANIFEST)) as ManifestFile).store) as GitStore | McpStore;
    const describe = `${rel(locator.path)}/ (gbrain ${store.mode})`;
    return store.mode === 'mcp' ? gbrainMcpConnector(locator, store, { describe }) : gbrainGitConnector(locator, store, { describe, env });
  }
  return jsonConnector(locator, `${rel(locator.path)}/`);
}

/** Rejects with the connector's own refusal when it cannot write (the old .md base). */
export async function assertWritable(store: Connector): Promise<void> {
  if (!store.writable) await store.apply([]);
}
