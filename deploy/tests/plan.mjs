// The API of the server, as the tests of this folder use it: `srv.url`, without login, and a base called "loja".
import assert from 'node:assert/strict';

export const post = (srv, path, body) => fetch(`${srv.url}/api/bases/loja/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** An open plan that makes `n` elements. */
export async function planned(srv, n) {
  const elements = Array.from({ length: n }, (_, i) => ({ id: `sistema-${i}`, name: `Sistema ${i}`, type: 'application-component', description: 'x'.repeat(200) }));
  const first = await (await post(srv, 'plan/edit', { edit: { op: 'create', names: ['Semente'], type: 'application-component' } })).json();
  const draft = { ...first.draft, plan: null, edits: {}, delta: { 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'teste' }, model: { elements, relationships: [] } } };
  const out = await (await post(srv, 'plan/open', { draft })).json();
  assert.ok(out.opsHash, JSON.stringify(out).slice(0, 500));
  return { draft: out.draft, confirm: out.opsHash };
}
