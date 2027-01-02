// The commands that need the GUI: its modules are only loaded by them, as the plugin goes without its dependencies.
import { failFrom } from './errors.ts';

const SERVER = new URL('../../../apps/gui/server/', import.meta.url);

/** A module of the GUI, by its path in apps/gui/server/. */
export async function fromGui<M>(file: string, root: URL = SERVER): Promise<M> {
  // import() takes a URL; its type only takes a string
  try { return await import(new URL(file, root) as unknown as string) as M; } catch (e) {
    if ((e as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw e;
    failFrom(new Error('faltam as dependências da GUI; na raiz do archlens, rode "npm --prefix apps/gui ci --omit=dev"'));
  }
}
