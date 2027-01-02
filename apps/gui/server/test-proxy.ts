// Between the connector and PostgreSQL, over TCP: a fall at the point the test chooses.
import { connect, createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

export interface TestProxy {
  port: number;
  /** Messages of the client, after it came in, since the last order. */
  sent: number;
  /** The connection falls before the n-th message of the client (from 1) gets there. */
  cutBefore(n: number): void;
  /** The commit of the next transaction that writes gets to the database (`arrives` false: not even that; `leaves`: the client falls at once, while the database still works on it), its answer does not come back, and nobody gets in again until up(). */
  loseCommit(opts?: { arrives?: boolean; leaves?: boolean }): void;
  /** Connections stay open and nothing passes. */
  hold(): void;
  /** Whoever is in falls, and nobody gets in. */
  down(): void;
  up(): void;
  /** Each message waits this much, as a network does. */
  delay(ms: number): void;
  close(): Promise<void>;
}

export async function testProxy(to: { host: string; port: number }): Promise<TestProxy> {
  const open = new Set<Socket>();
  let limit = Infinity, losing = false, arriving = true, leaving = false, held = false, closed = false, wait = 0;
  const drop = () => { for (const s of open) s.destroy(); };
  const later = (work: () => void) => { if (wait) setTimeout(work, wait); else work(); };
  const server = createServer(client => {
    if (closed) { client.destroy(); return; }
    const back = connect(to.port, to.host);
    for (const s of [client, back]) { open.add(s); s.setNoDelay(true).on('error', () => {}).on('close', () => { open.delete(s); client.destroy(); back.destroy(); }); }
    let deaf = false, inside = false, reading = false;
    let pending = Buffer.alloc(0);
    client.on('data', chunk => {
      if (held) return;
      if (!inside) { // the start and the password are not counted
        later(() => back.write(chunk));
        return;
      }
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 5 && pending.length >= 1 + pending.readInt32BE(1)) {
        const message = pending.subarray(0, 1 + pending.readInt32BE(1));
        pending = pending.subarray(message.length);
        if (++proxy.sent >= limit) { limit = Infinity; client.destroy(); back.destroy(); return; }
        const said = message[0] === 0x51 ? message.subarray(5, -1).toString() : '';
        if (said.startsWith('begin')) reading = said.includes('read only');
        if (losing && said === 'commit' && !reading) {
          losing = false; closed = true;
          if (!arriving) { client.destroy(); back.destroy(); return; }
          deaf = true;
          if (leaving) { client.removeAllListeners('close').destroy(); open.delete(client); }
        }
        later(() => back.write(message));
      }
    });
    back.on('data', chunk => {
      if (held) return;
      if (deaf) { client.destroy(); back.destroy(); return; } // the commit was answered: it is done
      // ReadyForQuery ends the way in
      if (!inside && chunk.length >= 6 && chunk[chunk.length - 6] === 0x5a) inside = true;
      later(() => client.write(chunk));
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const proxy: TestProxy = {
    port: (server.address() as AddressInfo).port, sent: 0,
    cutBefore(n) { limit = n; proxy.sent = 0; }, loseCommit({ arrives = true, leaves = false } = {}) { losing = true; arriving = arrives; leaving = leaves; }, hold() { held = true; },
    down() { closed = true; drop(); }, up() { closed = false; held = false; losing = false; limit = Infinity; proxy.sent = 0; }, delay(ms) { wait = ms; },
    close: () => new Promise(done => { drop(); server.close(() => done()); }),
  };
  return proxy;
}
