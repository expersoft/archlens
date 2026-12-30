import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Catalog } from './api';
import { useScreen } from './screen';
import type { Source } from './source';

type Pending<T> = { ok(v: T): Promise<void>; fail(m: string): Promise<void> };
function deferred<T>(): Pending<T> & { p: Promise<T> } {
  let ok!: (v: T) => void, fail!: (e: Error) => void;
  const p = new Promise<T>((a, b) => { ok = a; fail = b; });
  return { p, ok: (v) => act(async () => { ok(v); }), fail: (m) => act(async () => { fail(new Error(m)); }) };
}
/** A source whose catalog answers when told. */
function source(stamp: string, base = 'b', showing: Source['showing'] = 'base') {
  const cat = deferred<Catalog>();
  const catalog = vi.fn(() => cat.p);
  return { src: { base, stamp, showing, catalog } as unknown as Source, catalog, cat, data: { id: base, name: stamp, views: [], elements: [] } as Catalog };
}
/** The hook with a view that draws when told; `drawn`: what is on screen. */
function mount(first: Source | null) {
  const draws: { stamp: string; signal: AbortSignal; d: Pending<void> }[] = [];
  let drawn = '';
  const seen: string[] = [];
  const redraw = (s: Source, signal: AbortSignal) => {
    const d = deferred<void>();
    draws.push({ stamp: s.stamp, signal, d });
    return d.p.then(() => () => { drawn = s.stamp; });
  };
  const hook = renderHook(({ w }) => { const s = useScreen(w, redraw); seen.push(`${s.catalog?.name ?? '-'}/${s.source?.stamp ?? '-'}`); return s; }, { initialProps: { w: first } });
  return { hook, draws, seen, drawn: () => drawn, want: (w: Source | null) => hook.rerender({ w }) };
}
async function shown(stamp = '1') {
  const a = source(stamp);
  const m = mount(a.src);
  await m.draws[0].d.ok();
  await a.cat.ok(a.data);
  return { ...m, a };
}

describe('useScreen', () => {
  it('catálogo e visão trocam no mesmo desenho', async () => {
    const { hook, draws, drawn, want, seen } = await shown();
    const b = source('2');
    want(b.src);
    expect(hook.result.current.wanted).toBe(b.src);
    await draws[1].d.ok(); // the view came first: nothing changes
    expect([hook.result.current.catalog?.name, hook.result.current.source?.stamp, drawn()]).toEqual(['1', '1', '1']);
    await b.cat.ok(b.data);
    expect([hook.result.current.catalog?.name, hook.result.current.source?.stamp, drawn()]).toEqual(['2', '2', '2']);
    expect(hook.result.current.wanted).toBeNull();
    expect(new Set(seen)).toEqual(new Set(['-/-', '1/1', '2/2'])); // never one of each
  });

  it('o catálogo chega antes: espera a visão', async () => {
    const { hook, draws, drawn, want } = await shown();
    const b = source('2');
    want(b.src);
    await b.cat.ok(b.data);
    expect(hook.result.current.catalog?.name).toBe('1');
    await draws[1].d.ok();
    expect([hook.result.current.catalog?.name, drawn()]).toEqual(['2', '2']);
  });

  it('a visão que não se desenha não segura a troca', async () => {
    const { hook, draws, drawn, want } = await shown();
    const b = source('2');
    want(b.src);
    await b.cat.ok(b.data);
    await draws[1].d.fail('não existe');
    expect(hook.result.current).toMatchObject({ source: b.src, error: null });
    expect(drawn()).toBe('1');
  });

  it('dois rascunhos seguidos: só o último entra', async () => {
    const { hook, draws, drawn, want, seen } = await shown();
    const b = source('2'), c = source('3');
    want(b.src);
    want(c.src);
    expect(draws[1].signal.aborted).toBe(true);
    await draws[2].d.ok();
    await c.cat.ok(c.data);
    await draws[1].d.ok(); // the first answers late
    await b.cat.ok(b.data);
    expect([hook.result.current.catalog?.name, drawn()]).toEqual(['3', '3']);
    expect(seen).not.toContain('2/2');
  });

  it('o catálogo do rascunho falha: a fonte antiga fica e o erro traz o motivo; outro rascunho o limpa', async () => {
    const { hook, draws, drawn, want } = await shown();
    const b = source('2'), c = source('3');
    want(b.src);
    await draws[1].d.ok();
    await b.cat.fail('plano bloqueado');
    expect(hook.result.current).toMatchObject({ source: { stamp: '1' }, wanted: null, error: { stamp: '2', text: 'plano bloqueado' } });
    expect(drawn()).toBe('1');
    want(c.src);
    expect(hook.result.current.error).toBeNull();
    await draws[2].d.ok();
    await c.cat.ok(c.data);
    expect(hook.result.current).toMatchObject({ source: { stamp: '3' }, error: null });
  });

  it('voltar ao que está na tela desiste da espera; o catálogo já lido não é pedido de novo', async () => {
    const { hook, draws, want, a } = await shown();
    const b = source('2', 'b', 'draft');
    want(b.src);
    want(a.src);
    expect(draws[1].signal.aborted).toBe(true);
    expect(hook.result.current).toMatchObject({ source: { stamp: '1' }, wanted: null, error: null });
    await b.cat.ok(b.data);
    expect(hook.result.current.source?.stamp).toBe('1');
    want({ ...b.src });
    await draws[2].d.ok();
    want({ ...a.src });
    await draws[3].d.ok();
    expect(hook.result.current.source?.stamp).toBe('1');
    expect(a.catalog).toHaveBeenCalledTimes(1);
  });

  it('outra base: nada da anterior fica na tela enquanto a nova não chega', async () => {
    const { hook, want } = await shown();
    want(source('1', 'outra').src);
    expect(hook.result.current).toMatchObject({ source: null, catalog: null });
  });
});
