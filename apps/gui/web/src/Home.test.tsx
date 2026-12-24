import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Catalog, ElementEntry, ViewEntry } from './api';
import { Home, type HomeProps } from './Home';

const el = (id: string, type: string, layer: string, over: Partial<ElementEntry> = {}): ElementEntry => ({ id, name: id, type, layer, ...over });
const unit = (n: number, over: Partial<ElementEntry> = {}) => el(`u${n}`, 'grouping', 'other', { name: `Unidade ${n}`, ...over });
const system = (id: string, over: Partial<ElementEntry> = {}) => el(id, 'application-component', 'application', { kind: 'softwareSystem', ...over });
const saved = (title: string, spec = {}): ViewEntry => ({ key: title, title, spec, saved: true });
const suggested = (title: string, spec = {}): ViewEntry => ({ ...saved(title, spec), saved: false });
const LAND = { level: 'landscape' };
const catalogOf = (elements: ElementEntry[], views: ViewEntry[] = [], over: Partial<Catalog> = {}): Catalog => ({ id: 'b', name: 'Grupo Varejo', elements, views, ...over });

function show(catalog: Catalog, over: Partial<HomeProps> = {}) {
  const on = { onAsk: vi.fn(), onSearch: vi.fn(), onOpenView: vi.fn(), onOpenUnit: vi.fn(), onFolder: vi.fn(), onAllViews: vi.fn() };
  const r = render(<Home catalog={catalog} askEnabled={false} {...on} {...over} />);
  return { ...r, on };
}
const column = (title: string) => screen.getByRole('heading', { level: 2, name: title }).closest('section')!;
const rows = (title: string) => within(column(title)).getAllByRole('listitem').map((li) => li.textContent);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('Home: título e totais', () => {
  it('pergunta pelo nome da base e soma unidades, ofertas e sistemas', () => {
    show(catalogOf([
      unit(1), unit(2), el('p', 'product', 'business'), el('c', 'contract', 'business'), el('f', 'business-function', 'business'),
      system('s1'), system('s2'), system('s3'), el('api', 'application-component', 'application', { kind: 'container', parent: 's1' }),
    ]));
    expect(screen.getByRole('heading', { level: 1, name: 'Por onde você quer entender Grupo Varejo?' })).toBeTruthy();
    expect(screen.getByText('2 unidades, 2 ofertas e 3 sistemas')).toBeTruthy();
  });

  it('usa o singular e omite o que é zero', () => {
    const { rerender, on } = show(catalogOf([unit(1), system('s1')]));
    expect(screen.getByText('1 unidade e 1 sistema')).toBeTruthy();
    rerender(<Home catalog={catalogOf([el('p', 'product', 'business')])} askEnabled={false} {...on} />);
    expect(screen.getByText('1 oferta')).toBeTruthy();
  });

  it('sem unidade, oferta nem sistema, não há linha de totais', () => {
    const { container } = show(catalogOf([el('f', 'business-function', 'business')]));
    expect(container.querySelector('.home-totals')).toBeNull();
  });
});

describe('Home: o campo e as perguntas prontas', () => {
  it('com modelo, envia a pergunta e esvazia o campo; só espaços não envia', async () => {
    const { on } = show(catalogOf([system('s1')]), { askEnabled: true });
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Pergunte sobre a arquitetura' });
    await userEvent.type(box, '   {Enter}');
    expect(on.onAsk).not.toHaveBeenCalled();
    await userEvent.type(box, 'o que sustenta o Pix?{Enter}');
    expect(on.onAsk).toHaveBeenCalledWith('o que sustenta o Pix?');
    expect(on.onSearch).not.toHaveBeenCalled();
    expect(box.value).toBe('');
  });

  it('sem modelo, busca elemento pelo nome', async () => {
    const { on } = show(catalogOf([system('s1')]));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar elemento pelo nome' }), 'pedidos');
    await userEvent.click(button('Buscar'));
    expect(on.onSearch).toHaveBeenCalledWith('pedidos');
    expect(on.onAsk).not.toHaveBeenCalled();
  });

  it('o que já foi digitado fica quando se descobre que há modelo', async () => {
    const c = catalogOf([system('s1')]);
    const { rerender, on } = show(c);
    await userEvent.type(screen.getByRole('searchbox'), 'pix');
    rerender(<Home catalog={c} askEnabled {...on} />);
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('pix');
  });

  it('as perguntas prontas abrem a visão delas; sem nenhuma, a lista some', async () => {
    const spec = { notation: 'archimate', anchor: 'p' };
    const { on, unmount } = show(catalogOf([system('s1')], [], { starters: [{ title: 'O que sustenta Pix?', spec }] }));
    await userEvent.click(button('O que sustenta Pix?'));
    expect(on.onOpenView).toHaveBeenCalledWith(spec, 'O que sustenta Pix?');
    unmount();
    show(catalogOf([system('s1')], [], { starters: [] }));
    expect(screen.queryByRole('list', { name: 'Perguntas prontas' })).toBeNull();
  });
});

