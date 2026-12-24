#!/usr/bin/env node
// Executor do benchmark (P05): gera as bases, mede os gestos e grava o resultado em JSON; imprime a tabela no fim.
// Cada medição roda num processo à parte, morto ao passar do limite; o que já foi medido fica num
// `<out>.parcial.json`, regravado a cada gesto; `<out>` só é escrito no fim.
// Uso: node bench/run.mjs [--faixa pequena|media|grande]… [--conector json|markdown]… [--nivel 1|2]… [--repeticoes N]
//      [--limite ms] [--excluir [faixa:]gesto]… [--raiz DIR] [--out arquivo.json] [--guardar-base DIR]
import { execFileSync } from 'node:child_process';
import { closeSync, cpSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem, type as tipoSo, release } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarBase } from './base.mjs';
import { GESTOS_CLI, gestosCli } from './cli.mjs';
import { resumirConcorrencia } from './concorrencia.mjs';
import { FAIXAS, VISAO_ABERTURA, gerarModelo } from './gerar.mjs';
import { medirIsolado } from './isolado.mjs';
import { orcamentoDe } from './medir.mjs';
import { GESTOS_NAVEGADOR } from './navegador.mjs';
import { GESTOS } from './servidor.mjs';

const RAIZ_PADRAO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONECTORES = ['json', 'markdown'];
const NIVEIS = [1, 2];
const DEZ_MINUTOS = 600000;
/** Os nomes que `excluir` aceita. */
const EXCLUIVEIS = new Set([...GESTOS, ...GESTOS_CLI, ...GESTOS_NAVEGADOR, 'concorrencia']);

function conferirExclusoes(excluir) {
  for (const item of excluir) {
    const [gesto, faixa] = item.split(':').reverse();
    if (faixa !== undefined && !FAIXAS[faixa]) throw new Error(`faixa desconhecida em --excluir: ${faixa} (use ${Object.keys(FAIXAS).join(', ')})`);
    if (!EXCLUIVEIS.has(gesto)) throw new Error(`gesto desconhecido em --excluir: ${gesto} (use ${[...EXCLUIVEIS].join(', ')})`);
  }
}

/** As visões salvas da base leve (depois da `abertura`, a inicial da GUI): as que os gestos clicam, sem a paisagem (e sem as outras unidades, pesadas na grande). */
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

/** `passou`: null sem orçamento, sem medida ou com erro; senão, se a mediana fria cabe no orçamento. */
const comPassou = (g) => ({ ...g, passou: g.orcamento === null || !g.frio || g.frio.erro ? null : g.frio.mediana <= g.orcamento });

const ms = (v) => (typeof v === 'number' ? String(Math.round(v)) : '-');

