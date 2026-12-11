// Gestos da CLI medidos como o usuário os dispara: um processo `node scripts/archlens.mjs ...` por rodada (P05).
// `raiz` é o repositório medido; o código de saída diferente de 0 (ou o estouro do limite) vira `{ erro }`.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { medir } from './medir.mjs';

const executar = promisify(execFile);
const DEZ_MINUTOS = 600000;

/** Roda um comando da CLI de `raiz`; falha com a saída de erro do comando. */
async function cli(raiz, args) {
  try {
    await executar(process.execPath, [join(raiz, 'scripts/archlens.mjs'), ...args], { timeout: DEZ_MINUTOS, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const detalhe = (e.stderr || e.stdout || e.message || '').toString().trim().split('\n').slice(-3).join(' | ');
    throw new Error(`archlens ${args[0]}: ${e.code === 'ETIMEDOUT' || e.killed ? 'passou de 10 min' : `saída ${e.code}`} ${detalhe}`.trim());
  }
}

/**
 * Mede os gestos da CLI, nesta ordem: cli-validate, cli-resolve, cli-render, cli-build, cli-plan, cli-apply.
 * `visao` é a visão salva de cli-resolve e cli-render. O delta é o `delta.json` ao lado da pasta da base; o apply
 * roda sobre uma cópia da base por rodada (feita fora do tempo) com o plano gerado por cli-plan.
 * @returns {Promise<Array<{ gesto: string, frio: object, orcamento: null }>>}
 */
export async function gestosCli({ caminhoBase, raiz, repeticoes = 5, aquecimento = 1, limiteMs = DEZ_MINUTOS, visao = 'paisagem' }) {
  const opcoes = { repeticoes, aquecimento, limiteMs };
  const delta = join(dirname(caminhoBase), 'delta.json');
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-cli-'));
  // saída própria de cada rodada, apagada fora do tempo
  const saida = (nome) => {
    const dir = mkdtempSync(join(tmp, `${nome}-`));
    return { dir, limpar: () => rmSync(dir, { recursive: true, force: true }) };
  };
  const gesto = (nome, rodar) => async () => ({ gesto: nome, frio: await medir(rodar, opcoes), orcamento: null });
  const plano = join(tmp, 'plano-apply', 'plano.json');
  const rodadas = aquecimento + repeticoes;
  const copias = [];

  const passos = [
    gesto('cli-validate', () => cli(raiz, ['validate', caminhoBase])),
    gesto('cli-resolve', () => cli(raiz, ['resolve', caminhoBase, '--view', visao])),
    gesto('cli-render', async () => {
      const s = saida('render');
      await cli(raiz, ['render', caminhoBase, '--view', visao, '--out', join(s.dir, 'visao.html')]);
      return s.limpar;
    }),
    gesto('cli-build', async () => {
      const s = saida('build');
      await cli(raiz, ['build', caminhoBase, '--out-dir', s.dir]);
      return s.limpar;
    }),
    gesto('cli-plan', async () => {
      const s = saida('plan');
      await cli(raiz, ['plan', caminhoBase, delta, '--out', join(s.dir, 'plano.json')]);
      return s.limpar;
    }),
    // as cópias e o plano saem fora do tempo; sem o plano (cli-plan falhou) a rodada de apply falha
    async () => {
      try {
        mkdirSync(dirname(plano), { recursive: true });
        await cli(raiz, ['plan', caminhoBase, delta, '--out', plano]);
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
        return cli(raiz, ['apply', copias[i], plano]);
      })();
    },
  ];

  const resultados = [];
  try {
    for (const passo of passos) resultados.push(await passo());
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return resultados;
}
