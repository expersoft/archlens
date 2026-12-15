import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compararResultados, confirmarRegressoes } from '../bench/comparar.mjs';

const COMPARAR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bench/comparar.mjs');

const r = (gestos, extra = {}) => ({ versao: 1, execucoes: [{ faixa: 'pequena', conector: 'json', nivel: 1, ...extra, gestos }] });
const g = (gesto, mediana) => ({ gesto, frio: { mediana, p95: mediana, n: 5, amostras: [] } });

test('piora acima de 25% é regressão', () => {
  const out = compararResultados(r([g('unidade', 400)]), r([g('unidade', 520)]));
  assert.equal(out.regressoes.length, 1);
  assert.equal(out.comparados, 1);
  assert.deepEqual({ ...out.regressoes[0], variacao: Number(out.regressoes[0].variacao.toFixed(2)) }, {
    faixa: 'pequena', conector: 'json', nivel: 1, gesto: 'unidade', baseMs: 400, prMs: 520, variacao: 0.3,
  });
});

test('piora até 25% não é', () => {
  assert.equal(compararResultados(r([g('unidade', 400)]), r([g('unidade', 500)])).regressoes.length, 0);
});

test('abaixo do piso de 50 ms nos dois lados não conta', () => {
  assert.equal(compararResultados(r([g('buscar', 10)]), r([g('buscar', 40)])).regressoes.length, 0);
});

test('gesto que falta num lado, ou com erro só na base, vai para ausentes', () => {
  const out = compararResultados(
    r([g('unidade', 400), { gesto: 'buscar', frio: { erro: 'x' } }]),
    r([g('buscar', 100), g('novo', 100)]),
  );
  assert.equal(out.regressoes.length, 0);
  assert.deepEqual(out.ausentes.map((a) => [a.gesto, a.lado]).sort(), [['buscar', 'base'], ['novo', 'base'], ['unidade', 'pr']]);
});

test('mediana na base e erro no PR é regressão (variação infinita, com o erro), mesmo abaixo do piso', () => {
  const out = compararResultados(r([g('unidade', 400), g('buscar', 10)]), r([
    { gesto: 'unidade', frio: { erro: 'passou de 60000 ms' } },
    { gesto: 'buscar', frio: { erro: 'HTTP 500' } },
  ]));
  assert.equal(out.ausentes.length, 0);
  assert.deepEqual(out.regressoes.map((x) => [x.gesto, x.nivel, x.baseMs, x.prMs, x.variacao, x.erro]), [
    ['unidade', 1, 400, null, Infinity, 'passou de 60000 ms'],
    ['buscar', 1, 10, null, Infinity, 'HTTP 500'],
  ]);
});

test('o nível entra na identidade da regressão: o mesmo gesto em níveis diferentes não se confirma', () => {
  const n = (nivel, mediana) => ({ versao: 1, execucoes: [{ faixa: 'pequena', conector: 'json', nivel, gestos: [g('unidade', mediana)] }] });
  const a = compararResultados(n(1, 400), n(1, 800));
  const b = compararResultados(n(2, 400), n(2, 800));
  assert.equal(a.regressoes[0].nivel, 1);
  const { confirmadas, naoConfirmadas } = confirmarRegressoes(a, b);
  assert.equal(confirmadas.length, 0);
  assert.equal(naoConfirmadas.length, 1);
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

test('confirmarRegressoes separa confirmadas de não confirmadas', () => {
  const a = compararResultados(r([g('unidade', 400), g('buscar', 200)]), r([g('unidade', 600), g('buscar', 400)]));
  const b = compararResultados(r([g('unidade', 400), g('buscar', 200)]), r([g('unidade', 700), g('buscar', 210)]));
  const { confirmadas, naoConfirmadas } = confirmarRegressoes(a, b);
  assert.deepEqual(confirmadas.map((x) => x.gesto), ['unidade']);
  assert.deepEqual(naoConfirmadas.map((x) => x.gesto), ['buscar']);
});

function rodar(dir, arquivos, extra = []) {
  const caminhos = arquivos.map((res, i) => {
    const f = join(dir, `r${i}.json`);
    writeFileSync(f, typeof res === 'string' ? res : JSON.stringify(res));
    return f;
  });
  return spawnSync(process.execPath, [COMPARAR, ...caminhos.slice(0, 2), ...(extra.length ? ['--confirmar', ...caminhos.slice(2)] : [])], { encoding: 'utf8' });
}

test('--confirmar: regressão nas duas medições sai com 1; só numa, com 0 ("não confirmada")', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-comparar-'));
  try {
    const base = r([g('unidade', 400)]);
    const ruim = r([g('unidade', 800)]);
    const bom = r([g('unidade', 410)]);
    const dois = rodar(dir, [base, ruim, base, ruim], ['x']);
    assert.equal(dois.status, 1);
    assert.match(dois.stdout, /CONFIRMADA.*unidade/);
    const um = rodar(dir, [base, ruim, base, bom], ['x']);
    assert.equal(um.status, 0);
    assert.match(um.stdout, /não confirmada.*unidade/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--confirmar: erro no PR nas duas medições é regressão confirmada (sai com 1)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-comparar-'));
  try {
    const base = r([g('unidade', 400), g('buscar', 200)]);
    const quebrado = r([{ gesto: 'unidade', frio: { erro: 'passou de 60000 ms' } }, g('buscar', 200)]);
    const primeira = rodar(dir, [base, quebrado]);
    assert.equal(primeira.status, 1);
    assert.match(primeira.stdout, /REGRESSÃO pequena\/json n1 unidade: 400 ms -> erro no PR: passou de 60000 ms/);
    const dois = rodar(dir, [base, quebrado, base, quebrado], ['x']);
    assert.equal(dois.status, 1);
    assert.match(dois.stdout, /CONFIRMADA.*unidade.*\+inf/);
    const um = rodar(dir, [base, quebrado, base, base], ['x']);
    assert.equal(um.status, 0);
    assert.match(um.stdout, /não confirmada.*unidade/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nada comparado sai com 1; JSON ilegível ou que não é objeto sai com 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-comparar-'));
  try {
    const vazio = rodar(dir, [{ versao: 1, execucoes: [] }, { versao: 1, execucoes: [] }]);
    assert.equal(vazio.status, 1);
    assert.match(vazio.stdout, /nenhum gesto/);
    const ruim = rodar(dir, ['{não é json', r([g('unidade', 400)])]);
    assert.equal(ruim.status, 2);
    assert.match(ruim.stderr, /Não foi possível ler/);
    for (const literal of ['null', '42', '[]']) {
      const naoObjeto = rodar(dir, [r([g('unidade', 400)]), literal]);
      assert.equal(naoObjeto.status, 2, literal);
      assert.match(naoObjeto.stderr, /não é um objeto/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resultado parcial (medição interrompida) é recusado com 2, em qualquer posição', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-comparar-'));
  try {
    const inteiro = r([g('unidade', 400)]);
    const parcial = { ...inteiro, parcial: true };
    for (const [resultados, extra] of [[[parcial, inteiro]], [[inteiro, parcial]], [[inteiro, inteiro, inteiro, parcial], ['x']]]) {
      const out = rodar(dir, resultados, extra);
      assert.equal(out.status, 2);
      assert.match(out.stderr, /parcial/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
