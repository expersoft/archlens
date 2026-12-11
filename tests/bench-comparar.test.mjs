import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compararResultados } from '../bench/comparar.mjs';

const COMPARAR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bench/comparar.mjs');

const r = (gestos, extra = {}) => ({ versao: 1, execucoes: [{ faixa: 'pequena', conector: 'json', nivel: 1, ...extra, gestos }] });
const g = (gesto, mediana) => ({ gesto, frio: { mediana, p95: mediana, n: 5, amostras: [] } });

test('piora acima de 25% é regressão', () => {
  const out = compararResultados(r([g('unidade', 400)]), r([g('unidade', 520)]));
  assert.equal(out.regressoes.length, 1);
  assert.equal(out.comparados, 1);
  assert.deepEqual({ ...out.regressoes[0], variacao: Number(out.regressoes[0].variacao.toFixed(2)) }, {
    faixa: 'pequena', conector: 'json', gesto: 'unidade', baseMs: 400, prMs: 520, variacao: 0.3,
  });
});

test('piora até 25% não é', () => {
  assert.equal(compararResultados(r([g('unidade', 400)]), r([g('unidade', 500)])).regressoes.length, 0);
});

test('abaixo do piso de 50 ms nos dois lados não conta', () => {
  assert.equal(compararResultados(r([g('buscar', 10)]), r([g('buscar', 40)])).regressoes.length, 0);
});

test('gesto ausente ou com erro num lado vai para ausentes', () => {
  const out = compararResultados(r([g('unidade', 400)]), r([{ gesto: 'unidade', frio: { erro: 'x' } }, g('novo', 100)]));
  assert.equal(out.regressoes.length, 0);
  assert.deepEqual(out.ausentes.map((a) => [a.gesto, a.lado]).sort(), [['novo', 'base'], ['unidade', 'pr']]);
});

test('erro nos dois lados entra em ausentes uma vez por lado', () => {
  const e = { gesto: 'unidade', frio: { erro: 'x' } };
  const out = compararResultados(r([e]), r([e]));
  assert.deepEqual(out.ausentes.map((a) => a.lado).sort(), ['base', 'pr']);
});

test('cli-* com variantes diferentes da CLI é incomparável, não regressão', () => {
  const base = r([g('cli-render', 100), g('unidade', 400)], { cli: { base: 'completa', visao: 'paisagem' } });
  const pr = r([g('cli-render', 900), g('unidade', 400)], { cli: { base: 'leve', visao: 'contexto-comum' } });
  const out = compararResultados(base, pr);
  assert.equal(out.regressoes.length, 0);
  assert.equal(out.ausentes.length, 0);
  assert.equal(out.comparados, 1);
  assert.equal(out.incomparaveis.length, 1);
  assert.deepEqual(
    { faixa: out.incomparaveis[0].faixa, conector: out.incomparaveis[0].conector, gesto: out.incomparaveis[0].gesto },
    { faixa: 'pequena', conector: 'json', gesto: 'cli-render' },
  );
  assert.match(out.incomparaveis[0].motivo, /cli/i);
});

test('cli-* com a mesma variante é comparado', () => {
  const cli = { base: 'leve', visao: 'contexto-comum' };
  const out = compararResultados(r([g('cli-render', 100)], { cli }), r([g('cli-render', 200)], { cli: { ...cli } }));
  assert.equal(out.regressoes.length, 1);
  assert.equal(out.incomparaveis.length, 0);
});

test('a CLI sai com 1 numa regressão, 0 sem ela, e avisa se as opções diferem', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-comparar-'));
  try {
    const grava = (nome, res) => {
      const f = join(dir, nome);
      writeFileSync(f, JSON.stringify(res));
      return f;
    };
    const base = { ...r([g('unidade', 400)]), opcoes: { repeticoes: 3 } };
    const ruim = { ...r([g('unidade', 800)]), opcoes: { repeticoes: 5 } };
    const bom = { ...r([g('unidade', 410)]), opcoes: { repeticoes: 3 } };
    const a = grava('a.json', base);
    const falha = spawnSync(process.execPath, [COMPARAR, a, grava('b.json', ruim)], { encoding: 'utf8' });
    assert.equal(falha.status, 1);
    assert.match(falha.stdout, /unidade/);
    assert.match(falha.stdout, /opç/i);
    const ok = execFileSync(process.execPath, [COMPARAR, a, grava('c.json', bom)], { encoding: 'utf8' });
    assert.doesNotMatch(ok, /opç/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
