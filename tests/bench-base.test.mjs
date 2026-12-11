import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarModelo } from '../bench/gerar.mjs';
import { gravarBase } from '../bench/base.mjs';
import { openStore, resolveBase } from '../scripts/lib/store/index.mjs';

const CLI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'scripts/archlens.mjs');

const porChave = (lista, f) => [...(lista ?? [])].sort((a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0));
/** Ordena elementos, relações e visões por chave estável; o resto do conteúdo fica como está. */
function normalizar(raw) {
  return {
    elements: porChave(raw.model.elements, (e) => e.id),
    relationships: porChave(raw.model.relationships, (r) => `${r.from}|${r.type}|${r.to}`),
    views: porChave(raw.views, (v) => v.key),
  };
}

test('json e markdown guardam o mesmo modelo e passam no validate', () => {
  const m = gerarModelo('pequena');
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-base-'));
  return (async () => {
    try {
      const pj = await gravarBase(join(tmp, 'j'), m, { conector: 'json', nome: 'pequena' });
      const pm = await gravarBase(join(tmp, 'm'), m, { conector: 'markdown', nome: 'pequena' });
      assert.equal(pj, join(tmp, 'j', 'architecture'));
      assert.ok(existsSync(join(tmp, 'j', 'delta.json')));
      assert.deepEqual(JSON.parse(readFileSync(join(tmp, 'm', 'delta.json'), 'utf8')), m.delta);
      for (const p of [pj, pm]) execFileSync(process.execPath, [CLI, 'validate', p]); // lança se inválida
      const ler = (p) => normalizar(openStore(resolveBase(p)).read().raw);
      const a = ler(pj);
      assert.equal(a.elements.length, m.elementos.length);
      assert.equal(a.views.length, m.visoes.length);
      assert.equal(a.relationships.length, m.relacoes.length);
      assert.deepEqual(ler(pm), a);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  })();
});
