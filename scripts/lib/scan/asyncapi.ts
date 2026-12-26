// AsyncAPI: channels (topics/queues) the application publishes or subscribes. In 2.x the operation verbs are seen
// from the client: "subscribe" lists what the application sends, "publish" what it receives. 3.x says send/receive.
import type { Fact } from './index.ts';
import type { SourceDoc } from './yaml.ts';

interface Message { message?: { name?: string } }
/** 2.x has the operations inside the channels; 3.x, apart. */
interface AsyncApi {
  asyncapi?: unknown; channels?: Record<string, { subscribe?: Message; publish?: Message; address?: string } | null>;
  operations?: Record<string, { channel?: { $ref?: string }; action?: string } | null>;
}

export function asyncapiFacts(path: string, doc: SourceDoc): Fact[] {
  // Not checked: a file of another shape may throw here, and the scan reports it as unreadable.
  const d = doc.data as AsyncApi;
  const facts: Fact[] = [];
  if (String(d.asyncapi).startsWith('2')) {
    for (const [name, ch] of Object.entries(d.channels ?? {})) {
      const at = { file: path, line: doc.lineOf('channels', name) };
      if (ch?.subscribe) facts.push({ kind: 'channel', name, action: 'publish', ...msg(ch.subscribe), at });
      if (ch?.publish) facts.push({ kind: 'channel', name, action: 'subscribe', ...msg(ch.publish), at });
    }
  } else {
    for (const [opId, op] of Object.entries(d.operations ?? {})) {
      const key = String(op?.channel?.$ref ?? '').split('/').at(-1)!;
      const name = d.channels?.[key]?.address ?? key;
      if (!name || !['send', 'receive'].includes(op!.action!)) continue;
      facts.push({ kind: 'channel', name, action: op!.action === 'send' ? 'publish' : 'subscribe', at: { file: path, line: doc.lineOf('operations', opId) } });
    }
  }
  return facts;
}
const msg = (op: Message): { message?: string } => (op.message?.name ? { message: op.message.name } : {});
