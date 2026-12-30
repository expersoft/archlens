import { describe, expect, it } from 'vitest';
import type { Catalog, ElementEntry, Palette } from '../api';
import served from './palette.fixture.json';
import { choicesAnywhere, choicesAt, choicesOf, layersOf, otherNotation, typeName } from './palette';

const p = served as Palette;
const e = (id: string, over: Partial<ElementEntry> = {}): ElementEntry => ({ id, name: id, type: 'application-component', layer: 'application', ...over });
const shop = e('loja', { kind: 'softwareSystem', group: 'varejo', unit: 'varejo' });
const web = e('loja.web', { kind: 'container', parent: 'loja', unit: 'varejo' });
const cart = e('loja.web.cart', { kind: 'component', parent: 'loja.web', unit: 'varejo' });
const client = e('cliente', { type: 'business-actor', layer: 'business', kind: 'person', unit: 'varejo' });
const bank = e('banco', { kind: 'softwareSystem', external: true, unit: null });
const unit = e('varejo', { type: 'grouping', layer: 'other' });
const job = e('pedir', { type: 'business-process', layer: 'business', unit: 'varejo' });
const c: Catalog = { id: 'b', name: 'B', views: [], elements: [shop, web, cart, client, bank, unit, job] };
const inC4 = (x: ElementEntry) => choicesAt(p, x, 'c4', c).map((k) => [k.label, k.place]);

describe('em C4', () => {
  it.each<[string, ElementEntry, unknown]>([
    ['sistema da casa', shop, [['Contêiner', { parent: 'loja' }], ['Banco de dados', { parent: 'loja' }]]],
    ['contêiner', web, [['Componente', { parent: 'loja.web' }], ['Contêiner', { parent: 'loja' }], ['Banco de dados', { parent: 'loja' }]]],
    ['componente', cart, [['Componente', { parent: 'loja.web' }]]],
    ['pessoa', client, [['Pessoa', { group: 'varejo' }], ['Sistema', { group: 'varejo' }]]],
    ['sistema externo', bank, [['Pessoa', {}], ['Sistema', {}]]],
    ['unidade', unit, [['Pessoa', { group: 'varejo' }], ['Sistema', { group: 'varejo' }]]],
    ['contêiner sem sistema em volta', e('solto', { kind: 'container', parent: 'sumiu' }), [['Componente', { parent: 'solto' }]]],
  ])('%s', (_n, x, want) => { expect(inC4(x)).toEqual(want); });

  it('o banco de dados leva a etiqueta que o faz um', () => {
    expect(choicesAt(p, shop, 'c4', c)[1]).toMatchObject({ type: 'application-component', tags: ['database'] });
  });
});

describe('em ArchiMate', () => {
  it('os tipos da camada do nó, na unidade dele, começando pelo tipo dele', () => {
    const all = choicesAt(p, job, 'archimate', c);
    expect(all[0]).toMatchObject({ label: 'Processo de negócio', type: 'business-process', place: { group: 'varejo' } });
    expect(all).toHaveLength(p.types.filter((t) => t.layer === 'business').length);
    expect(all.every((x) => x.place.group === 'varejo')).toBe(true);
  });
  it('um sistema ou contêiner oferece também o que cabe nele', () => {
    const inside = (x: ElementEntry) => choicesAt(p, x, 'archimate', c).filter((k) => k.place.parent).map((k) => [k.label, k.place.parent]);
    expect(inside(shop)).toEqual([['Contêiner', 'loja'], ['Banco de dados', 'loja']]);
    expect(inside(web)).toEqual([['Componente', 'loja.web']]);
    expect(inside(bank)).toEqual([]);
    expect(inside(job)).toEqual([]);
  });
  it('a unidade oferece os de Negócio, nela', () => {
    const all = choicesAt(p, unit, 'archimate', c);
    expect(all[0]).toMatchObject({ type: 'business-actor', place: { group: 'varejo' } });
  });
});

it('as camadas, na ordem da árvore, e os tipos de cada uma', () => {
  expect(layersOf(p).map(([, l]) => l)).toEqual(['Negócio', 'Aplicação', 'Tecnologia', 'Estratégia', 'Motivação', 'Implementação', 'Física']);
  expect(choicesOf(p, 'physical', {}).map((x) => x.label)).toEqual(['Equipamento', 'Instalação', 'Rede de distribuição', 'Material']);
});

it('diz como aparece na outra notação', () => {
  const [box, db] = choicesAt(p, shop, 'c4', c);
  expect(otherNotation(box, 'c4')).toBe('Em ArchiMate, aparece como componente de aplicação.');
  expect(otherNotation(db, 'archimate')).toBe('No C4, aparece como contêiner.');
  expect(otherNotation(choicesAt(p, job, 'archimate', c)[0], 'archimate')).toBe('Não aparece nas visões C4.');
  expect(typeName(p, 'application-service')).toBe('serviço de aplicação');
});

describe('sem partir de um nó', () => {
  const free = (about: ElementEntry | null, cat = c) => choicesAnywhere(p, about, 'c4', cat).map((k) => [k.label, k.within ?? null, k.place]);
  it('dentro de um sistema em C4: primeiro o que cabe nele, depois o resto', () => {
    expect(free(shop)).toEqual([
      ['Contêiner', 'softwareSystem', { parent: 'loja' }], ['Banco de dados', 'softwareSystem', { parent: 'loja' }],
      ['Pessoa', null, { group: 'varejo' }], ['Sistema', null, { group: 'varejo' }], ['Componente', 'container', {}],
    ]);
  });
  it('dentro de um contêiner: o componente nele, e contêineres no sistema em volta', () => {
    expect(free(web).slice(0, 3)).toEqual([
      ['Componente', 'container', { parent: 'loja.web' }], ['Contêiner', 'softwareSystem', { parent: 'loja' }], ['Banco de dados', 'softwareSystem', { parent: 'loja' }],
    ]);
  });
  it('na visão geral: pessoa e sistema primeiro', () => {
    expect(free(null).map(([l]) => l)).toEqual(['Pessoa', 'Sistema', 'Contêiner', 'Banco de dados', 'Componente']);
  });
  it('o que não tem onde ficar não é oferecido', () => {
    expect(free(null, { ...c, elements: [] }).map(([l]) => l)).toEqual(['Pessoa', 'Sistema']);
    expect(free(null, { ...c, elements: [bank, { ...shop, change: '−' }] }).map(([l]) => l)).toEqual(['Pessoa', 'Sistema']);
  });
  it('em ArchiMate: a camada do assunto, ou Negócio', () => {
    expect(choicesAnywhere(p, null, 'archimate', c).every((x) => x.layer === 'business')).toBe(true);
    expect(choicesAnywhere(p, shop, 'archimate', c)[0]).toMatchObject({ layer: 'application', place: { group: 'varejo' } });
  });
});

describe('os símbolos', () => {
  it('são distintos entre o que se oferece junto', () => {
    const lists = [choicesAnywhere(p, null, 'c4', c), choicesAt(p, shop, 'archimate', c), choicesAt(p, web, 'c4', c), ...layersOf(p).map(([l]) => choicesOf(p, l, {}))];
    for (const l of lists) { expect(l.every((x) => x.icon)).toBe(true); expect(new Set(l.map((x) => x.icon)).size).toBe(l.length); }
  });
});
