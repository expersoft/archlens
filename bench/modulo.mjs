// Importa um módulo do núcleo de uma raiz qualquer: o benchmark do PR também mede a base dele, que pode ter o núcleo em .mjs.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {string} raiz repositório medido
 * @param {string} modulo caminho em `scripts/lib`, sem extensão (`store/index`)
 */
export async function importarNucleo(raiz, modulo) {
  const arquivo = ['.ts', '.mjs'].map((ext) => join(raiz, 'scripts/lib', modulo + ext)).find((f) => existsSync(f));
  if (!arquivo) throw new Error(`o núcleo de ${raiz} não tem o módulo ${modulo} (procurado em .ts e .mjs)`);
  return import(pathToFileURL(arquivo).href);
}
