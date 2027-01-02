// The port for who runs the server: whether it is alive, whether it can take requests, and what it counts. No login and no
// check of the Host: it is not for the network of the people, and says nothing of what the bases hold.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BaseStatus } from './bases.ts';
import type { Metrics } from './metrics.ts';

export interface InternalOptions { port: number; host: string; bases: () => BaseStatus[]; metrics: Metrics }
export interface Internal {
  port: number;
  /** The first load of the bases ended. */
  loaded(): void;
  /** From here on, /readyz is 503. */
  stopping(): void;
  close(): Promise<void>;
}

/** The message of an error may name paths of this machine: only its code. */
const told = ({ id, ok, loading, error, lost }: BaseStatus) => ({ id, ...(ok ? { ok } : {}), ...(lost ? { lost: true } : ok ? {} : loading ? { loading } : { error: /^E_\w+/.exec(error ?? '')?.[0] ?? 'erro' }) });

export async function startInternal({ port: wanted, host, bases, metrics }: InternalOptions): Promise<Internal> {
  let serving = false;
  const answers: Record<string, () => Promise<[status: number, type: string, body: string]>> = {
    '/healthz': async () => [200, 'application/json', '{"ok":true}'],
    '/readyz': async () => {
      const list = bases();
      const ready = serving && list.some(b => b.ok || b.lost); // starting this server again would not bring the contact back
      return [ready ? 200 : 503, 'application/json', JSON.stringify({ ready, bases: list.map(told) })];
    },
    '/metrics': async () => [200, metrics.contentType, await metrics.text()],
  };
  const server = createServer(async (req, res) => {
    const say = (status: number, type = 'text/plain', body = '') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body); };
    const path = req.url!.split('?')[0]!;
    if (!Object.hasOwn(answers, path)) return say(404);
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(405);
    try { say(...await answers[path]!()); } catch { say(500); }
  });
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(wanted, host, ok); });
  let over = false;
  return {
    port: (server.address() as AddressInfo).port,
    loaded() { serving = !over; },
    stopping() { over = true; serving = false; },
    async close() {
      const closed = new Promise<void>(done => { server.close(() => done()); });
      server.closeAllConnections();
      await closed;
    },
  };
}
