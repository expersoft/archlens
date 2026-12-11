#!/usr/bin/env node
// Executor do benchmark (P05): gera as bases, mede os gestos e grava o resultado em JSON; imprime a tabela no fim.
// Uso: node bench/run.mjs [--faixa pequena|media|grande]… [--conector json|markdown]… [--nivel 1|2]… [--repeticoes N]
//      [--limite ms] [--excluir gesto]… [--raiz DIR] [--out arquivo.json] [--guardar-base DIR]
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem, type as tipoSo, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarBase } from './base.mjs';
import { GESTOS_CLI, gestosCli } from './cli.mjs';
import { medirConcorrencia } from './concorrencia.mjs';
import { FAIXAS, gerarModelo } from './gerar.mjs';
import { orcamentoDe } from './medir.mjs';
import { GESTOS_NAVEGADOR, gestosNavegador } from './navegador.mjs';
import { GESTOS, gestosServidor } from './servidor.mjs';

const RAIZ_PADRAO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONECTORES = ['json', 'markdown'];
const NIVEIS = [1, 2];
const DEZ_MINUTOS = 600000;
/** Os nomes que `excluir` aceita. */
const EXCLUIVEIS = new Set([...GESTOS, ...GESTOS_CLI, ...GESTOS_NAVEGADOR, 'concorrencia']);

function conferirExclusoes(excluir) {
  const desconhecido = excluir.find((g) => !EXCLUIVEIS.has(g));
  if (desconhecido) throw new Error(`gesto desconhecido em --excluir: ${desconhecido} (use ${[...EXCLUIVEIS].join(', ')})`);
}

/** As visões salvas da base leve: as que os gestos clicam, sem a paisagem (e sem as outras unidades, pesadas na grande). */
const visoesLeves = (alvos) => ['interseccao', 'contexto-comum', 'contexto-central', 'contexto-extra', `unidade-${alvos.unidades[0]}`];

/** Lê as opções da linha de comando; só o que foi dado aparece no objeto. */
export function lerOpcoes(argv) {
  const o = {};
  const lista = (k, v) => { o[k] = [...(o[k] ?? []), v]; };
  for (let i = 0; i < argv.length; i++) {
    const nome = argv[i];
    const valor = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${nome} pede um valor`);
      return v;
    };
    const inteiro = () => {
      const v = Number(valor());
      if (!Number.isInteger(v) || v < 1) throw new Error(`${nome} pede um inteiro positivo`);
      return v;
    };
    switch (nome) {
      case '--faixa': {
        const v = valor();
        if (!FAIXAS[v]) throw new Error(`faixa desconhecida: ${v} (use ${Object.keys(FAIXAS).join(', ')})`);
        lista('faixas', v);
        break;
      }
      case '--conector': {
        const v = valor();
        if (!CONECTORES.includes(v)) throw new Error(`conector desconhecido: ${v} (use ${CONECTORES.join(', ')})`);
        lista('conectores', v);
        break;
      }
      case '--nivel': {
        const v = Number(valor());
        if (!NIVEIS.includes(v)) throw new Error(`nível desconhecido: ${argv[i]} (use 1 ou 2)`);
        lista('niveis', v);
        break;
      }
      case '--repeticoes': o.repeticoes = inteiro(); break;
      case '--limite': o.limiteMs = inteiro(); break;
      case '--excluir': lista('excluir', valor()); break;
      case '--raiz': o.raiz = valor(); break;
      case '--out': o.out = valor(); break;
      case '--guardar-base': o.guardarBase = valor(); break;
      default: throw new Error(`opção desconhecida: ${nome}`);
    }
  }
  conferirExclusoes(o.excluir ?? []);
  return o;
}

const git = (raiz, args) => {
  try {
    return execFileSync('git', ['-C', raiz, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

/** `passou`: null sem orçamento ou com erro; senão, se a mediana fria cabe no orçamento. */
const comPassou = (g) => ({ ...g, passou: g.orcamento === null || g.frio?.erro ? null : g.frio.mediana <= g.orcamento });

const ms = (v) => (typeof v === 'number' ? String(Math.round(v)) : '-');

/** Tabela legível do resultado: por faixa e conector, cada gesto com mediana fria, orçamento e situação. */
export function tabela(resultado) {
  const linhas = [];
  let estouros = 0;
  const grupos = new Map();
  for (const e of resultado.execucoes) {
    const chave = `${e.faixa} · ${e.conector}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(e);
  }
  const larg = [22, 10, 10, 10];
  const linha = (cols) => cols.map((c, i) => (i < larg.length ? String(c).padEnd(larg[i]) : c)).join(' ').trimEnd();
  for (const [chave, execucoes] of grupos) {
    // os orçamentos valem para o nível 2 quando ele mediu o gesto (sem erro); senão, o nível 1 é comparado e marcado
    const n2 = execucoes.find((e) => e.nivel === 2 && !e.pulado);
    const noNavegador = new Set(n2?.gestos.filter((g) => !g.frio?.erro).map((g) => g.gesto) ?? []);
    linhas.push('', chave);
    for (const e of execucoes) {
      if (e.pulado) {
        linhas.push(`  nível ${e.nivel} pulado: ${e.pulado}`);
        continue;
      }
      linhas.push(`  nível ${e.nivel}`, `    ${linha(['gesto', 'frio (ms)', 'quente', 'orçamento', 'situação'])}`);
      for (const g of e.gestos) {
        let situacao = '-';
        if (g.frio?.erro) situacao = `erro: ${g.frio.erro}`;
        else if (g.passou !== null) {
          situacao = g.passou ? 'ok' : 'ESTOUROU';
          const valeNoN2 = e.nivel === 1 && noNavegador.has(g.gesto);
          if (!g.passou && !valeNoN2) estouros++;
          if (e.nivel === 1) situacao += valeNoN2 ? ' · vale o nível 2' : ' · só servidor';
        }
        linhas.push(`    ${linha([g.gesto, ms(g.frio?.mediana), ms(g.quente?.mediana), ms(g.orcamento), situacao])}`);
      }
      const c = e.concorrencia;
      if (c) {
        if (c.erro) linhas.push(`    concorrência: erro: ${c.erro}`);
        else {
          const violacoes = c.pedidos.filter((p) => !p.passou).length;
          estouros += violacoes;
          linhas.push(`    concorrência: ampla ${c.ampla.erro ? `erro: ${c.ampla.erro}` : `${ms(c.ampla.ms)} ms`}; ${c.pedidos.length} pedidos, ${violacoes} fora do orçamento`);
        }
      }
    }
  }
  linhas.push('', `${estouros} estouro${estouros === 1 ? '' : 's'} de orçamento.`);
  return linhas.join('\n');
}