/** Tabela legível do resultado: por faixa e conector, cada gesto com mediana fria, orçamento e situação. */
export function tabela(resultado) {
  const linhas = [];
  let estouros = 0;
  let pedidos = 0;
  let pedidosFora = 0;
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
        if (g.naoMedido) situacao = `não medido: ${g.naoMedido}`;
        else if (g.frio?.erro) situacao = `erro: ${g.frio.erro}`;
        else if (g.passou !== null) {
          situacao = g.passou ? 'ok' : 'ESTOUROU';
          const valeNoN2 = e.nivel === 1 && noNavegador.has(g.gesto);
          if (!g.passou && !valeNoN2) estouros++;
          if (e.nivel === 1) situacao += valeNoN2 ? ' · vale o nível 2' : ' · só servidor';
        }
        if (g.apareceu?.length) situacao += ` · veio ${g.apareceu.join(' e ')}`;
        linhas.push(`    ${linha([g.gesto, ms(g.frio?.mediana), ms(g.quente?.mediana), ms(g.orcamento), situacao])}`);
      }
      const c = e.concorrencia;
      if (c) {
        if (c.erro) linhas.push(`    concorrência: erro: ${c.erro}`);
        else {
          linhas.push(`    concorrência: ampla ${c.ampla.erro ? `erro: ${c.ampla.erro}` : `${ms(c.ampla.ms)} ms, veio ${c.ampla.veio}${c.ampla.motivo ? ` (${c.ampla.motivo})` : ''}`}`);
          for (const p of c.pedidos) {
            if (p.naoMedido) {
              linhas.push(`      ${p.gesto}: não medido: ${p.naoMedido}`);
              continue;
            }
            if (p.mediana > p.orcamento || p.erros) estouros++;
            pedidos += p.n;
            pedidosFora += p.fora;
            linhas.push(`      ${p.gesto}: mediana ${ms(p.mediana)} ms, pior ${ms(p.pior)} ms, ${p.fora} de ${p.n} fora de ${p.orcamento} ms`);
          }
        }
      }
      const semMemoria = e.memoriaSem ? `; não inclui ${e.memoriaSem.join(', ')} (morto pelo limite ou com erro)` : '';
      if (e.memoriaMb || semMemoria) linhas.push(`    pico de memória do servidor: ${e.memoriaMb ? `${e.memoriaMb} MB (${e.memoriaGesto})` : 'não medido'}${semMemoria}`);
    }
  }
  if (resultado.parcial) linhas.push('', 'RESULTADO PARCIAL: a medição foi interrompida antes do fim.');
  linhas.push('', `${estouros} estouro${estouros === 1 ? '' : 's'} de orçamento, pelas medianas.${pedidos ? ` Na concorrência, ${pedidosFora} de ${pedidos} pedidos passaram do orçamento.` : ''}`);
  return linhas.join('\n');
}

