import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../bridge', async (orig) => ({ ...(await orig<typeof import('../bridge')>()), send: vi.fn() }));
import { send, type HostMessage } from '../bridge';
import { ANSWER_MS, MISS, MISS_MS, useLinkDrag, type LinkDrag, type LinkDragProps } from './useLinkDrag';

let drag: LinkDrag, props: LinkDragProps, under: () => Element | null, again: (p: Partial<LinkDragProps>) => void, unmount: () => void;
const pick = vi.fn(), say = vi.fn(), onDrop = vi.fn(), click = vi.fn(), chosen = vi.fn(), capture = vi.fn();
const frame = { current: null as HTMLIFrameElement | null };
function Host(p: LinkDragProps) {
  drag = useLinkDrag(p);
  return (
    <>
      <iframe ref={(e) => { frame.current = e; }} title="d" />
      <button type="button" onPointerDown={(e) => drag.start('a', e, { click, origin: { x: 1, y: 2 } })}>ponto</button>
      <div className="at-tree" data-testid="tree">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: of the test */}
        {['a', 'b', 'c'].map((id) => /* biome-ignore lint/a11y/noStaticElementInteractions: of the test */ <div key={id} data-link-id={id} onPointerDown={(e) => drag.start(id, e)} onClick={() => chosen(id)}>{id}</div>)}
        <div data-testid="pasta">pasta</div>
      </div>
    </>
  );
}
const $ = (s: string) => document.querySelector(s)!;
const row = (id: string) => $(`[data-link-id="${id}"]`), page = () => $('iframe'), point = () => $('button');
const at = (x: number, y: number, more = {}) => ({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse', buttons: 1, bubbles: true, ...more });
const down = (el: Element, more = {}) => fireEvent.pointerDown(el, at(100, 100, more));
const move = (x: number, y: number, el: Element | null, more = {}) => { under = () => el; fireEvent.pointerMove(document.body, at(x, y, more)); };
const up = (x: number, y: number, el: Element | null) => { under = () => el; fireEvent.pointerUp(document.body, at(x, y, { buttons: 0 })); };
/** Of the mouse or of a finger: the one of the keyboard has no `detail`. */
const tap = (el: Element) => fireEvent.click(el, { detail: 1 });
const tick = () => act(() => { vi.advanceTimersByTime(17); });
type Over = Extract<HostMessage, { type: 'over' }>;
const overs = () => vi.mocked(send).mock.calls.map(([, m]) => m).filter((m): m is Over => m.type === 'over');
const answer = (id: string | null, n = overs().filter((o) => o.x !== null).at(-1)!.n) => act(() => drag.onOver({ n, id }));
const pulled = () => { down(point()); move(110, 100, page()); tick(); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  HTMLElement.prototype.setPointerCapture = capture;
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  document.elementFromPoint = () => under();
  props = { sel: { frame, pick }, step: undefined, base: 'b', drawn: true, presenting: false, lock: false, can: () => true, why: (id, from) => (id === from ? 'é a origem' : id === 'c' ? 'c sai' : null), not: ['u'], onDrop, say };
  const r = render(<Host {...props} />);
  again = (p) => { props = { ...props, ...p }; act(() => r.rerender(<Host {...props} />)); };
  unmount = r.unmount;
  page().getBoundingClientRect = () => ({ left: 40, top: 30, right: 900, bottom: 900, width: 860, height: 870 }) as DOMRect;
  $('.at-tree').getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400 }) as DOMRect;
});
afterEach(() => { unmount(); vi.useRealTimers(); });

