// What to say when the server starts, for "archlens serve" and for the server run directly.
import { envFileWarning } from './envfile.ts';
import { log } from './log.ts';
import type { GuiServer } from './app.ts';
import type { GuiConfig } from './config.ts';

export interface StartupLine { text: string; warn?: true }
const LOCAL = ['localhost', '127.0.0.1', '::1'];

/** The address first; then the login, what is off and why, and what whoever starts the server should know. */
export function startupLines({ config, srv }: { config: GuiConfig; srv: Pick<GuiServer, 'publicUrl' | 'provider' | 'askOff' | 'planChatOff'> & { internal?: GuiServer['internal'] } }): StartupLine[] {
  const lines: StartupLine[] = [{ text: `archlens GUI: ${srv.publicUrl}` }];
  const warn = (text: string) => { lines.push({ text: `aviso: ${text}`, warn: true }); };
  if (config.auth) lines.push({ text: `login: ${config.auth.issuer}` });
  if (srv.internal) lines.push({ text: `porta interna: http://${config.internal!.host}:${srv.internal.port} (/healthz, /readyz, /metrics)` });
  if (config.backup) lines.push({ text: `cópia das bases: a cada ${config.backup.everyHours} h em ${config.backup.dir}, guardando ${config.backup.keep}` });
  for (const w of config.warnings ?? []) warn(w);
  if (srv.askOff) warn(`busca em texto desligada: ${srv.askOff}`);
  if (srv.provider && config.llm) {
    const keyVar = config.llm.apiKeyEnv ?? (config.llm.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
    const from = process.env[keyVar] ? 'ambiente' : config.envFile;
    lines.push({ text: `busca em texto: ${srv.provider.name} ${srv.provider.model}${config.llm.auth === 'none' ? '' : ` (chave de ${keyVar}, ${from})`}` });
  }
  const exposed = config.envFile && envFileWarning(config.envFile);
  if (exposed) warn(exposed);
  if (srv.planChatOff) warn(`o planejamento edita pela tela, sem a conversa: ${srv.planChatOff}`);
  if (config.plan && !config.auth && !LOCAL.includes(config.host ?? 'localhost')) {
    warn(`o planejamento grava na base e o servidor escuta em ${config.host}; qualquer um que alcance a porta pode aplicar`);
  }
  return lines;
}

export const printStartup = (from: Parameters<typeof startupLines>[0]): void => {
  for (const { text, warn } of startupLines(from)) (warn ? log.warn : log.info)(text);
};
