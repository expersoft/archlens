import { describe, expect, it } from 'vitest';
import type { Catalog, ElementEntry, Palette } from '../api';
import { buildTree, foldersOf, visibleRows, type TreeNode } from '../tree';
import served from './palette.fixture.json';
import { createAt, whereText } from './places';

const p = served as Palette;
const el = (id: string, type: string, over: Partial<ElementEntry> = {}): ElementEntry => {
  const t = p.types.find((x) => x.type === type);
  return { id, name: id, type, layer: t?.layer ?? 'other', typeLabel: t?.label ?? type, ...over };
};
const base = [
  el('varejo', 'grouping', { name: 'Varejo' }), el('velha', 'grouping', { status: 'retired' }), el('saindo', 'grouping', { change: '−' }), el('atacado', 'grouping'),
  el('loja', 'application-component', { name: 'Plataforma de E-commerce', kind: 'softwareSystem', unit: 'varejo' }),
  el('loja.web', 'application-component', { name: 'Site', kind: 'container', parent: 'loja', unit: 'varejo' }),
  el('loja.web.c', 'application-component', { kind: 'component', parent: 'loja.web', unit: 'varejo' }),
  el('banco', 'application-component', { kind: 'softwareSystem', external: true }), el('antigo', 'application-component', { kind: 'softwareSystem', status: 'retired' }),
  el('fora', 'application-component', { kind: 'softwareSystem', change: '−' }),
  el('pedir', 'business-process', { unit: 'varejo' }), el('meta', 'goal', { unit: 'varejo' }), el('estranho', 'inventado', { layer: 'business' }), el('erp', 'application-component', { kind: 'softwareSystem', unit: 'atacado' }),
];
const c: Catalog = { id: 'b', name: 'B', views: [], elements: base, uses: { varejo: ['erp'] } };
const keys = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => [n.key, ...keys(n.children)]);
const rowsOf = (cat: Catalog, unit?: string) => { const t = buildTree(cat, unit); return visibleRows(t, new Set(keys(t))); };
const at = (key: string, unit?: string) => {
  const row = rowsOf(c, unit).find((r) => r.key === key);
  if (!row) throw new Error(key);
  return createAt(row, p, c, unit);
};
const types = (x: ReturnType<typeof createAt>) => (x && 'offer' in x ? x.offer.types.map((t) => t.type) : null);
const picks = (x: ReturnType<typeof createAt>) => (x && 'pick' in x ? x.pick.map((f) => f.folder.label) : null);

describe('o que cada linha cria', () => {
  it('a pasta das unidades: uma unidade', () => { expect(at('units')).toEqual({ offer: { types: [p.unit], place: {}, at: 'units' } }); });
  it('uma unidade: escolhe a pasta, as vazias também, e fica nela', () => {
    const x = at('units/varejo');
    expect(picks(x)).toEqual(['Ofertas', 'Serviços', 'Processos e funções', 'Pessoas e papéis', 'Informações', 'Sistemas', 'Serviços e funções de aplicação', 'Dados', 'Nós e software', 'Serviços de tecnologia', 'Redes', 'Artefatos']);
    expect(x && 'pick' in x && x.pick[0].offer).toMatchObject({ place: { group: 'varejo' }, at: 'units/varejo/offers' });
  });
  it('a pasta de uma unidade, também a de uma camada sem pastas fixas', () => {
    expect(at('units/varejo/processes')).toMatchObject({ offer: { place: { group: 'varejo' }, at: 'units/varejo/processes' } });
    expect(types(at('units/varejo/processes'))![0]).toBe('business-process');
    expect(types(at('units/varejo/goal'))).toEqual(['goal']);
  });
  it('uma camada: escolhe a pasta, sem unidade; a pasta dela cria direto', () => {
    expect(picks(at('layer/business'))).toEqual(['Ofertas', 'Serviços', 'Processos e funções', 'Pessoas e papéis', 'Informações']);
    expect(at('layer/business/processes')).toMatchObject({ offer: { place: {}, at: 'layer/business/processes' } });
    expect(picks(at('layer/motivation'))).toContain('Princípio');
  });
  it('com a árvore recortada, as pastas de camada criam na unidade', () => {
    expect(at('layer/business/processes', 'varejo')).toMatchObject({ offer: { place: { group: 'varejo' } } });
  });
  it('um sistema: contêiner ou banco; um contêiner: componente', () => {
    expect(at('layer/application/systems/loja')).toEqual({ offer: { types: p.inside.softwareSystem, place: { parent: 'loja' }, at: 'layer/application/systems/loja' } });
    expect(at('units/varejo/systems/loja/loja.web')).toEqual({ offer: { types: p.inside.container, place: { parent: 'loja.web' }, at: 'units/varejo/systems/loja/loja.web' } });
  });
  it.each(['layer/application/systems/loja/loja.web/loja.web.c', 'layer/application/systems/banco', 'layer/application/systems/antigo', 'layer/application/systems/fora', 'units/velha', 'units/saindo',
    'layer/business/processes/pedir', 'layer/business/misc', 'units/varejo/uses', 'units/varejo/uses/atacado', 'units/varejo/uses/atacado/erp'])('%s não cria nada', (key) => { expect(at(key)).toBeNull(); });
});

it('todo tipo está numa pasta só, e o criado cai na pasta de onde se criou', () => {
  const layers = ['motivation', 'strategy', 'business', 'application', 'technology', 'implementation'];
  const all = layers.flatMap((l) => foldersOf(l, p).map((f) => ({ l, f })));
  expect(all.flatMap(({ f }) => f.types).sort()).toEqual(p.types.map((t) => t.type).sort());
  for (const { l, f } of all) for (const type of f.types) {
    const cat: Catalog = { id: 'x', name: 'X', views: [], elements: [el('u', 'grouping'), el('novo', type, { unit: 'u' })] };
    const found = rowsOf(cat).filter((r) => r.id === 'novo').map((r) => r.key);
    expect(found).toEqual([`units/u/${f.key}/novo`, `layer/${l}/${f.key}/novo`]);
  }
});

it('onde vai ficar, numa frase', () => {
  const t = (type: string) => p.types.find((x) => x.type === type)!;
  expect(whereText(t('business-process'), { group: 'varejo' }, c)).toBe('Processo de negócio, na unidade Varejo');
  expect(whereText(t('business-process'), {}, c)).toBe('Processo de negócio, sem unidade');
  expect(whereText(p.inside.softwareSystem[0], { parent: 'loja' }, c)).toBe('Contêiner, em Plataforma de E-commerce');
  expect(whereText(p.inside.softwareSystem[1], { parent: 'loja' }, c)).toBe('Banco de dados, em Plataforma de E-commerce');
  expect(whereText(p.unit, {}, c)).toBe('Unidade de negócio');
});