/**
 * Roda o benchmark e grava o resultado em `out`. Por faixa e conector: grava a base (fora do tempo), nível 1 (um
 * gesto do servidor por vez, editar-aplicar por último), CLI, concorrência (só grande), nível 2. Cada parte usa uma
 * cópia nova da base gerada. `excluir` tira gestos pelo nome em todos os níveis; sem a paisagem, a CLI roda na base
 * leve (sem a paisagem salva) com cli-resolve e cli-render na visão contexto-comum.
 * @returns {Promise<object>} o resultado gravado
 */
export async function executar({
  faixas = Object.keys(FAIXAS), conectores = CONECTORES, niveis = NIVEIS, repeticoes = 5, aquecimento = 1,
  limiteMs = DEZ_MINUTOS, excluir = [], raiz = RAIZ_PADRAO, out, guardarBase, silencioso = false,
} = {}) {
  conferirExclusoes(excluir);
  raiz = resolve(raiz);
  const commit = git(raiz, ['rev-parse', '--short', 'HEAD']) ?? 'desconhecido';
  const data = new Date().toISOString();
  const destino = resolve(out ?? join(RAIZ_PADRAO, 'bench/resultados', `${data.slice(0, 10)}-${commit}.json`));
  const fora = new Set(excluir);
  const mede = (g) => !fora.has(g);
  const progresso = (texto) => { if (!silencioso) process.stderr.write(`${texto}\n`); };
  const resumo = (g) => (g.frio?.erro ? `erro: ${g.frio.erro}` : `${ms(g.frio?.mediana)} ms`);
  const opcoes = { repeticoes, aquecimento, limiteMs };
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-'));
  const execucoes = [];

  try {
    for (const faixa of faixas) {
      const { alvos, ...modelo } = gerarModelo(faixa);
      const leves = new Set(visoesLeves(alvos));
      for (const conector of conectores) {
        const rotulo = `${faixa}/${conector}`;
        const pasta = guardarBase ? resolve(guardarBase) : tmp;
        // as bases geradas (fora do tempo): a completa e a leve; cada parte mede sobre uma cópia
        const completa = join(pasta, `${faixa}-${conector}`);
        const leve = join(pasta, `${faixa}-${conector}-leve`);
        rmSync(completa, { recursive: true, force: true });
        rmSync(leve, { recursive: true, force: true });
        progresso(`[${rotulo}] gravando as bases`);
        // a base é gravada pela CLI e pelo store da árvore medida (`raiz`); se falha, todo gesto da faixa e conector vira erro
        let erroBase = null;
        try {
          await gravarBase(completa, modelo, { conector, raiz, nome: faixa });
          await gravarBase(leve, { ...modelo, visoes: modelo.visoes.filter((v) => leves.has(v.key)) }, { conector, raiz, nome: faixa });
        } catch (e) {
          erroBase = `a base não foi gravada com a raiz ${raiz}: ${String(e?.message ?? e).split('\n')[0]}`;
          progresso(`[${rotulo}] ${erroBase}`);
        }
        const falhaBase = () => {
          throw new Error(erroBase);
        };
        let copias = 0;
        const copia = (origem) => {
          const dir = join(tmp, 'copias', String(copias++));
          cpSync(origem, dir, { recursive: true });
          return join(dir, 'architecture');
        };

        if (niveis.includes(1)) {
          const gestos = [];
          const registrar = (g) => {
            const r = comPassou(g);
            gestos.push(r);
            progresso(`[${rotulo} n1] ${r.gesto}: ${resumo(r)}`);
          };
          // nível 1: um servidor por gesto, para cada gesto começar num servidor novo. O servidor roda neste processo:
          // fechá-lo não interrompe um render síncrono em curso, e o limite só é conferido quando a rodada termina.
          const caminhoN1 = erroBase ? null : copia(completa);
          for (const gesto of GESTOS.filter(mede)) {
            try {
              if (erroBase) falhaBase();
              const [r] = await gestosServidor({ caminhoBase: caminhoN1, raiz, faixa, alvos, ...opcoes, gestos: [gesto] });
              registrar(r);
            } catch (e) {
              registrar({ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: orcamentoDe(gesto, faixa) });
            }
          }
          // CLI: a base completa e a paisagem; sem a paisagem, a base leve e uma visão de contexto
          const comPaisagem = mede('paisagem');
          const caminhoCli = erroBase ? null : copia(comPaisagem ? completa : leve);
          const visao = comPaisagem ? 'paisagem' : 'contexto-comum';
          for (const gesto of GESTOS_CLI.filter(mede)) {
            try {
              if (erroBase) falhaBase();
              const [r] = await gestosCli({ caminhoBase: caminhoCli, raiz, ...opcoes, visao, gestos: [gesto] });
              registrar(r);
            } catch (e) {
              registrar({ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: null });
            }
          }
          // a variante da CLI vai no resultado: só se comparam cli-* de rodadas com a mesma base e visão
          const execucao = { faixa, conector, nivel: 1, cli: { base: comPaisagem ? 'completa' : 'leve', visao }, gestos };
          if (faixa === 'grande' && mede('concorrencia')) {
            try {
              if (erroBase) falhaBase();
              execucao.concorrencia = await medirConcorrencia({ caminhoBase: copia(completa), raiz, alvos, limiteMs });
            } catch (e) {
              execucao.concorrencia = { erro: e?.message ?? String(e) };
            }
            const c = execucao.concorrencia;
            progresso(`[${rotulo} n1] concorrência: ${c.erro ?? (c.ampla.erro ? `ampla com erro: ${c.ampla.erro}` : `ampla ${ms(c.ampla.ms)} ms, ${c.pedidos.length} pedidos`)}`);
          }
          execucoes.push(execucao);
        }

        if (niveis.includes(2)) {
          // abrir (e a paisagem, fora da grande) na base completa; as outras visões na leve, que não abre na paisagem
          const naCompleta = new Set(['abrir', ...(faixa === 'grande' ? [] : ['paisagem'])]);
          const pedidos = GESTOS_NAVEGADOR.filter((g) => mede(g) && (g !== 'paisagem' || faixa !== 'grande'));
          const caminhos = {};
          const gestos = [];
          let pulado;
          // sem base, o nível 2 ainda confere se rodaria (front e Chromium): pulado continua pulado, senão cada gesto é erro
          if (erroBase && pedidos.length) pulado = (await gestosNavegador({ caminhoBase: null, raiz, alvos, gestos: [] })).pulado;
          for (const gesto of pulado ? [] : pedidos) {
            const qual = naCompleta.has(gesto) ? 'completa' : 'leve';
            let r;
            try {
              if (erroBase) falhaBase();
              caminhos[qual] ??= copia(qual === 'completa' ? completa : leve);
              r = await gestosNavegador({ caminhoBase: caminhos[qual], raiz, faixa, alvos, repeticoes, gestos: [gesto] });
            } catch (e) {
              r = [{ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: orcamentoDe(gesto, faixa) }];
            }
            if (r.pulado) {
              pulado = r.pulado;
              break;
            }
            const g = comPassou(r[0]);
            gestos.push(g);
            progresso(`[${rotulo} n2] ${g.gesto}: ${resumo(g)}`);
          }
          if (pulado) progresso(`[${rotulo} n2] pulado: ${pulado}`);
          execucoes.push(pulado ? { faixa, conector, nivel: 2, pulado, gestos: [] } : { faixa, conector, nivel: 2, gestos });
        }
        rmSync(join(tmp, 'copias'), { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const resultado = {
    versao: 1,
    commit,
    data,
    maquina: { cpu: cpus()[0]?.model ?? 'desconhecida', memoriaGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10, so: `${tipoSo()} ${release()}` },
    node: process.version,
    raiz,
    opcoes: { repeticoes, aquecimento, limiteMs, excluir: [...excluir] },
    execucoes,
  };
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `${JSON.stringify(resultado, null, 2)}\n`);
  progresso(`resultado gravado em ${destino}`);
  return resultado;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let opcoes;
  try {
    opcoes = lerOpcoes(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
  const resultado = await executar(opcoes);
  process.stdout.write(`${tabela(resultado)}\n`);
}