describe('o começo', () => {
  it('menos de 5 px é o clique, uma vez só; o do navegador não vale', () => {
    down(point()); move(103, 103, page()); up(103, 103, page());
    expect(click).not.toHaveBeenCalled(); // what it opens takes the point away, and the click of a finger, still to come, would go to who is under it
    tap(row('b'));
    expect(click).toHaveBeenCalledTimes(1);
    expect([pick.mock.calls, overs(), chosen.mock.calls]).toEqual([[], [], []]);
    tick(); tap(row('b'));
    expect(chosen).toHaveBeenCalledWith('b');
  });

  it('sem o clique do navegador (um toque demorado), vale mesmo assim, uma vez', () => {
    down(point()); up(100, 100, page());
    act(() => { vi.advanceTimersByTime(1000); });
    expect(click).toHaveBeenCalledTimes(1);
    tap(row('b'));
    expect([click.mock.calls.length, chosen.mock.calls]).toEqual([1, [['b']]]);
  });

  it('depois de cancelar, o clique do teclado vale; o do botão que ainda se solta, não', () => {
    pulled();
    act(() => drag.stop());
    tap(row('b'));
    expect(chosen).not.toHaveBeenCalled();
    fireEvent.click(row('b'));
    expect(chosen).toHaveBeenCalledTimes(1);
  });

  it('numa linha, menos de 5 px deixa o clique do navegador e não captura', () => {
    down(row('b')); move(103, 100, row('b')); up(103, 100, row('b'));
    tap(row('b'));
    expect(chosen).toHaveBeenCalledWith('b');
    expect(capture).not.toHaveBeenCalled();
  });

  it('botão direito, segundo dedo e quem não pode não começam', () => {
    down(point(), { button: 2 }); move(150, 100, page()); tick();
    down(point(), { isPrimary: false }); move(150, 100, page()); tick();
    again({ can: () => false });
    down(point()); move(150, 100, page()); tick();
    expect(pick).not.toHaveBeenCalled();
    expect(drag.get()).toBeNull();
  });
});