describe('Home: de cima para baixo', () => {
  it('o panorama é o que se abria antes; as unidades vêm em ordem natural', async () => {
    const { on } = show(catalogOf([unit(10), unit(2)], [saved('Outra', { level: 'context' }), saved('Mapa geral', LAND)]));
    expect(rows('De cima para baixo')).toEqual(['Panorama da empresa', 'Unidade 2', 'Unidade 10']);
    await userEvent.click(button('Panorama da empresa'));
    expect(on.onOpenView).toHaveBeenCalledWith(LAND, 'Mapa geral');
    await userEvent.click(button('Unidade 2'));
    expect(on.onOpenUnit).toHaveBeenCalledWith('u2');
  });

  it('sem landscape não há panorama, e sem unidades a coluna some', () => {
    show(catalogOf([system('s1')], [saved('Contexto', { level: 'context' })]));
    expect(screen.queryByRole('button', { name: 'Panorama da empresa' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'De cima para baixo' })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Pelos nós', 'Visões prontas']);
  });

  it('oito unidades cabem; com nove, mostra oito e o caminho para a árvore', async () => {
    const units = Array.from({ length: 9 }, (_, i) => unit(i + 1));
    const { unmount } = show(catalogOf(units.slice(0, 8)));
    expect(rows('De cima para baixo')).toHaveLength(8);
    expect(screen.queryByRole('button', { name: 'Ver todas na árvore' })).toBeNull();
    unmount();
    const { on } = show(catalogOf(units));
    expect(rows('De cima para baixo')).toHaveLength(8);
    expect(screen.queryByRole('button', { name: 'Unidade 9' })).toBeNull();
    await userEvent.click(button('Ver todas na árvore'));
    expect(on.onFolder).toHaveBeenCalledWith('units');
  });

  it('uma unidade aposentada fica fora: não há visão dela para abrir', () => {
    show(catalogOf([unit(1), unit(2, { status: 'retired' })]));
    expect(rows('De cima para baixo')).toEqual(['Unidade 1']);
  });
});

describe('Home: unidades sem nada para abrir', () => {
  it('uma unidade vazia fica fora da lista, mas conta no total e em "Pelos nós"', () => {
    show(catalogOf([unit(1), unit(2, { empty: true }), unit(3, { status: 'retired' })]));
    expect(rows('De cima para baixo')).toEqual(['Unidade 1']);
    expect(screen.getByText('3 unidades')).toBeTruthy();
    expect(rows('Pelos nós')).toEqual(['Unidades de negócio 3']);
  });

  it('só com unidades vazias, a coluna some', () => {
    show(catalogOf([unit(1, { empty: true })]));
    expect(screen.queryByRole('heading', { name: 'De cima para baixo' })).toBeNull();
  });
});

describe('Home: pelos nós e visões prontas', () => {
  it('lista as pastas da árvore com a contagem e abre a escolhida', async () => {
    const { on } = show(catalogOf([unit(1), system('s1'), system('s2'), el('p', 'product', 'business')]));
    expect(rows('Pelos nós')).toEqual(['Unidades de negócio 1', 'Ofertas 1', 'Sistemas 2']);
    await userEvent.click(button('Sistemas 2'));
    expect(on.onFolder).toHaveBeenCalledWith('layer/application/systems');
  });

  it('até seis visões, as salvas primeiro, e "Ver todas" abre a aba', async () => {
    const views = [suggested('S1'), suggested('S2'), suggested('S3'), suggested('S4'), suggested('S5'), saved('A', { k: 1 }), saved('B')];
    const { on } = show(catalogOf([system('s1')], views));
    expect(rows('Visões prontas')).toEqual(['A salva', 'B salva', 'S1 sugerida', 'S2 sugerida', 'S3 sugerida', 'S4 sugerida']);
    await userEvent.click(button('A salva'));
    expect(on.onOpenView).toHaveBeenCalledWith({ k: 1 }, 'A');
    await userEvent.click(button('Ver todas'));
    expect(on.onAllViews).toHaveBeenCalled();
  });

  it('sem visões, a coluna some', () => {
    show(catalogOf([system('s1')]));
    expect(screen.queryByRole('heading', { name: 'Visões prontas' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ver todas' })).toBeNull();
  });
});

describe('Home: base vazia e volta', () => {
  it('sem elementos, só o título e o aviso', () => {
    show(catalogOf([], [suggested('Paisagem', LAND)]), { askEnabled: true });
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.getByText('Esta base ainda não tem elementos.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('com passos no histórico, oferece voltar ao último', async () => {
    const onBack = vi.fn();
    show(catalogOf([system('s1')]), { back: { title: 'Mapa geral', onBack } });
    await userEvent.click(button('Voltar para Mapa geral'));
    expect(onBack).toHaveBeenCalled();
  });

  it('sem passos, não há volta', () => {
    show(catalogOf([system('s1')]));
    expect(screen.queryByRole('button', { name: /^Voltar/ })).toBeNull();
  });
});
