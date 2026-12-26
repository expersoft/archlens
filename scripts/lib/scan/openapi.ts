// OpenAPI / Swagger: one application interface per document.
import type { Fact } from './index.ts';
import type { SourceDoc } from './yaml.ts';

type Operation = { tags?: string[] };
interface OpenApi {
  info?: { title?: string; version?: unknown }; paths?: Record<string, Record<string, Operation> | null>;
  servers?: { url?: string }[]; host?: string; schemes?: string[]; basePath?: string;
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];

// user:password@ in a server url never reaches the inventory
const noUserinfo = (u: unknown) => String(u).replace(/^([a-z][a-z0-9+.-]*:\/\/)?[^@/\s]+@/i, '$1');

export function openapiFacts(path: string, doc: SourceDoc): Fact[] {
  // Not checked: a file of another shape may throw here, and the scan reports it as unreadable.
  const d = doc.data as OpenApi;
  const ops = Object.values(d.paths ?? {}).flatMap(p => METHODS.filter(m => p?.[m]).map(m => p![m]));
  const servers = d.servers ? d.servers.map(s => s.url) : d.host ? [`${(d.schemes ?? ['https'])[0]}://${d.host}${d.basePath ?? ''}`] : [];
  return [{
    kind: 'api', title: d.info?.title ?? path, version: String(d.info?.version ?? ''), servers: servers.map(noUserinfo), operations: ops.length,
    tags: [...new Set(ops.flatMap(o => o.tags ?? []))], at: { file: path, line: doc.lineOf('info', 'title') },
  }];
}
