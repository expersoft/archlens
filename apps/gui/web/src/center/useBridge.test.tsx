// What the diagram says of the chosen node, and what it is told: where it is, the frames, the keys and the paint.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeEvent } from '../bridge';
import type { Step } from '../history';
import type { Navigation } from '../nav/useNavigation';
import type { Source } from '../source';
import { useBridge, useSelection } from './useBridge';

const step = (html: string, over: object = {}) => ({ view: { html, data: { nodes: { a: { name: 'A' }, b: { name: 'B' } }, edges: [], frames: { u: { name: 'U' } }, boundaries: ['s'] }, ...over } }) as unknown as Step;
const onKey = vi.fn(), onPicked = vi.fn(), onOver = vi.fn(), onLine = vi.fn();
function hook(first: Step) {
  const nav = (s: Step) => ({ step: s, say: vi.fn(), nameOf: (id: string) => id, expand: vi.fn() }) as unknown as Navigation;
  const r = renderHook(({ at }: { at: Step }) => {
    const sel = useSelection();
    sel.now.current.step = at;
    return { sel, ...useBridge({ sel, nav: nav(at), source: { stamp: 's' } as Source, busy: false, leave: () => true, onKey, onPicked, onOver, onLine }) };
  }, { initialProps: { at: first } });
  const sent = vi.fn();
  (r.result.current.sel.frame as { current: unknown }).current = { contentWindow: { postMessage: sent } };
  const say = (e: BridgeEvent) => act(() => r.result.current.onEvent(e));
  return { ...r, sent, say, box: () => r.result.current.sel.box.get() };
}
const at = (id: string | null, x = 1): BridgeEvent => ({ type: 'box', id, x, y: 2, w: 3, h: 4, visible: true });
beforeEach(() => vi.clearAllMocks());

describe('a posição do nó', () => {
  it('só a do escolhido; quem ouve é avisado', () => {
    const h = hook(step('<p>1</p>')), heard = vi.fn();
    h.say({ type: 'ready' });
    h.result.current.sel.box.subscribe(heard);
    h.say({ type: 'select', id: 'a' });
    h.say(at('b'));
    expect(h.box()).toBeNull();
    h.say(at('a'));
    expect(h.box()).toEqual({ id: 'a', x: 1, y: 2, w: 3, h: 4, visible: true });
    expect(heard).toHaveBeenCalled();
    h.say({ type: 'select', id: 'b' });
    expect(h.box()).toBeNull();
  });

  it('outra página: volta a null, e o que a de antes ainda diz não vale até a nova ficar pronta', () => {
    const h = hook(step('<p>1</p>'));
    h.say({ type: 'ready' });
    h.say({ type: 'select', id: 'a' });
    h.say(at('a'));
    h.rerender({ at: step('<p>2</p>') });
    expect(h.box()).toBeNull();
    h.say(at('a', 9));
    expect(h.box()).toBeNull();
    h.say({ type: 'ready' });
    h.say(at('a', 5));
    expect(h.box()?.x).toBe(5);
  });

  it('outra visão com o mesmo desenho não recarrega a página: a posição continua', () => {
    const h = hook(step('<p>1</p>'));
    h.say({ type: 'ready' });
    h.say({ type: 'select', id: 'a' });
    h.say(at('a'));
    h.rerender({ at: step('<p>1</p>') });
    expect(h.box()?.id).toBe('a');
  });
});

it('escolher uma moldura ou o sistema em volta destaca no diagrama', () => {
  const h = hook(step('<p>1</p>'));
  for (const id of ['u', 's']) {
    act(() => h.result.current.sel.select(id));
    expect(h.sent).toHaveBeenLastCalledWith({ source: 'archlens-host', type: 'select', id }, '*');
  }
  act(() => h.result.current.sel.select('fora'));
  expect(h.sent).toHaveBeenLastCalledWith({ source: 'archlens-host', type: 'select', id: null }, '*');
});

it('F2 e Delete vão para quem edita', () => {
  const h = hook(step('<p>1</p>'));
  const key = { type: 'key' as const, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  h.say({ ...key, key: 'F2' });
  h.say({ ...key, key: 'Delete' });
  expect(onKey.mock.calls).toEqual([['F2'], ['Delete']]);
});

it('o que sai é pintado, e de novo na página nova', () => {
  const h = hook(step('<p>1</p>'));
  act(() => h.result.current.sel.mark(['a']));
  expect(h.sent).toHaveBeenLastCalledWith({ source: 'archlens-host', type: 'mark', ids: ['a'] }, '*');
  h.sent.mockClear();
  h.say({ type: 'ready' });
  expect(h.sent).toHaveBeenCalledWith({ source: 'archlens-host', type: 'mark', ids: ['a'] }, '*');
  act(() => h.result.current.sel.mark([]));
  h.sent.mockClear();
  h.say({ type: 'ready' });
  expect(h.sent).not.toHaveBeenCalled();
});

it('no mapa resumido nada se destaca nem se pinta', () => {
  const h = hook(step('<p>1</p>', { summary: { units: [] } }));
  act(() => { h.result.current.sel.select('a'); h.result.current.sel.mark(['a']); });
  h.say({ type: 'ready' });
  expect(h.sent).not.toHaveBeenCalled();
  expect(h.box()).toBeNull();
});