describe('sobre o diagrama', () => {
  it('pergunta uma vez por quadro, em px da página, com número que cresce', () => {
    down(point()); move(110, 100, page()); move(120, 100, page()); move(140, 130, page());
    expect(pick).toHaveBeenCalledWith({ from: 'a', not: ['u'] });
    expect(overs()).toEqual([]);
    tick();
    expect(overs()).toMatchObject([{ x: 100, y: 100 }]);
    move(141, 130, page()); tick();
    expect(overs()[1].n).toBeGreaterThan(overs()[0].n);
    expect(drag.get()).toEqual({ from: 'a', x0: 1, y0: 2, x: 141, y: 130, over: null });
    answer('b');
    expect(drag.get()!.over).toBe('b');
  });

  it('ao soltar vale o ponto da soltura, e não uma resposta antiga', () => {
    pulled(); const old = overs()[0].n; answer('b');
    up(300, 300, page());
    expect(overs().at(-1)).toMatchObject({ x: 260, y: 270 });
    answer('b', old);
    expect(onDrop).not.toHaveBeenCalled();
    answer('d');
    expect(onDrop.mock.calls).toEqual([['a', 'd']]);
    expect(pick).toHaveBeenLastCalledWith(null);
    expect(overs().at(-1)).toMatchObject({ x: null, y: null });
    act(() => { vi.advanceTimersByTime(ANSWER_MS); });
    expect(say).not.toHaveBeenCalled();
  });

  it('sem resposta, ou no vazio: não liga, avisa, e o aviso sai sozinho', () => {
    pulled(); answer('b'); up(300, 300, page());
    act(() => { vi.advanceTimersByTime(ANSWER_MS - 1); });
    expect(say).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(say).toHaveBeenCalledWith(MISS);
    act(() => { vi.advanceTimersByTime(MISS_MS); });
    const clear = say.mock.calls.at(-1)![0];
    expect([clear(MISS), clear('outro')]).toEqual([null, 'outro']);
    pulled(); up(300, 300, null);
    expect(say).toHaveBeenLastCalledWith(MISS);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('sem um desenho na tela, não pergunta', () => {
    again({ drawn: false });
    pulled(); up(300, 300, page());
    expect([overs(), pick.mock.calls.flat().filter(Boolean)]).toEqual([[], []]);
    expect(say).toHaveBeenCalledWith(MISS);
  });
});

describe('sobre a árvore', () => {
  it('a linha diz quem é, acende, e o diagrama apaga', () => {
    pulled(); answer('d');
    move(50, 200, row('b')); tick();
    expect(overs().at(-1)).toMatchObject({ x: null, y: null });
    expect(row('b').hasAttribute('data-over')).toBe(true);
    expect(drag.get()!.over).toBe('b');
    move(50, 210, row('c')); tick();
    expect(document.querySelectorAll('[data-over]')).toHaveLength(0);
    up(50, 200, row('b')); tap(row('b'));
    expect(onDrop.mock.calls).toEqual([['a', 'b']]);
    expect(chosen).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-over]')).toHaveLength(0);
  });

  it('na origem e em quem não pode: o motivo; numa pasta: o aviso', () => {
    for (const [el, text] of [[row('a'), 'é a origem'], [row('c'), 'c sai'], [$('[data-testid="pasta"]'), MISS]] as const) {
      down(point()); move(50, 200, el); up(50, 200, el); tick();
      expect(say).toHaveBeenLastCalledWith(text);
    }
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('perto das bordas ela rola, e para quando o ponteiro sai', () => {
    const tree = $('.at-tree');
    down(row('a')); move(50, 390, row('b')); tick(); tick(); tick();
    expect(tree.scrollTop).toBe(30);
    move(50, 200, row('b')); tick(); tick();
    expect(tree.scrollTop).toBe(30);
    move(50, 5, row('b')); tick(); tick();
    expect(tree.scrollTop).toBe(10);
  });
});

describe('o que cancela', () => {
  const ways: [string, () => void, string?][] = [
    ['Esc', () => { fireEvent.keyDown(document.body, { key: 'Escape' }); }],
    ['pointercancel', () => { fireEvent.pointerCancel(document.body, at(1, 1)); }],
    ['captura perdida', () => { fireEvent(document.body, new PointerEvent('lostpointercapture', at(1, 1))); }],
    ['janela sem foco', () => { fireEvent.blur(window); }],
    ['segundo dedo', () => { fireEvent.pointerDown(document.body, at(1, 1, { pointerId: 2, isPrimary: false })); }],
    ['solto fora da janela', () => { move(120, 100, page(), { buttons: 0 }); }],
    ['outra visão', () => again({ step: {} as LinkDragProps['step'] }), 'O arrasto parou: a visão mudou.'],
    ['outra base', () => again({ base: 'c' }), 'O arrasto parou: a visão mudou.'],
    ['o chat começou', () => again({ lock: 'chat' }), 'Aguarde o chat terminar para editar'],
  ];
  for (const [name, run, text] of ways) for (const waiting of [false, true]) {
    if (waiting && /captura|solto|pointercancel/.test(name)) continue;
    it(`${name}${waiting ? ', à espera da resposta' : ''}`, () => {
      const adds = vi.spyOn(window, 'addEventListener'), removes = vi.spyOn(window, 'removeEventListener');
      pulled();
      if (waiting) up(300, 300, page());
      run();
      expect(drag.get()).toBeNull();
      expect(pick).toHaveBeenLastCalledWith(null);
      expect(overs().at(-1)).toMatchObject({ x: null, y: null });
      if (text) expect(say.mock.calls).toEqual([[text]]); else expect(say).not.toHaveBeenCalled();
      up(300, 300, row('b')); tap(row('b')); // the button was still down
      if (!waiting) expect(chosen).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(ANSWER_MS); });
      expect([onDrop.mock.calls, click.mock.calls]).toEqual([[], []]);
      const left = new Set(adds.mock.calls.map(([k, f]) => [k, f] as const).filter(([k, f]) => !removes.mock.calls.some(([rk, rf]) => rk === k && rf === f)).map(([k]) => k));
      expect([...left].filter((k) => k.startsWith('pointer') || k === 'click' || k === 'keydown')).toEqual([]);
      adds.mockRestore(); removes.mockRestore();
    });
  }

  it('Esc é só do arrasto; as teclas do nó não abrem nada no meio', () => {
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    pulled();
    for (const key of ['Delete', 'F2', 'c', 'Escape']) fireEvent.keyDown(document.body, { key });
    expect(heard).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', heard);
  });
});
