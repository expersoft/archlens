// Importa um módulo do núcleo ou do servidor da GUI de uma raiz qualquer: o benchmark do PR também mede a base dele, que pode tê-los em .mjs.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {string} raiz repositório medido
 * @param {string} modulo caminho em `scripts/lib`, sem extensão (`store/index`)
 */
export const importarNucleo = (raiz, modulo) => importar(raiz, 'scripts/lib', modulo, 'o núcleo');

/**
 * @param {string} raiz repositório medido
 * @param {string} modulo caminho em `apps/gui/server`, sem extensão (`ask/scripted`)
 */
export const importarServidor = (raiz, modulo) => importar(raiz, 'apps/gui/server', modulo, 'o servidor da GUI');

async function importar(raiz, pasta, modulo, onde) {
  const arquivo = ['.ts', '.mjs'].map((ext) => join(raiz, pasta, modulo + ext)).find((f) => existsSync(f));
  if (!arquivo) throw new Error(`${onde} de ${raiz} não tem o módulo ${modulo} (procurado em .ts e .mjs)`);
  return import(pathToFileURL(arquivo).href);
}
