// Gestos da CLI medidos como o usuário os dispara: um processo `node scripts/archlens.mjs ...` por rodada (P05).
// `raiz` é o repositório medido; o código de saída diferente de 0 (ou o estouro do limite) vira `{ erro }`.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { medir, orcamentoDe } from './medir.mjs';

const executar = promisify(execFile);
const DEZ_MINUTOS = 600000;

/** Os gestos da CLI, na ordem em que são medidos. */
export const GESTOS_CLI = ['cli-validate', 'cli-resolve', 'cli-render', 'cli-build', 'cli-plan', 'cli-apply'];

/**
 * Roda um comando da CLI de `raiz`, morto ao passar de `limiteMs`; falha com a saída de erro do comando. `aceitas` são
 * as saídas diferentes de 0 que não são falha (o build sai com 3 quando a conferência visual acha avisos, mas gravou tudo).
 */
async function rodarCli(raiz, args, limiteMs, aceitas = []) {
  try {
    return await executar(process.execPath, [join(raiz, 'scripts/archlens.mjs'), ...args], { timeout: limiteMs, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    if (!e.killed && aceitas.includes(e.code)) return e;
    const detalhe = (e.stderr || e.stdout || e.message || '').toString().trim().split('\n').slice(-3).join(' | ');
    throw new Error(`archlens ${args[0]}: ${e.code === 'ETIMEDOUT' || e.killed ? `passou de ${limiteMs} ms` : `saída ${e.code}`} ${detalhe}`.trim());
  }
}

/**
 * Mede os gestos da CLI na ordem de `GESTOS_CLI`; `gestos` restringe a medição a alguns deles.
 * `visao` é a visão salva de cli-resolve e cli-render. Cada comando é morto ao passar de `limiteMs`. O delta é o
 * `delta.json` ao lado da pasta da base; o apply roda sobre uma cópia da base por rodada (feita fora do tempo) com o
 * plano gerado pelo comando plan.
 * cli-render e cli-build dizem quantas visões saíram como mapa resumido (`mapas`).
 * @returns {Promise<Array<{ gesto: string, frio: object, orcamento: number|null, mapas?: number }>>}
 */
export async function gestosCli({ caminhoBase, raiz, faixa, repeticoes = 5, aquecimento = 1, limiteMs = DEZ_MINUTOS, visao = 'paisagem', gestos = GESTOS_CLI }) {
  const desconhecido = gestos.find((g) => !GESTOS_CLI.includes(g));
  if (desconhecido) throw new Error(`gesto desconhecido: ${desconhecido}`);
  const opcoes = { repeticoes, aquecimento, limiteMs };
  const delta = join(dirname(caminhoBase), 'delta.json');
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-cli-'));
  // saída própria de cada rodada, apagada fora do tempo
  const saida = (nome) => {
    const dir = mkdtempSync(join(tmp, `${nome}-`));
    return { dir, limpar: () => rmSync(dir, { recursive: true, force: true }) };
  };
  const gesto = (nome, rodar) => async () => ({ gesto: nome, frio: await medir(rodar, opcoes), orcamento: orcamentoDe(nome, faixa) });
  const cli = (args, aceitas) => rodarCli(raiz, args, limiteMs, aceitas);
  const plano = join(tmp, 'plano-apply', 'plano.json');
  const rodadas = aquecimento + repeticoes;
  const copias = [];
  const mapas = {};
  const contarMapas = ({ stdout, stderr }) => `${stdout}\n${stderr}`.split('\n').filter((l) => /^\s*aviso: ".*": Mapa resumido:/.test(l)).length;

  const passos = {
    'cli-validate': gesto('cli-validate', () => cli(['validate', caminhoBase])),
    'cli-resolve': gesto('cli-resolve', () => cli(['resolve', caminhoBase, '--view', visao])),
    'cli-render': gesto('cli-render', async () => {
      const s = saida('render');
      mapas['cli-render'] = contarMapas(await cli(['render', caminhoBase, '--view', visao, '--out', join(s.dir, 'visao.html')]));
      return s.limpar;
    }),
    'cli-build': gesto('cli-build', async () => {
      const s = saida('build');
      mapas['cli-build'] = contarMapas(await cli(['build', caminhoBase, '--out-dir', s.dir], [3]));
      return s.limpar;
    }),
    'cli-plan': gesto('cli-plan', async () => {
      const s = saida('plan');
      await cli(['plan', caminhoBase, delta, '--out', join(s.dir, 'plano.json')]);
      return s.limpar;
    }),
    // as cópias e o plano saem fora do tempo; sem o plano (o comando plan falhou) a rodada de apply falha
    'cli-apply': async () => {
      try {
        mkdirSync(dirname(plano), { recursive: true });
        await cli(['plan', caminhoBase, delta, '--out', plano]);
        for (let i = 0; i < rodadas; i++) {
          const dir = join(tmp, `copia-${i}`, 'architecture');
          cpSync(caminhoBase, dir, { recursive: true });
          copias.push(dir);
        }
      } catch {
        // o gesto mede e devolve o erro abaixo
      }
      return gesto('cli-apply', (i) => {
        if (!existsSync(plano) || !copias[i]) throw new Error('cli-apply: sem plano ou sem cópia da base');
        return cli(['apply', copias[i], plano]);
      })();
    },
  };

  const resultados = [];
  try {
    for (const nome of GESTOS_CLI.filter((g) => gestos.includes(g))) {
      const r = await passos[nome]();
      resultados.push(nome in mapas && !r.frio.erro ? { ...r, mapas: mapas[nome] } : r);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return resultados;
}
