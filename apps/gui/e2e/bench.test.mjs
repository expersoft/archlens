// Gestos do benchmark (P05, nível 2) no Chromium real, contra a GUI construída. Base leve (só as visões salvas leves)
// e uma repetição: o teste confere que os gestos rodam, não mede de verdade. Sem Chromium ou sem build, é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VISAO_ABERTURA, gerarModelo } from '../../../bench/gerar.mjs';
import { gravarBase } from '../../../bench/base.mjs';
import { gestosNavegador } from '../../../bench/navegador.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp, caminhoBase;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-navegador-'));
  // a paisagem inteira leva ~1 min a frio na faixa pequena: a base do teste só tem as visões leves, e a `abertura`
  // (que nenhum gesto mede) vem primeiro para ser a inicial da GUI
  const leves = new Set(['abertura', 'contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao']);
  caminhoBase = await gravarBase(join(tmp, 'leve'), { ...modelo, visoes: [VISAO_ABERTURA, ...modelo.visoes.filter((v) => leves.has(v.key))] }, { conector: 'json', nome: 'pequena' });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test('gestos ponta a ponta: abrir e as visões leves rodam no Chromium sem erro', async (t) => {
  const gestos = ['abrir', 'visao-comum', 'unidade', 'interseccao'];
  const r = await gestosNavegador({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, gestos });
  if (r.pulado) return t.skip(r.pulado);
  assert.deepEqual(r.map((g) => g.gesto), gestos);
  for (const g of r) {
    assert.ok(!g.frio.erro, `${g.gesto}: ${g.frio.erro}`);
    assert.equal(g.frio.n, 1);
    assert.ok(g.frio.mediana > 0, g.gesto);
  }
  assert.equal(r[0].orcamento, 1000);
  assert.equal(r[1].orcamento, 2000);
  console.log(r.map((g) => `${g.gesto} ${g.frio.mediana} ms`).join('; '));
});

test('gesto desconhecido é recusado', async () => {
  await assert.rejects(gestosNavegador({ caminhoBase, raiz: ROOT, alvos, repeticoes: 1, gestos: ['buscar'] }), /gesto desconhecido/);
  // a paisagem é a visão inicial de abrir: não há gesto dela à parte (clicá-la depois cairia no cache do servidor)
  await assert.rejects(gestosNavegador({ caminhoBase, raiz: ROOT, alvos, repeticoes: 1, gestos: ['paisagem'] }), /gesto desconhecido/);
});

test('falha num gesto vira erro dele e não derruba os outros', async (t) => {
  // a intersecção aponta para uma unidade que não existe: o alvo dela não se resolve (a unidade segue boa)
  const quebrada = await gravarBase(join(tmp, 'quebrada'), {
    ...modelo,
    visoes: [VISAO_ABERTURA, ...modelo.visoes]
      .filter((v) => ['abertura', 'contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao'].includes(v.key))
      .map((v) => (v.key === 'interseccao' ? { ...v, groups: { only: ['bu-inexistente'], crossOnly: true } } : v)),
  }, { conector: 'json', nome: 'pequena' });
  const gestos = ['abrir', 'interseccao', 'visao-comum'];
  const r = await gestosNavegador({ caminhoBase: quebrada, raiz: ROOT, alvos, repeticoes: 1, gestos });
  if (r.pulado) return t.skip(r.pulado);
  assert.deepEqual(r.map((g) => g.gesto), ['abrir', 'visao-comum', 'interseccao']);
  const por = Object.fromEntries(r.map((g) => [g.gesto, g]));
  assert.ok(por.interseccao.frio.erro, 'a intersecção deveria ter erro');
  assert.ok(!por.abrir.frio.erro && !por['visao-comum'].frio.erro);
});

test('a visão medida ser a inicial da GUI é erro (o clique mediria o cache do servidor)', async (t) => {
  // sem a abertura, a primeira landscape salva é a unidade: a GUI abre nela
  const semAbertura = await gravarBase(join(tmp, 'sem-abertura'), {
    ...modelo,
    visoes: modelo.visoes.filter((v) => ['contexto-comum', `unidade-${alvos.unidades[0]}`].includes(v.key)),
  }, { conector: 'json', nome: 'pequena' });
  const r = await gestosNavegador({ caminhoBase: semAbertura, raiz: ROOT, alvos, repeticoes: 1, gestos: ['unidade', 'visao-comum'] });
  if (r.pulado) return t.skip(r.pulado);
  const por = Object.fromEntries(r.map((g) => [g.gesto, g]));
  assert.match(por.unidade.frio.erro, /inicial da GUI/);
  assert.ok(!por['visao-comum'].frio.erro, por['visao-comum'].frio.erro);
});
