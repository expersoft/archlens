// scripts/compat-v0.mjs: the 0.x reads and keeps what the v1 writes. Here both sides are this checkout; CI uses develop-v2 as v0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCompat, lostPaths, snapshot } from '../scripts/compat-v0.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const edit = (file, fn) => {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  fn(json);
  writeFileSync(file, JSON.stringify(json, null, 2));
};

test('lostPaths aponta o que sumiu ou mudou, e aceita acréscimo', () => {
  assert.deepEqual(lostPaths({ a: 1, l: [{ id: 'x', n: 1 }] }, { a: 1, b: 2, l: [{ id: 'y' }, { id: 'x', n: 1, k: 3 }] }), []);
  assert.deepEqual(lostPaths({ a: 1, l: [{ id: 'x', n: 1 }] }, { a: 2, l: [{ id: 'x' }] }), ['a', 'l[x].n']);
  assert.deepEqual(lostPaths({ l: ['a', { k: 1 }] }, { l: [{ k: 1, z: 2 }] }), ['l[0]']);
  assert.deepEqual(lostPaths({ o: { a: 1 } }, {}), ['o']);
});

test('checkCompat: a base das fixtures passa nos dois conectores', () => {
  assert.deepEqual(checkCompat({ v1: ROOT, v0: ROOT }), [{ store: 'json', lost: [] }, { store: 'markdown', lost: [] }]);
});

test('checkCompat: campo novo em elemento, relação e rodada é preservado', () => {
  const tamper = (dir, store) => {
    edit(join(dir, 'changelog.json'), log => { (Array.isArray(log) ? log : Object.values(log).find(Array.isArray))[0].campoV1 = 'x'; });
    if (store === 'json') {
      edit(join(dir, 'model.json'), m => { m.elements[0].campoV1 = 'x'; m.relationships[0].campoV1 = 'x'; });
    } else {
      const page = join(dir, 'application-component', 'pedidos.md');
      const text = readFileSync(page, 'utf8');
      const out = text.replace(/^type: .*$/m, '$&\ncampoV1: x').replace(/^( +)to: .*$/m, '$&\n$1campoV1: x');
      assert.equal(out.match(/campoV1/g).length, 2);
      writeFileSync(page, out);
    }
  };
  assert.deepEqual(checkCompat({ v1: ROOT, v0: ROOT, tamper }).flatMap(r => r.lost), []);
});

test('checkCompat: campo novo no topo do model.json é apontado', () => {
  const tamper = (dir, store) => { if (store === 'json') edit(join(dir, 'model.json'), m => { m.campoV1 = 'x'; }); };
  const [json, markdown] = checkCompat({ v1: ROOT, v0: ROOT, tamper });
  assert.deepEqual(json.lost, ['model.json.campoV1']);
  assert.deepEqual(markdown.lost, []);
});

test('checkCompat: o autor que a v1 grava na rodada entra na conferência', () => {
  const seen = {};
  const res = checkCompat({ v1: ROOT, v0: ROOT, tamper: (dir, store) => { seen[store] = snapshot(dir)['changelog.json'].at(-1).author; } });
  assert.deepEqual(seen, { json: 'Equipe de Arquitetura', markdown: 'Equipe de Arquitetura' });
  assert.deepEqual(res.flatMap(r => r.lost), []);
});

test('checkCompat: a opção da v1 no archlens.json entra na conferência', () => {
  const seen = {};
  checkCompat({ v1: ROOT, v0: ROOT, tamper: (dir, store) => { seen[store] = snapshot(dir)['archlens.json'].outputs; } });
  assert.deepEqual(seen, { json: ['document'], markdown: ['document'] });
});

test('checkCompat: um comando que falha derruba a checagem com a saída dele', () => {
  const tamper = (dir, store) => { if (store === 'json') writeFileSync(join(dir, 'model.json'), '{'); };
  assert.throws(() => checkCompat({ v1: ROOT, v0: ROOT, tamper }), /json.*0\.x.*validate/s);
});

test('snapshot: a perda da descrição ou do texto livre de uma página é apontada; o bloco gerado pode mudar', () => {
  const page = (text, links, own) => {
    const dir = mkdtempSync(join(tmpdir(), 'archlens-snapshot-'));
    writeFileSync(join(dir, 'p.md'), `---\nid: p\n---\n# P\n\n${text}\n\n<!-- archlens:begin -->\n${links}\n<!-- archlens:end -->\n\n${own}\n`);
    return snapshot(dir);
  };
  const before = page('Recebe os pedidos.', '- a', 'Nota da equipe.');
  assert.deepEqual(lostPaths(before, page('Recebe os pedidos.', '- a\n- b', 'Nota da equipe.')), []);
  assert.deepEqual(lostPaths(before, page('', '- a', 'Nota da equipe.')), ['p.md.body']);
  assert.deepEqual(lostPaths(before, page('Recebe os pedidos.', '- a', '')), ['p.md.body']);
});

test('checkCompat: a página que a 0.x regrava tem descrição e texto livre', () => {
  let seen;
  checkCompat({ v1: ROOT, v0: ROOT, tamper: (dir, store) => { if (store === 'markdown') seen = snapshot(dir)['application-component/pedidos.md']; } });
  assert.match(seen.body, /Recebe os pedidos\.[^]*Texto livre/);
});
