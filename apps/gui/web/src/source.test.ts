import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftSource, savedSource, type Source } from './source';

const DRAFT = { base: { id: 'b' }, delta: { x: 1 } };
const SPEC = { notation: 'c4' };
const calls = () => {
  const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', f);
  return () => f.mock.calls.map(([url, init]) => [url, init?.body === undefined ? undefined : JSON.parse(init.body as string)]);
};
afterEach(() => vi.unstubAllGlobals());

const folder = { title: 'T', ids: ['a'], around: true, notation: 'c4' as const };
const ASKS: [string, (s: Source) => Promise<unknown>, saved: [string, unknown], draft: [string, unknown]][] = [
  ['catalog', (s) => s.catalog(), ['catalog', undefined], ['plan/catalog', {}]],
  ['view', (s) => s.view(SPEC), ['view', { spec: SPEC }], ['plan/view', { spec: SPEC }]],
  ['view com a tabela', (s) => s.view(SPEC, { answer: true }), ['view', { spec: SPEC, answer: true }], ['plan/view', { spec: SPEC, answer: true }]],
  ['actions sem visão', (s) => s.actions('a'), ['elements/a/actions', undefined], ['plan/actions', { id: 'a' }]],
  ['actions sobre a visão', (s) => s.actions('a', SPEC), ['elements/a/actions', { spec: SPEC }], ['plan/actions', { id: 'a', spec: SPEC }]],
  ['actions com a notação', (s) => s.actions('a', 'c4'), ['elements/a/actions', { notation: 'c4' }], ['plan/actions', { id: 'a', notation: 'c4' }]],
  ['flip', (s) => s.flip(SPEC), ['flip', { spec: SPEC }], ['plan/flip', { spec: SPEC }]],
  ['folder', (s) => s.folder(folder), ['folder', folder], ['plan/folder', folder]],
  ['crossing', (s) => s.crossing(['u1', 'u2']), ['crossing', { units: ['u1', 'u2'] }], ['plan/crossing', { units: ['u1', 'u2'] }]],
  ['find', (s) => s.find('pag & to'), ['find?q=pag%20%26%20to', undefined], ['plan/find', { q: 'pag & to' }]],
  ['element', (s) => s.element('a/b'), ['elements/a%2Fb', undefined], ['plan/element', { id: 'a/b' }]],
];

describe('a base gravada e o rascunho respondem à mesma interface', () => {
  it.each(ASKS)('%s', async (_name, ask, [savedPath, savedBody], [draftPath, draftBody]) => {
    const sent = calls();
    await ask(savedSource('b 1', 1));
    await ask(draftSource('b 1', DRAFT, 1, 7));
    expect(sent()).toEqual([[`/api/bases/b%201/${savedPath}`, savedBody], [`/api/bases/b%201/${draftPath}`, { draft: DRAFT, ...(draftBody as object) }]]);
  });

  it('o elemento da base não está removido e diz se há documentação', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ card: null, actions: [], docs: true }), { status: 200 })));
    expect(await savedSource('b', 1).element('a')).toEqual({ card: null, docs: true, removed: false });
  });

  it('a visão cancelada não chega', async () => {
    calls();
    const ctl = new AbortController();
    ctl.abort();
    for (const s of [savedSource('b', 1), draftSource('b', DRAFT, 1, 1)]) await expect(s.view(SPEC, { signal: ctl.signal })).rejects.toThrow('pedido cancelado');
  });
});

it('o carimbo muda com a base e com o rascunho, e nunca é o mesmo entre os dois', () => {
  const all = [savedSource('b', 1), savedSource('b', 2), savedSource('c', 1), draftSource('b', DRAFT, 1, 1), draftSource('b', DRAFT, 1, 2), draftSource('b', DRAFT, 2, 1), draftSource('c', DRAFT, 1, 1)];
  expect(new Set(all.map((s) => s.stamp)).size).toBe(all.length);
  expect(savedSource('b', 1).stamp).toBe(savedSource('b', 1).stamp);
  expect(all.map((s) => s.showing)).toEqual(['base', 'base', 'base', 'draft', 'draft', 'draft', 'draft']);
});