/** Grava o JSON num temporário ao lado, leva ao disco e renomeia: quem lê `destino` nunca vê um arquivo pela metade. */
function gravarJson(destino, dados) {
  const temporario = `${destino}.tmp-${process.pid}`;
  try {
    const fd = openSync(temporario, 'w');
    try {
      writeFileSync(fd, `${JSON.stringify(dados, null, 2)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporario, destino);
  } catch (e) {
    rmSync(temporario, { force: true });
    throw e;
  }
}

/**
 * Roda o benchmark e grava o resultado em `out`. Por faixa e conector: grava a base (fora do tempo), nível 1 (um
 * gesto do servidor por vez, editar-aplicar por último), CLI, concorrência, nível 2. Cada parte usa uma
 * cópia nova da base gerada. `excluir` tira gestos pelo nome em todos os níveis (`faixa:gesto`: só naquela faixa); sem a paisagem, a CLI roda na base
 * leve (sem a paisagem salva) com cli-resolve e cli-render na visão contexto-comum. Servidor, concorrência e navegador
 * rodam cada um num processo filho (`medirIsolado`): o que passa do limite é morto e vira erro, e a medição segue. O
 * que já foi medido é regravado a cada gesto em `<out sem .json>.parcial.json`, com `parcial: true`; `out` só é escrito
 * no fim, quando o parcial é apagado. O parcial que uma medição interrompida deixou é guardado com outro nome.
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
  const semExtensao = destino.replace(/\.json$/, '');
  const arqParcial = `${semExtensao}.parcial.json`;
  const fora = new Set(excluir);
  const progresso = (texto) => { if (!silencioso) process.stderr.write(`${texto}\n`); };
  const resumo = (g) => (g.naoMedido ? `não medido: ${g.naoMedido}` : g.frio?.erro ? `erro: ${g.frio.erro}` : `${ms(g.frio?.mediana)} ms`);
  const opcoes = { repeticoes, aquecimento, limiteMs };
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-'));
  const execucoes = [];
  // o resultado vai para o repositório: a raiz sai como "." (a deste checkout) ou pelo nome da pasta, e as mensagens de
  // erro, sem os caminhos da máquina
  const nomeRaiz = raiz === RAIZ_PADRAO ? '.' : basename(raiz);
  const semCaminhos = (dados) => JSON.parse([[raiz, nomeRaiz], [tmp, 'tmp'], [process.execPath, 'node']]
    .reduce((texto, [caminho, nome]) => texto.replaceAll(JSON.stringify(caminho).slice(1, -1), () => nome), JSON.stringify(dados)));
  const maquina = { cpu: cpus()[0]?.model ?? 'desconhecida', memoriaGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10, so: `${tipoSo()} ${release()}` };
  const resultado = (parcial) => ({
    versao: 1,
    ...(parcial ? { parcial: true } : {}),
    commit,
    data,
    maquina,
    node: process.version,
    raiz: nomeRaiz,
    opcoes: { repeticoes, aquecimento, limiteMs, excluir: [...excluir] },
    execucoes: semCaminhos(execucoes),
  });
  /** Guarda na execução o maior pico de memória entre os processos dos gestos, e o gesto em que ele apareceu. */
  const anotarMemoria = (execucao, gesto, memoriaMb) => {
    if (memoriaMb > (execucao.memoriaMb ?? 0)) Object.assign(execucao, { memoriaMb, memoriaGesto: gesto });
  };
  /** O gesto acabou sem dizer a memória (processo morto): o pico da execução não o inclui. */
  const semMemoria = (execucao, gesto) => {
    execucao.memoriaSem = [...(execucao.memoriaSem ?? []), gesto];
  };
  const salvarParcial = () => {
    try {
      gravarJson(arqParcial, resultado(true));
    } catch (e) {
      progresso(`aviso: o resultado parcial não foi gravado: ${e.message}`);
    }
  };

  try {
    mkdirSync(dirname(destino), { recursive: true });
    if (existsSync(arqParcial)) {
      const guardado = `${semExtensao}.parcial-${data.replace(/[:.]/g, '-')}-${process.pid}.json`;
      renameSync(arqParcial, guardado);
      progresso(`o resultado parcial de uma medição anterior foi guardado em ${guardado}`);
    }
    for (const faixa of faixas) {
      const { alvos, ...modelo } = gerarModelo(faixa);
      const leves = new Set(visoesLeves(alvos));
      const mede = (g) => !fora.has(g) && !fora.has(`${faixa}:${g}`);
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
          await gravarBase(leve, { ...modelo, visoes: [VISAO_ABERTURA, ...modelo.visoes.filter((v) => leves.has(v.key))] }, { conector, raiz, nome: faixa });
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
          // CLI: a base completa e a paisagem; sem a paisagem, a base leve e uma visão de contexto. A variante vai no
          // resultado: só se comparam cli-* de rodadas com a mesma base e visão
          const comPaisagem = mede('paisagem');
          const visao = comPaisagem ? 'paisagem' : 'contexto-comum';
          const execucao = { faixa, conector, nivel: 1, cli: { base: comPaisagem ? 'completa' : 'leve', visao }, gestos };
          execucoes.push(execucao);
          const registrar = (g) => {
            const r = comPassou(g);
            gestos.push(r);
            anotarMemoria(execucao, r.gesto, r.memoriaMb);
            salvarParcial();
            progresso(`[${rotulo} n1] ${r.gesto}: ${resumo(r)}`);
          };
          // nível 1: um processo e um servidor por gesto. O limite vale para cada rodada e interrompe até um render
          // síncrono: o processo é morto, o gesto vira erro e o próximo começa num processo novo.
          const caminhoN1 = erroBase ? null : copia(completa);
          for (const gesto of GESTOS.filter(mede)) {
            try {
              if (erroBase) falhaBase();
              // editar-aplicar traz também o editar-gravar
              for (const r of await medirIsolado('servidor', { caminhoBase: caminhoN1, raiz, faixa, alvos, ...opcoes, gestos: [gesto] }, { silencioso })) registrar(r);
            } catch (e) {
              if (!erroBase) semMemoria(execucao, gesto);
              registrar({ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: orcamentoDe(gesto, faixa) });
              if (e?.parcial) registrar(e.parcial);
            }
          }
          const caminhoCli = erroBase ? null : copia(comPaisagem ? completa : leve);
          for (const gesto of GESTOS_CLI.filter(mede)) {
            try {
              if (erroBase) falhaBase();
              const [r] = await gestosCli({ caminhoBase: caminhoCli, raiz, faixa, ...opcoes, visao, gestos: [gesto] });
              registrar(r);
            } catch (e) {
              registrar({ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: orcamentoDe(gesto, faixa) });
            }
          }
          if (mede('concorrencia')) {
            try {
              if (erroBase) falhaBase();
              const { memoriaMb, ...c } = resumirConcorrencia(await medirIsolado('concorrencia', { caminhoBase: copia(completa), raiz, alvos, limiteMs }, { silencioso }));
              execucao.concorrencia = c;
              anotarMemoria(execucao, 'concorrencia', memoriaMb);
            } catch (e) {
              if (!erroBase) semMemoria(execucao, 'concorrencia');
              execucao.concorrencia = { erro: e?.message ?? String(e) };
            }
            salvarParcial();
            const c = execucao.concorrencia;
            progresso(`[${rotulo} n1] concorrência: ${c.erro ?? (c.ampla.erro ? `ampla com erro: ${c.ampla.erro}` : `ampla ${ms(c.ampla.ms)} ms, veio ${c.ampla.veio}`)}`);
          }
        }

        if (niveis.includes(2)) {
          // abrir e panorama na base completa (o panorama é a paisagem, medida a frio); o resto na leve, que não abre na paisagem
          const naCompleta = new Set(['abrir', 'panorama', 'panorama-completo']);
          const pedidos = GESTOS_NAVEGADOR.filter(mede);
          const caminhos = {};
          const execucao = { faixa, conector, nivel: 2, gestos: [] };
          execucoes.push(execucao);
          let pulado;
          // sem base, o nível 2 ainda confere se rodaria (front e Chromium): pulado continua pulado, senão cada gesto é erro
          if (erroBase && pedidos.length) {
            pulado = await medirIsolado('navegador', { caminhoBase: null, raiz, alvos, gestos: [] }, { silencioso }).then((r) => r.pulado, () => undefined);
          }
          for (const gesto of pulado ? [] : pedidos) {
            const qual = naCompleta.has(gesto) ? 'completa' : 'leve';
            let r;
            try {
              if (erroBase) falhaBase();
              caminhos[qual] ??= copia(qual === 'completa' ? completa : leve);
              r = await medirIsolado('navegador', { caminhoBase: caminhos[qual], raiz, faixa, alvos, repeticoes, gestos: [gesto] }, { silencioso });
              // só o primeiro gesto diz se o nível 2 roda: depois dele, o Chromium que não abre é erro do gesto
              if (r.pulado && execucao.gestos.length) throw new Error(r.pulado);
            } catch (e) {
              if (!erroBase) semMemoria(execucao, gesto);
              r = [{ gesto, frio: { erro: e?.message ?? String(e) }, orcamento: orcamentoDe(gesto, faixa, 2) }];
            }
            if (r.pulado) {
              pulado = r.pulado;
              break;
            }
            const g = comPassou(r[0]);
            execucao.gestos.push(g);
            anotarMemoria(execucao, g.gesto, g.memoriaMb);
            salvarParcial();
            progresso(`[${rotulo} n2] ${g.gesto}: ${resumo(g)}`);
          }
          if (pulado) {
            execucao.pulado = pulado;
            salvarParcial();
            progresso(`[${rotulo} n2] pulado: ${pulado}`);
          }
        }
        rmSync(join(tmp, 'copias'), { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const final = resultado(false);
  gravarJson(destino, final);
  // o resultado final já está no disco: um parcial que não sai é só um aviso
  try {
    rmSync(arqParcial, { force: true });
  } catch (e) {
    progresso(`aviso: o resultado parcial não foi apagado (${arqParcial}): ${e.message}`);
  }
  progresso(`resultado gravado em ${destino}`);
  return final;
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
