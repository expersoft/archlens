import { describe, expect, it } from 'vitest';
import { initialHistory, reducer, type HistoryAction, type Step } from './history';

const step = (label: string): Step => ({
  kind: 'Menu', label, ms: 1,
  view: { html: '', data: null, alerts: [], nodes: [], ms: { resolve: 0, layout: 0, render: 0 }, spec: {}, title: label, cached: false },
});
const run = (...as: HistoryAction[]) => as.reduce(reducer, initialHistory);

describe('history reducer', () => {
  it('resposta atrasada é descartada', () => {
    const s = run({ type: 'request', ticket: 1 }, { type: 'request', ticket: 2 },
      { type: 'loaded', ticket: 2, step: step('2') }, { type: 'loaded', ticket: 1, step: step('1') });
    expect(s.steps.map((x) => x.label)).toEqual(['2']);
  });
  it('voltar e abrir corta o futuro', () => {
    const s = run(
      { type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') },
      { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: step('b') },
      { type: 'request', ticket: 3 }, { type: 'loaded', ticket: 3, step: step('c') },
      { type: 'go', index: 0 },
      { type: 'request', ticket: 4 }, { type: 'loaded', ticket: 4, step: step('d') });
    expect(s.steps.map((x) => x.label)).toEqual(['a', 'd']);
    expect(s.cur).toBe(1);
  });
  it('falha não muda a trilha', () => {
    const a = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') });
    const s = reducer(reducer(a, { type: 'request', ticket: 2 }), { type: 'failed', ticket: 2, error: 'x' });
    expect(s.steps).toEqual(a.steps);
    expect(s.cur).toBe(a.cur);
    expect(s.error).toBe('x');
    expect(reducer(s, { type: 'request', ticket: 3 }).error).toBeUndefined();
  });
  it('ir a um passo descarta a carga pendente: a resposta tardia não tira o usuário dali', () => {
    const a = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') },
      { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: step('b') }, { type: 'request', ticket: 3 });
    const s = reducer(reducer(a, { type: 'go', index: 0 }), { type: 'loaded', ticket: 3, step: step('c') });
    expect(s.pending).toBeNull();
    expect(s.steps.map((x) => x.label)).toEqual(['a', 'b']);
    expect(s.cur).toBe(0);
  });
  it('ir a um passo apaga o erro de antes', () => {
    const a = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') }, { type: 'request', ticket: 2 }, { type: 'failed', ticket: 2, error: 'x' });
    expect(reducer(a, { type: 'go', index: 0 }).error).toBeUndefined();
  });
  it('loaded com `at` troca o passo no lugar e vai a ele: nada se empilha nem se corta', () => {
    const s = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') }, { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: step('b') },
      { type: 'home' }, { type: 'request', ticket: 3 }, { type: 'loaded', ticket: 3, step: step('a de novo'), at: 0 });
    expect(s.steps.map((x) => x.label)).toEqual(['a de novo', 'b']);
    expect(s).toMatchObject({ cur: 0, home: false, pending: null });
  });
  it('settle libera o pedido pendente sem passo novo, só se o ticket é o atual', () => {
    const s = run({ type: 'request', ticket: 1 });
    expect(reducer(s, { type: 'settle', ticket: 0 }).pending).toBe(1);
    expect(reducer(s, { type: 'settle', ticket: 1 }).pending).toBeNull();
  });
  it('request guarda o rótulo da espera', () => {
    const s = run({ type: 'request', ticket: 1, label: 'Contexto: Loja' });
    expect(s.pending).toBe(1);
    expect(s.pendingLabel).toBe('Contexto: Loja');
  });
  it('cancel com o ticket da espera limpa sem erro', () => {
    const s = run({ type: 'request', ticket: 1, label: 'x' }, { type: 'cancel', ticket: 1 });
    expect(s.pending).toBeNull();
    expect(s.error).toBeUndefined();
    expect(reducer(run({ type: 'request', ticket: 2 }), { type: 'cancel', ticket: 1 }).pending).toBe(2);
  });
  it('loaded de um ticket cancelado é ignorado', () => {
    const a = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') });
    const s = [{ type: 'request', ticket: 2 }, { type: 'cancel', ticket: 2 }, { type: 'loaded', ticket: 2, step: step('b') }]
      .reduce((st, x) => reducer(st, x as HistoryAction), a);
    expect(s.steps).toEqual(a.steps);
    expect(s.cur).toBe(0);
  });
  it('replace troca a visão no mesmo passo, sem empilhar nem mexer no futuro ou na espera', () => {
    const [a, b2] = [step('a'), step('b')];
    const s = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: { ...a, matrix: true } },
      { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: b2 }, { type: 'go', index: 0 }, { type: 'request', ticket: 3 });
    const whole = { ...a.view, html: 'completa' };
    const r = reducer(s, { type: 'replace', from: a.view, view: whole, ms: 9 });
    expect(r.steps).toEqual([{ ...a, matrix: true, view: whole, ms: 9 }, b2]);
    expect([r.cur, r.pending]).toEqual([0, 3]);
  });
  it('replace de uma visão que não é a mostrada não faz nada', () => {
    const [a, b2] = [step('a'), step('b')];
    const s = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: a }, { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: b2 });
    expect(reducer(s, { type: 'replace', from: a.view, view: a.view, ms: 1 })).toBe(s);
  });
  it('começa no Início; abrir uma visão sai dele, e voltar guarda os passos', () => {
    expect(initialHistory.home).toBe(true);
    const a = run({ type: 'request', ticket: 1 }, { type: 'loaded', ticket: 1, step: step('a') }, { type: 'request', ticket: 2 }, { type: 'loaded', ticket: 2, step: step('b') });
    expect(a.home).toBe(false);
    const h = reducer(a, { type: 'home' });
    expect([h.home, h.cur, h.steps.length]).toEqual([true, 1, 2]);
    expect(reducer(h, { type: 'go', index: 0 })).toMatchObject({ home: false, cur: 0 });
    const c = [{ type: 'request', ticket: 3 }, { type: 'loaded', ticket: 3, step: step('c') }].reduce((st, x) => reducer(st, x as HistoryAction), h);
    expect(c.steps.map((x) => x.label)).toEqual(['a', 'b', 'c']);
    expect(c).toMatchObject({ home: false, cur: 2 });
    expect(reducer(c, { type: 'reset' }).home).toBe(true);
  });
  it('ir ao Início descarta a espera e o erro: a resposta tardia não sai dele', () => {
    const h = run({ type: 'request', ticket: 1, label: 'a' }, { type: 'home' });
    expect(h.pending).toBeNull();
    expect(h.pendingLabel).toBeUndefined();
    expect(reducer(h, { type: 'loaded', ticket: 1, step: step('a') })).toBe(h);
    expect(run({ type: 'request', ticket: 1 }, { type: 'failed', ticket: 1, error: 'x' }, { type: 'home' }).error).toBeUndefined();
  });
  it('no Início, o que falha, se cancela ou só esclarece não sai dele', () => {
    const w = run({ type: 'request', ticket: 1 });
    for (const a of [{ type: 'failed', ticket: 1, error: 'x' }, { type: 'cancel', ticket: 1 }, { type: 'settle', ticket: 1 }] as HistoryAction[]) expect(reducer(w, a).home).toBe(true);
  });
});
