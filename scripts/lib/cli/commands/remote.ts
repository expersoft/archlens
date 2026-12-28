// remote: a gbrain base in MCP mode: the mirror and the session, by requests to the agent.
import { validateStore } from '../../store/config.ts';
import { gbrainMcpConnector } from '../../store/gbrain-mcp.ts';
import { openBase } from '../base.ts';
import { fail, failFrom } from '../errors.ts';
import { atomicWrite, readJson, relPath } from '../files.ts';
import type { McpStore } from '../../store/config.ts';
import type { Pulled, RemoteRequest, RemoteResponse, Session } from '../../store/gbrain-mcp.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'remote', base: 'none',
  async run({ args, file }) {
    const usage = 'uso: archlens remote <base> pull [--out pedido.json] | pull --ingest <resposta.json…> [--out pedido.json] | check [--out pedido.json] | check --ingest <resposta.json…>\n'
      + '  base local que vai para o gbrain (store convert --mode mcp): archlens remote <base> check --server S [--prefix P] [--out pedido.json] | check --server S [--prefix P] --ingest <resposta.json…>';
    const action = args._[2];
    if (!file || !['pull', 'check'].includes(action) || args.ingest === true || args.out === true) fail(usage);
    let store = openBase(file);
    // The session check also works on a local base about to be converted: --server names the MCP server.
    if (!store.remote && action === 'check' && typeof args.server === 'string' && store.kind !== 'gbrain') {
      store = gbrainMcpConnector(store.locator, validateStore({ kind: 'gbrain', mode: 'mcp', server: args.server, ...(typeof args.prefix === 'string' ? { prefix: args.prefix } : {}) }) as McpStore);
    }
    if (!store.remote) fail(`E_STORE_UNSUPPORTED: ${store.describe()} não é uma base gbrain no modo mcp; "archlens remote" só vale para ela`);
    const responses = args.ingest ? [args.ingest, ...args._.slice(3)].map(readJson) as RemoteResponse[] : null;
    let res: { request?: RemoteRequest; done?: Pulled; session?: Session };
    try {
      if (action === 'pull') res = responses ? store.remote.pullIngest(responses) : { request: store.remote.pull() };
      else res = responses ? { session: store.remote.checkIngest(responses) } : { request: store.remote.check() };
    } catch (e) { failFrom(e); }
    if (res.request) {
      const out = typeof args.out === 'string' ? args.out : store.remote.requestPath(res.request);
      atomicWrite(out, JSON.stringify(res.request, null, 2) + '\n');
      console.log(`✓ pedido "${res.request.step}" em ${relPath(out)}: ${res.request.calls.length} chamada(s) ao MCP do gbrain`);
      console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${res.request.id}", "results": [...] }; `
        + `depois rode "archlens remote ${file} ${action} --ingest <resposta.json>"`);
    } else if (res.done) {
      console.log(`✓ espelho de ${store.describe()} em dia: ${res.done.fetched.length} página(s) lidas, ${res.done.removed.length} removida(s)`);
    } else {
      const s = res.session!;
      console.log(`✓ sessão do MCP conferida (${s.identity.transport}); gravar pelo MCP ${s.write ? 'liberado (conjunto completo de ferramentas)'
        : `não liberado (${s.reason}): pull, plan, show e query funcionam; para gravar, o servidor precisa permitir o conjunto completo, ou use o modo git`}`);
    }
    return 0;
  },
};
