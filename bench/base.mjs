// Grava o modelo sintético (bench/gerar.mjs) como base archlens, em json ou markdown (P05).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importarNucleo } from './modulo.mjs';

const RAIZ_PADRAO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Cria `<dir>/architecture` com `archlens init`, grava o modelo num único apply e escreve `<dir>/delta.json`.
 * @param {string} dir pasta do projeto
 * @param {{ elementos: object[], relacoes: object[], visoes: object[], delta: object }} modelo
 * @param {{ conector: 'json'|'markdown', raiz?: string, nome?: string }} opcoes `raiz`: repositório cuja CLI e cujo store são usados
 * @returns {Promise<string>} caminho absoluto da pasta architecture
 */
export async function gravarBase(dir, modelo, { conector, raiz = RAIZ_PADRAO, nome = 'sintética' }) {
  const projeto = resolve(dir);
  const base = join(projeto, 'architecture');
  mkdirSync(projeto, { recursive: true });
  execFileSync(process.execPath, [join(raiz, 'scripts/archlens.mjs'), 'init', base, '--store', conector, '--name', `Bench ${nome}`], { encoding: 'utf8' });
  const { openStore, resolveBase } = await importarNucleo(raiz, 'store/index');
  const store = openStore(resolveBase(base));
  await store.apply([
    ...modelo.elementos.map((element) => ({ op: 'upsertElement', element })),
    ...modelo.relacoes.map((relationship) => ({ op: 'upsertRelationship', relationship })),
    ...modelo.visoes.map((view) => ({ op: 'putView', view })),
  ], { baseVersion: await store.version() });
  writeFileSync(join(projeto, 'delta.json'), JSON.stringify(modelo.delta, null, 2) + '\n');
  return base;
}
