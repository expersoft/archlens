// Gestos do benchmark (P05, nível 2) no Chromium real, contra a GUI construída. Base leve (só as visões salvas leves)
// e uma repetição: o teste confere que os gestos rodam, não mede de verdade. Sem Chromium ou sem build, é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarModelo } from '../../../bench/gerar.mjs';
import { gravarBase } from '../../../bench/base.mjs';
import { gestosNavegador } from '../../../bench/navegador.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp, caminhoBase;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-navegador-'));
  // a paisagem inteira leva ~1 min a frio na faixa pequena: a base do teste só tem as visões leves
  const leves = new Set(['contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao']);
  caminhoBase = await gravarBase(join(tmp, 'leve'), { ...modelo, visoes: modelo.visoes.filter((v) => leves.has(v.key)) }, { conector: 'json', nome: 'pequena' });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test('gestos ponta a ponta: abrir e as visões leves rodam no Chromium sem erro', async (t) => {
  const gestos = ['abrir', 'visao-comum', 'unidade', 'interseccao'];
  const r = await gestosNavegador({ caminhoBase, raiz: ROOT, alvos, repeticoes: 1, gestos });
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
});
