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
    const registry = createBaseRegistry(config);
    let srv: GuiServer;
    try { srv = await gui.startServer({ config, staticDir: dist, registry }); } catch (e) { failFrom(e); }
    console.log(`archlens GUI: ${srv.publicUrl}`);
    if (config.auth) console.log(`login: ${config.auth.issuer}`);
    for (const w of config.warnings ?? []) console.warn(`aviso: ${w}`);
    if (srv.askOff) console.warn(`aviso: busca em texto desligada: ${srv.askOff}`);
    if (srv.provider && config.llm) {
      const keyVar = config.llm.apiKeyEnv ?? (config.llm.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
      const from = process.env[keyVar] ? 'ambiente' : config.envFile;
      console.log(`busca em texto: ${srv.provider.name} ${srv.provider.model}${config.llm.auth === 'none' ? '' : ` (chave de ${keyVar}, ${from})`}`);
      const warn = config.envFile && gui.envFileWarning(config.envFile);
      if (warn) console.warn(`aviso: ${warn}`);
    }
    if (srv.planOff) console.warn(`aviso: modo Planejar desligado: ${srv.planOff}`);
    else if (config.plan && !config.auth && !['localhost', '127.0.0.1', '::1'].includes(config.host ?? 'localhost')) {
      console.warn(`aviso: o modo Planejar grava na base e o servidor escuta em ${config.host}; qualquer um que alcance a porta pode aplicar`);
    }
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
      setTimeout(() => console.warn('esperando o que está em curso numa base terminar; Ctrl+C de novo sai sem esperar'), 1000).unref();
      void Promise.all([registry.close(), srv.close()]).finally(() => process.exit(0));
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    // The address is out already: a base that cannot be opened ends the server only now.
    await srv.ready;
    if (stopping) return 0;
    const bases = registry.list();
    const bad = args.config ? (bases.some(b => b.ok) ? null : bases[0]) : bases.find(b => !b.ok);
    if (bad) fail(bad.error ?? 'nenhuma base válida');
    return 0;
  },
};
