import { describe, expect, it } from 'vitest';
import { groupViews } from './viewGroups';
import type { ViewEntry } from './api';

const v = (key: string, spec: ViewEntry['spec'], title = key, saved = true): ViewEntry => ({ key, title, spec, saved });
const one = (spec: ViewEntry['spec'], title = 'T') => {
  const g = groupViews([v('k', spec, title)]);
  return { g, row: g.c4[0] ?? g.archimate[0] };
};

describe('groupViews', () => {
  it('notação pela spec', () => {
    expect(one({ notation: 'c4', level: 'x' }).g.c4).toHaveLength(1);
    expect(one({ notation: 'archimate', level: 'container' }).g.archimate).toHaveLength(1);
  });
  it('notação pelo level', () => {
    for (const level of ['landscape', 'context', 'container', 'component', 'dynamic']) expect(one({ level }).g.c4).toHaveLength(1);
    expect(one({}).g.archimate).toHaveLength(1);
    expect(one({ level: 'desconhecido' }).g.archimate).toHaveLength(1);
  });
  it('profundidade C4', () => {
    const d = (level: string) => one({ level }).row.depth;
    expect([d('landscape'), d('context'), d('container'), d('component'), d('dynamic')]).toEqual([0, 1, 2, 3, 0]);
    expect(one({ notation: 'archimate', level: 'container' }).row.depth).toBe(0);
  });
  it('título em duas linhas', () => {
    const a = one({ level: 'context' }, 'Contexto — Plataforma de E-commerce').row;
    expect([a.title, a.subtitle]).toEqual(['Contexto', 'Plataforma de E-commerce']);
    const b = one({ level: 'landscape' }, 'Plataformas').row;
    expect([b.title, b.subtitle]).toEqual(['Plataformas', null]);
  });
  it('quadradinho de camada', () => {
    const lv = (spec: ViewEntry['spec']) => one(spec).row.layerVar;
    const vp = (viewpoint: string) => lv({ notation: 'archimate', viewpoint });
    expect(vp('business')).toBe('biz');
    expect(vp('application')).toBe('app');
    expect(vp('application-cooperation')).toBe('app');
    expect(vp('technology')).toBe('tech');
    expect(vp('strategy')).toBe('str');
    expect(vp('motivation')).toBe('mot');
    expect(vp('implementation-migration')).toBe('impl');
    expect(vp('implementation-deployment')).toBeNull();
    expect(lv({ notation: 'archimate', layers: ['technology'] })).toBe('tech');
    expect(lv({ notation: 'archimate', layers: ['business', 'technology'] })).toBeNull();
    expect(lv({ level: 'context' })).toBeNull();
  });
  it('ordem preservada dentro de cada grupo', () => {
    const g = groupViews([v('a', { level: 'context' }), v('b', {}), v('c', { level: 'landscape' }), v('d', { viewpoint: 'business' })]);
    expect(g.c4.map((r) => r.key)).toEqual(['a', 'c']);
    expect(g.archimate.map((r) => r.key)).toEqual(['b', 'd']);
  });
});
