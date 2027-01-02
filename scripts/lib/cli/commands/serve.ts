// serve: the GUI over a base, or several (--config).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fail, failFrom } from '../errors.ts';
import { openFile } from '../files.ts';
import type { GuiServer } from '../../../../apps/gui/server/app.ts';
import type { GuiConfig } from '../../../../apps/gui/server/config.ts';
import type { Command } from '../command.ts';

interface LlmArgs { provider?: string; model?: string; endpoint?: string }

export const command: Command = {
  name: 'serve', base: 'none',
  async run({ args, file }) {
    // import() takes a URL; its type only takes a string
    const gui = await import(new URL('../../../../apps/gui/server/index.ts', import.meta.url) as unknown as string) as typeof import('../../../../apps/gui/server/index.ts');
    const { createBaseRegistry } = await import(new URL('../../../../apps/gui/server/bases.ts', import.meta.url) as unknown as string) as typeof import('../../../../apps/gui/server/bases.ts');
    const dist = process.env.ARCHLENS_GUI_DIST ?? gui.DIST_DIR;
    if (!existsSync(join(dist, 'index.html'))) fail('a GUI não está construída; rode "npm run gui:build" na raiz do archlens');
    const str = (v: string | true | undefined) => (v && v !== true ? v : undefined);
    let port: number | undefined;
    if (args.port !== undefined) {
      port = Number(args.port);
      if (args.port === true || !Number.isInteger(port) || port < 0 || port > 65535) fail('--port aceita um número de 0 a 65535');
    }
    let llm: LlmArgs | undefined;
    if (args.llm !== undefined) {
      llm = { provider: str(args.llm) };
      if (str(args.model)) llm.model = args.model as string;
      if (str(args.endpoint)) llm.endpoint = args.endpoint as string;
    }
    let config: GuiConfig;
    try { config = gui.loadConfig({ file: str(args.config), base: str(file), port, host: str(args.host), llm, envFile: str(args['env-file']), plan: args.plan === true || args.plan === 'true', noAuth: args['no-auth'] !== undefined }); } catch (e) { failFrom(e); }
    if (!config.bases.length) fail('uso: archlens serve <base> [--port N] [--host H] [--open] [--llm anthropic|openai [--model M] [--endpoint URL] [--env-file PATH] [--plan]]\n      archlens serve --config archlens-gui.json [--port N]');
    gui.setLogFormat(config.log?.format ?? 'text');
    const registry = createBaseRegistry(config);
    let srv: GuiServer;
    try { srv = await gui.startServer({ config, staticDir: dist, registry }); } catch (e) { failFrom(e); }
    gui.printStartup({ config, srv });
    if (args.open) openFile(srv.publicUrl);
    let stopping = false;
    const stop = (signal: NodeJS.Signals) => {
      if (stopping) {
        // process.exit() waits for the workers, and one may be held by a git that never ends; the signal itself does not
        process.removeAllListeners(signal);
        process.kill(process.pid, signal);
        return;
      }
      stopping = true;
      setTimeout(() => gui.log.warn('esperando o que está em curso numa base terminar; Ctrl+C de novo sai sem esperar'), 1000).unref();
      void srv.close(registry.close()).finally(() => process.exit(0));
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    // The address is out already: a base that cannot be opened ends the server only now.
    await srv.ready;
    if (stopping) return 0;
    const bases = registry.list();
    // One out of reach is not wrong: it opens by itself.
    for (const b of bases) if (b.lost) gui.log.warn(`aviso: sem contato com a base "${b.id}"; o servidor continua tentando`);
    const bad = args.config ? (bases.some(b => b.ok || b.lost) ? null : bases[0]) : bases.find(b => !b.ok && !b.lost);
    if (!bad) return 0;
    const why = bad.error ?? 'nenhuma base válida';
    // With the internal port, /readyz says it and whoever runs the server waits: the base is read again until it opens.
    if (!config.internal) fail(why);
    gui.log.warn(`aviso: nenhuma base aberta; o servidor continua tentando: ${why}`);
    return 0;
  },
};
