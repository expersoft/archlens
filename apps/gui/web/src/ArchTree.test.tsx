import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArchTree, type ArchTreeProps } from './ArchTree';
import served from './edit/palette.fixture.json';
import type { CreateQueue, QueueState } from './edit/queue';
import type { TreeEdit } from './edit/useRowCreate';
import type { Catalog, ElementEntry, Palette } from './api';

const el = (id: string, type: string, name: string, extra: Partial<ElementEntry> = {}): ElementEntry =>
  ({ id, name, type, layer: type === 'grouping' ? 'other' : type.startsWith('business') || type === 'product' ? 'business' : 'application', ...extra });

const elements = [
  el('u-var', 'grouping', 'Varejo'),
  el('u-ata', 'grouping', 'Atacado'),
  el('u-vel', 'grouping', 'Velha', { status: 'retired' }),
  el('p', 'product', 'Conta digital', { unit: 'u-var' }),
  el('app', 'application-component', 'Loja', { unit: 'u-var' }),
  el('app.api', 'application-component', 'API', { unit: 'u-var', parent: 'app' }),
  el('erp', 'application-component', 'ERP', { unit: 'u-ata' }),
  el('leg', 'application-component', 'Legado', { status: 'retired' }),
];
const catalog: Catalog = { id: 'b', name: 'B', views: [], elements };

function setup(props: Partial<ArchTreeProps> = {}) {
  const all: ArchTreeProps = { catalog, selected: null, onSelect: vi.fn(), onOpen: vi.fn(), onOpenFolder: vi.fn(), onCross: vi.fn(), ...props };
  const r = render(<ArchTree {...all} />);
  return { ...r, props: all, user: userEvent.setup(), again: (next: Partial<ArchTreeProps>) => r.rerender(<ArchTree {...all} {...next} />) };
}
const tree = () => screen.getByRole('tree', { name: 'Árvore da arquitetura' });
const items = () => screen.getAllByRole('treeitem').filter((r) => r.classList.contains('at-row'));
const labelOf = (row: Element) => row.querySelector('.at-label')!.textContent;
const labels = () => items().map(labelOf);
const item = (label: string) => items().find((r) => labelOf(r) === label)!;
const active = () => document.getElementById(tree().getAttribute('aria-activedescendant') ?? '');
const arrow = (label: string) => item(label).querySelector('.at-tg')!;
const box = (label: string) => item(label).querySelector('input[type="checkbox"]') as HTMLInputElement;
const filterBox = () => screen.getByRole('searchbox', { name: 'Filtrar a árvore' });
const unitSelect = () => screen.getByRole('combobox', { name: 'Unidade' });

const START = ['Unidades de negócio', 'Atacado', 'Varejo', 'Velha', 'Negócio', 'Ofertas', 'Aplicação', 'Sistemas'];

describe('ArchTree: linhas', () => {
  it('é uma árvore com o que a ARIA pede em cada linha', () => {
    setup({ selected: 'u-var' });
    expect(labels()).toEqual(START);
    const attrs = (l: string) => ['aria-level', 'aria-setsize', 'aria-posinset', 'aria-expanded', 'aria-selected'].map((a) => item(l).getAttribute(a));
    expect(attrs('Unidades de negócio')).toEqual(['1', '3', '1', 'true', 'false']);
    expect(attrs('Varejo')).toEqual(['2', '3', '2', 'false', 'true']);
    expect(attrs('Velha')).toEqual(['2', '3', '3', null, 'false']);
    expect(tree().getAttribute('tabindex')).toBe('0');
    expect(active()).toBe(item('Unidades de negócio'));
  });

  it('marca como selecionadas todas as linhas do elemento, com uma só ativa', async () => {
    const { user } = setup({ selected: 'p' });
    await user.click(item('Varejo').querySelector('.at-tg')!);
    await user.click(item('Ofertas')); // unidade
    await user.click(items().filter((r) => labelOf(r) === 'Ofertas')[1]); // camada
    expect(items().filter((r) => r.getAttribute('aria-selected') === 'true').map(labelOf)).toEqual(['Conta digital', 'Conta digital']);
  });

  it('aposentados levam a etiqueta', async () => {
    const { user } = setup();
    expect(within(item('Velha')).getByText('aposentada')).toBeTruthy();
    await user.click(item('Sistemas'));
    expect(within(item('Legado')).getByText('aposentado')).toBeTruthy();
  });
});

describe('ArchTree: etiqueta e contagem', () => {
  const one = (extra: Partial<ElementEntry>) => ({ ...catalog, elements: [el('u', 'grouping', 'Varejo'), el('s', 'application-component', 'Um sistema de nome comprido', extra)] });

  it('a dica do nome traz também a etiqueta, que pode não caber na linha', async () => {
    const { user } = setup({ catalog: one({ unit: 'u', external: true, status: 'retired' }) });
    await user.click(item('Sistemas'));
    const row = item('Um sistema de nome comprido');
    expect([...row.querySelectorAll('.at-tag')].map((t) => t.textContent)).toEqual(['aposentado, Varejo, externo']);
    for (const c of ['.at-label', '.at-tag']) expect(row.querySelector(c)!.getAttribute('title')).toBe('Um sistema de nome comprido (aposentado, Varejo, externo)');
    expect(item('Sistemas').querySelector('.at-label')!.getAttribute('title')).toBe('Sistemas: dois cliques abrem o diagrama');
  });

  it('a contagem usa o ponto de milhar, como na página inicial', async () => {
    const many = Array.from({ length: 1234 }, (_, i) => el(`s${i}`, 'application-component', `Sistema ${i}`));
    const { user } = setup({ catalog: { ...catalog, elements: many } });
    expect(item('Sistemas').querySelector('.at-n')!.textContent).toBe('1.234');
    await user.type(filterBox(), 'sistema');
    expect(screen.getByText('Mais 1.134 elementos')).toBeTruthy();
  });
});

describe('ArchTree: clique', () => {
  it('um clique seleciona na hora; dois cliques selecionam uma vez e abrem uma vez', async () => {
    const { user, props } = setup();
    await user.click(item('Atacado'));
    expect(props.onSelect).toHaveBeenCalledWith('u-ata');
    expect(props.onOpen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tree());
    await user.dblClick(item('Varejo'));
    expect(vi.mocked(props.onSelect).mock.calls).toEqual([['u-ata'], ['u-var']]);
    expect(vi.mocked(props.onOpen).mock.calls).toEqual([['u-var']]);
  });

  it('com a seleção recusada, o duplo clique não abre', async () => {
    const { user, props } = setup({ onSelect: vi.fn(() => false) });
    await user.dblClick(item('Varejo'));
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('a seta só abre ou fecha', async () => {
    const { user, props } = setup();
    await user.click(arrow('Varejo'));
    expect(item('Varejo').getAttribute('aria-expanded')).toBe('true');
    await user.dblClick(arrow('Varejo'));
    expect(item('Varejo').getAttribute('aria-expanded')).toBe('true');
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('pasta abre ou fecha com um clique, sem selecionar nada', async () => {
    const { user, props } = setup();
    await user.click(item('Sistemas'));
    expect(labels()).toContain('ERP');
    await user.click(item('Sistemas'));
    expect(labels()).not.toContain('ERP');
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('dois cliques só abrem o gráfico se os dois caíram na mesma linha', () => {
    const { props } = setup();
    // a pasta fecha, a lista encolhe e outra linha vai parar sob o ponteiro
    fireEvent.click(item('Sistemas'), { detail: 1 });
    fireEvent.click(item('Varejo'), { detail: 2 });
    fireEvent.dblClick(item('Varejo'));
    expect(props.onOpen).not.toHaveBeenCalled();
    // o primeiro clique na seta ou na caixa também não conta
    for (const start of [() => arrow('Varejo'), () => box('Varejo')]) {
      fireEvent.click(item('Atacado'), { detail: 1 });
      fireEvent.click(start(), { detail: 1 });
      fireEvent.dblClick(item('Atacado'));
    }
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('fechar a pasta que contém a linha ativa passa a ativa para ela', async () => {
    const { user } = setup();
    await user.click(item('Sistemas'));
    await user.click(item('ERP'));
    await user.click(arrow('Aplicação'));
    expect(active()).toBe(item('Aplicação'));
  });
});

describe('ArchTree: teclado', () => {
  it('↑ ↓ Home End andam; ← e → abrem, fecham e vão ao pai e ao filho', async () => {
    const { user } = setup();
    tree().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toBe(item('Varejo'));
    await user.keyboard('{ArrowUp}');
    expect(active()).toBe(item('Atacado'));
    await user.keyboard('{End}');
    expect(active()).toBe(item('Sistemas'));
    await user.keyboard('{ArrowRight}');
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('true');
    expect(active()).toBe(item('Sistemas'));
    await user.keyboard('{ArrowRight}');
    expect(active()).toBe(item('ERP'));
    await user.keyboard('{ArrowRight}'); // folha: nada
    expect(active()).toBe(item('ERP'));
    await user.keyboard('{ArrowLeft}'); // linha que não abre: vai ao pai
    expect(active()).toBe(item('Sistemas'));
    await user.keyboard('{ArrowLeft}');
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{ArrowLeft}'); // linha fechada: vai ao pai
    expect(active()).toBe(item('Aplicação'));
    await user.keyboard('{Home}');
    expect(active()).toBe(item('Unidades de negócio'));
  });

  it('Enter abre o gráfico; Espaço seleciona e, na unidade, marca; na pasta abre ou fecha', async () => {
    const { user, props } = setup();
    tree().focus();
    await user.keyboard('{Enter}');
    expect(props.onOpenFolder).toHaveBeenCalledWith('units', null);
    expect(item('Unidades de negócio').getAttribute('aria-expanded')).toBe('true');
    await user.keyboard(' ');
    expect(item('Unidades de negócio').getAttribute('aria-expanded')).toBe('false');
    await user.keyboard(' ');
    expect(item('Unidades de negócio').getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(props.onOpen).toHaveBeenCalledWith('u-ata');
    expect(props.onSelect).not.toHaveBeenCalled();
    await user.keyboard(' ');
    expect(props.onSelect).toHaveBeenCalledWith('u-ata');
    expect(box('Atacado').checked).toBe(true);
    expect(item('Atacado').getAttribute('aria-checked')).toBe('true');
    await user.keyboard(' ');
    expect(box('Atacado').checked).toBe(false);
  });

  it('dois cliques na pasta abrem o diagrama dela e a deixam aberta; um clique, ou a seta, só abre ou fecha', async () => {
    const { user, props } = setup();
    await user.click(item('Aplicação'));
    await user.dblClick(arrow('Negócio'));
    expect(props.onOpenFolder).not.toHaveBeenCalled();
    await user.dblClick(item('Aplicação')); // fechada
    expect(props.onOpenFolder).toHaveBeenLastCalledWith('layer/application', null);
    expect(item('Aplicação').getAttribute('aria-expanded')).toBe('true');
    await user.dblClick(item('Aplicação')); // já aberta
    expect(props.onOpenFolder).toHaveBeenCalledTimes(2);
    expect(item('Aplicação').getAttribute('aria-expanded')).toBe('true');
    await user.selectOptions(unitSelect(), 'u-ata');
    await user.dblClick(item('Sistemas'));
    expect(props.onOpenFolder).toHaveBeenLastCalledWith('layer/application/systems', 'u-ata');
  });

  it('as teclas que não trocam a linha ativa também rolam até ela', () => {
    const many = Array.from({ length: 300 }, (_, i) => el(`p${i}`, 'product', `Oferta ${i}`));
    setup({ catalog: { ...catalog, elements: [...many, ...elements.filter((e) => e.type === 'application-component')] }, reveal: { key: 'layer/business/offers', n: 1 } });
    fireEvent.keyDown(tree(), { key: 'End' }); // a pasta Sistemas, fechada
    expect(active()).toBe(item('Sistemas'));
    const at = tree().scrollTop;
    expect(at).toBeGreaterThan(5000);
    for (const key of ['ArrowRight', 'ArrowLeft', 'Enter', ' ']) {
      fireEvent.scroll(tree(), { target: { scrollTop: 0 } }); // a pessoa rolou pela mão
      expect(labels()).not.toContain('Oferta 299');
      fireEvent.keyDown(tree(), { key });
      expect(tree().scrollTop, key).toBeGreaterThanOrEqual(at);
      expect(labels(), key).toContain('Oferta 299');
    }
  });

  it('não toma as teclas com Ctrl', async () => {
    const { user } = setup();
    tree().focus();
    await user.keyboard('{Control>}{End}{/Control}');
    expect(active()).toBe(item('Unidades de negócio'));
  });
});

describe('ArchTree: filtro e unidade', () => {
  it('troca pela lista, abre e seleciona pelo id, e ao limpar a árvore volta como estava', async () => {
    const { user, props } = setup();
    await user.click(item('Sistemas'));
    await user.click(item('ERP'));
    const before = labels();
    await user.type(filterBox(), 'vare');
    expect(labels()).toEqual(['Varejo']);
    await user.dblClick(item('Varejo'));
    expect(props.onOpen).toHaveBeenCalledWith('u-var');
    await user.clear(filterBox());
    expect(labels()).toEqual(before);
    expect(active()).toBe(item('ERP'));
  });

  it('na lista filtrada a unidade também tem a caixa', async () => {
    const { user } = setup();
    await user.type(filterBox(), 've'); // Velha
    expect(box('Velha').disabled).toBe(true);
    await user.clear(filterBox());
    await user.type(filterBox(), 'vare');
    tree().focus();
    await user.keyboard(' ');
    expect(box('Varejo').checked).toBe(true);
    await user.click(box('Varejo'));
    expect(box('Varejo').checked).toBe(false);
    await user.click(box('Varejo'));
    await user.clear(filterBox());
    expect(box('Varejo').checked).toBe(true);
  });

  it('diz quantos ficaram de fora', async () => {
    const many = Array.from({ length: 103 }, (_, i) => el(`s${i}`, 'application-component', `Sistema ${i}`));
    const { user } = setup({ catalog: { ...catalog, elements: many } });
    await user.type(filterBox(), 'sistema');
    expect(screen.getByText('Mais 3 elementos')).toBeTruthy();
  });

  it('avisa quando não acha', async () => {
    const { user } = setup();
    await user.type(filterBox(), 'zzz');
    expect(screen.getByText('Nenhum elemento com esse nome.')).toBeTruthy();
    expect(screen.queryAllByRole('treeitem')).toHaveLength(0);
  });

  it('a árvore vazia diz por quê, na unidade e na base', async () => {
    const { user, again } = setup();
    expect(screen.getByRole('status').textContent).toBe('');
    await user.selectOptions(unitSelect(), 'u-vel');
    expect(screen.getByRole('status').textContent).toBe('Nenhum elemento nesta unidade.');
    again({ catalog: { ...catalog, id: 'nova', elements: [] } });
    expect(screen.getByRole('status').textContent).toBe('Esta base ainda não tem elementos.');
  });

  it('a região dos avisos é sempre a mesma: só o texto dela muda', async () => {
    const { user, again } = setup();
    const region = screen.getByRole('status');
    await user.type(filterBox(), 'zzz');
    expect(region.textContent).toBe('Nenhum elemento com esse nome.');
    await user.clear(filterBox());
    again({ crossNote: 'Nada cruza entre Atacado e Varejo' });
    expect(region.textContent).toBe('Nada cruza entre Atacado e Varejo');
    again({ crossNote: null });
    expect(region.textContent).toBe('');
    expect(screen.getByRole('status')).toBe(region);
  });

  it('o seletor começa em "Todas as unidades" e recorta a árvore', async () => {
    const { user } = setup();
    expect(within(unitSelect()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Todas as unidades', 'Atacado', 'Varejo', 'Velha']);
    await user.selectOptions(unitSelect(), 'u-ata');
    expect(labels()).toEqual(['Aplicação', 'Sistemas']);
  });

  it('sem unidades não há seletor', () => {
    setup({ catalog: { ...catalog, elements: elements.filter((e) => e.type !== 'grouping') } });
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('ArchTree: o que cruza', () => {
  const button = () => screen.queryByRole('button', { name: /Ver o que cruza/ });

  it('o botão aparece com duas marcadas e manda os ids na ordem da árvore', async () => {
    const { user, props } = setup();
    await user.click(box('Varejo'));
    expect(button()).toBeNull();
    await user.click(box('Atacado'));
    expect(button()!.textContent).toBe('Ver o que cruza (2 unidades)');
    await user.click(button()!);
    expect(props.onCross).toHaveBeenCalledWith(['u-ata', 'u-var']);
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(box('Velha').disabled).toBe(true);
  });

  it('avisa quando as marcas mudam, pela caixa e pelo teclado', async () => {
    const onMarks = vi.fn();
    const { user } = setup({ onMarks });
    await user.click(box('Varejo'));
    expect(onMarks).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(tree(), { key: ' ' });
    expect(onMarks).toHaveBeenCalledTimes(2);
    await user.click(item('Varejo')); // selecionar não marca
    expect(onMarks).toHaveBeenCalledTimes(2);
  });

  it('mostra a resposta do cruzamento sem resultado', () => {
    setup({ crossNote: 'Nada cruza entre Atacado e Varejo' });
    expect(screen.getByRole('status').textContent).toBe('Nada cruza entre Atacado e Varejo');
  });
});

describe('ArchTree: reveal e troca de base', () => {
  it('reveal abre até a pasta, ativa, e tira o filtro e o seletor', async () => {
    const { user, again } = setup();
    await user.selectOptions(unitSelect(), 'u-var');
    await user.type(filterBox(), 'loja');
    again({ reveal: { key: 'layer/application/systems', n: 1 } });
    expect((filterBox() as HTMLInputElement).value).toBe('');
    expect((unitSelect() as HTMLSelectElement).value).toBe('');
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('true');
    expect(active()).toBe(item('Sistemas'));
    // o mesmo n não reabre; um n novo, sim
    await user.click(item('Sistemas'));
    again({ reveal: { key: 'layer/application/systems', n: 1 } });
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('false');
    again({ reveal: { key: 'layer/application/systems', n: 2 } });
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('true');
  });

  it('reveal rola até a pasta', () => {
    const many = Array.from({ length: 100 }, (_, i) => el(`p${i}`, 'product', `Oferta ${i}`));
    const { again } = setup({ catalog: { ...catalog, elements: [...many, ...elements.filter((e) => e.type !== 'grouping')] }, reveal: { key: 'layer/business/offers', n: 1 } });
    expect(active()).toBe(item('Ofertas'));
    again({ reveal: { key: 'layer/application/systems', n: 2 } });
    expect(active()).toBe(item('Sistemas'));
    // a janela foi junto: as linhas do começo saíram do DOM e as vizinhas da pasta estão nele
    expect(labels()).not.toContain('Negócio');
    expect(labels()).toContain('ERP');
  });

  it('um reveal já atendido não volta a valer na base nova; o da montagem vale, também no StrictMode', () => {
    const reveal = { key: 'layer/application/systems', n: 1 };
    const props = { catalog, selected: null, onSelect: vi.fn(), onOpen: vi.fn(), onOpenFolder: vi.fn(), onCross: vi.fn() };
    const ui = (extra: Partial<ArchTreeProps>) => <StrictMode><ArchTree {...props} {...extra} /></StrictMode>;
    const r = render(ui({ reveal }));
    expect(active()).toBe(item('Sistemas'));
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('true');
    r.rerender(ui({ reveal, catalog: { ...catalog, id: 'outra' } }));
    expect(labels()).toEqual(START);
    expect(active()).toBe(item('Unidades de negócio'));
    r.rerender(ui({ reveal: { ...reveal, n: 2 }, catalog: { ...catalog, id: 'outra' } }));
    expect(item('Sistemas').getAttribute('aria-expanded')).toBe('true');
  });

  it('mesma base mantém o estado; outra base zera tudo', async () => {
    const { user, again } = setup();
    await user.click(item('Sistemas'));
    await user.click(box('Varejo'));
    await user.click(box('Atacado'));
    again({ catalog: { ...catalog, elements: [...elements] } });
    expect(labels()).toContain('ERP');
    expect(box('Varejo').checked).toBe(true);
    await user.type(filterBox(), 'erp');
    again({ catalog: { ...catalog, id: 'outra' } });
    expect((filterBox() as HTMLInputElement).value).toBe('');
    expect(labels()).toEqual(START);
    expect(box('Varejo').checked).toBe(false);
  });
});

describe('ArchTree: base grande', () => {
  it('só põe no DOM as linhas à vista e a ativa', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => el(`s${i}`, 'application-component', `Sistema ${i}`));
    const { user } = setup({ catalog: { ...catalog, elements: many } });
    await user.click(item('Sistemas'));
    expect(items().length).toBeLessThan(100);
    expect(active()).toBe(item('Sistemas'));
    await user.keyboard('{End}');
    expect(items().length).toBeLessThan(100);
    expect(labelOf(active()!)).toBe('Sistema 999');
    expect(labels()).toContain('Sistema 998');
    // rolagem pela mão: a ativa continua no DOM, mesmo fora da janela
    fireEvent.scroll(tree(), { target: { scrollTop: 0 } });
    expect(labels()).toContain('Sistema 0');
    expect(items().length).toBeLessThan(100);
    expect(labelOf(active()!)).toBe('Sistema 999');
  });
});

describe('ArchTree: o que o rascunho muda', () => {
  const change = (id: string, sign: ElementEntry['change']) => elements.map((e) => (e.id === id ? { ...e, change: sign } : e));
  const draft = (...els: ElementEntry[]): Catalog => ({ ...catalog, elements: els });
  const marks = (name: string) => items().filter((r) => labelOf(r) === name).map((r) => [r.getAttribute('data-change'), r.getAttribute('aria-label')]);

  it('elemento marcado aparece com a marca nos dois lugares', async () => {
    const { user } = setup({ catalog: draft(...change('p', '~'), el('novo', 'product', 'Seguro', { unit: 'u-var', change: '+' })) });
    await user.click(arrow('Varejo'));
    for (const r of items().filter((x) => labelOf(x) === 'Ofertas')) await user.click(r);
    expect(marks('Seguro')).toEqual([['add', 'Seguro, adicionado'], ['add', 'Seguro, adicionado, Varejo']]);
    expect(marks('Conta digital').map(([c]) => c)).toEqual(['mod', 'mod']);
    expect(item('Seguro').querySelector('.at-mark')!.textContent).toBe('+');
    expect(marks('Ofertas')).toEqual([[null, null], [null, null]]);
  });

  it('removido fica riscado e continua selecionável; no filtro também', async () => {
    const { user, props } = setup({ catalog: draft(...change('erp', '−')) });
    await user.type(filterBox(), 'erp');
    expect(marks('ERP')).toEqual([['del', 'ERP, removido, Application-component, Atacado']]);
    await user.click(item('ERP'));
    expect(props.onSelect).toHaveBeenCalledWith('erp');
  });

  it('trocar o catálogo pelo do rascunho mantém pastas abertas, filtro, unidade e linha ativa', async () => {
    const { user, again } = setup();
    await user.click(item('Sistemas'));
    await user.keyboard('{ArrowDown}');
    const before = labelOf(active()!);
    again({ catalog: draft(...change('erp', '~')) });
    expect(labels()).toContain('ERP');
    expect(labelOf(active()!)).toBe(before);
    await user.selectOptions(unitSelect(), 'u-ata');
    await user.type(filterBox(), 'er');
    again({});
    expect([(unitSelect() as HTMLSelectElement).value, (filterBox() as HTMLInputElement).value]).toEqual(['u-ata', 'er']);
    again({ catalog: draft(...elements.filter((e) => e.id !== 'u-ata')) }); // the unit is gone: all of them again
    expect((unitSelect() as HTMLSelectElement).value).toBe('');
  });

  it('os achados da busca aparecem no alto, com a marca; o × os fecha', async () => {
    const onHit = vi.fn(), onClearHits = vi.fn();
    const hits = [{ id: 'novo', name: 'Seguro', type: 'product', score: 1, change: '+' as const }, { id: 'p', name: 'Conta digital', type: 'product', score: 1 }];
    const { user, again } = setup({ hits, onHit, onClearHits });
    const list = screen.getByRole('list', { name: 'Resultados da busca' });
    expect(within(list).getByRole('button', { name: /^Seguro, adicionado/ }).getAttribute('data-change')).toBe('add');
    await user.click(within(list).getByRole('button', { name: /^Conta digital/ }));
    expect(onHit).toHaveBeenCalledWith('p');
    await user.click(screen.getByRole('button', { name: 'Fechar os resultados da busca' }));
    expect(onClearHits).toHaveBeenCalledTimes(1);
    again({ hits: [] });
    expect(screen.queryByRole('list', { name: 'Resultados da busca' })).toBeNull();
  });
});

describe('ArchTree: criar e editar', () => {
  const p = served as Palette;
  /** A queue whose answers the test gives. */
  function fakeQueue() {
    let state: QueueState = { waiting: [], held: [], also: [], error: null, created: [] };
    const heard = new Set<() => void>();
    const set = (s: Partial<QueueState>) => act(() => { state = { ...state, ...s }; for (const fn of heard) fn(); });
    const queue = {
      get: () => state, subscribe: (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; },
      add: vi.fn<CreateQueue['add']>((names, offer, type) => { set({ waiting: [...state.waiting, { names, offer, type }] }); return true; }),
      insist: vi.fn(), retry: vi.fn(), dismiss: vi.fn(), close: vi.fn(), settle: vi.fn((ids: string[]) => set({ created: state.created.filter((x) => !ids.includes(x.id)) })),
    } satisfies CreateQueue;
    return { queue, set };
  }
  const run = vi.fn();
  const edits = (over: Partial<TreeEdit> = {}) => {
    const f = fakeQueue();
    const edit: TreeEdit = { palette: p, queue: f.queue, waiting: false, onBegin: vi.fn(), onMade: vi.fn(), onText: vi.fn(), menu: (id) => [{ label: `Editar ${id}`, run }], ...over };
    return { ...f, edit };
  };
  const add = (where: string) => screen.getByRole('button', { name: `Novo em ${where}` });
  const field = () => screen.getByLabelText<HTMLInputElement>('Nome');
  const full = (list: ElementEntry[]) => ({ ...catalog, elements: list.map((e) => ({ ...e, kind: e.type === 'application-component' ? (e.parent ? 'container' : 'softwareSystem') : null })) });
  const setupEdit = (over: Partial<TreeEdit> = {}, props: Partial<ArchTreeProps> = {}) => { const e = edits(over); return { ...e, ...setup({ catalog: full(elements), ...props, edit: e.edit }) }; };

  it('sem edit, nenhum + nem ⋯; com ele, cada linha que cria tem o +, e cada elemento o ⋯', async () => {
    const plain = setup();
    expect(screen.queryByRole('button', { name: /^(Novo em|Mais ações)/ })).toBeNull();
    fireEvent.keyDown(tree(), { key: 'Insert' });
    expect(screen.queryByLabelText('Nome')).toBeNull();
    plain.unmount();
    setupEdit();
    expect(labels()).toEqual(START);
    expect(add('Unidades de negócio')).toBeTruthy();
    expect(add('Ofertas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mais ações de Varejo' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Novo em Velha' })).toBeNull();
  });

  it('o + abre a pasta com a linha de criação no começo e o foco no nome; Esc volta à linha', async () => {
    const { user, edit } = setupEdit();
    await user.click(add('Ofertas'));
    expect(edit.onBegin).toHaveBeenCalled();
    expect(document.activeElement).toBe(field());
    expect(item('Ofertas').getAttribute('aria-expanded')).toBe('true');
    expect(item('Conta digital').style.top).toBe(`${(6 + 3) * 28}px`);
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Nome')).toBeNull();
    expect(document.activeElement).toBe(tree());
    expect(active()).toBe(item('Ofertas'));
  });

  it('numa unidade, escolhe a pasta, com as vazias; a vazia só aparece enquanto se cria nela', async () => {
    const { user, queue } = setupEdit();
    await user.click(add('Varejo'));
    expect(screen.getAllByRole('menuitem').map((x) => x.textContent)).toContain('Redes');
    await user.click(screen.getByRole('menuitem', { name: 'Processos e funções' }));
    expect(labels().slice(2, 7)).toEqual(['Varejo', 'Ofertas', 'Processos e funções', 'Sistemas', 'Velha']);
    await user.keyboard('Troca{Enter}');
    expect(queue.add.mock.calls[0][1]).toMatchObject({ at: 'units/u-var/processes', place: { group: 'u-var' } });
    await user.keyboard('{Escape}');
    expect(labels()).toContain('Processos e funções'); // still on its way
  });

  it('o nome aparece esmaecido na hora e dá lugar à linha dele', async () => {
    const { user, set, edit, again, queue } = setupEdit();
    await user.click(add('Sistemas'));
    await user.keyboard('Frete{Enter}');
    expect(document.querySelector('.at-wait')!.textContent).toBe('Frete');
    set({ waiting: [], created: [{ id: 'frete', name: 'Frete', at: 'layer/application/systems' }] });
    expect(document.querySelector('.at-wait')!.textContent).toBe('Frete');
    again({ catalog: full([...elements, el('frete', 'application-component', 'Frete', { change: '+' })]), edit });
    expect(document.querySelector('.at-wait')).toBeNull();
    expect(item('Frete')).toBeTruthy();
    expect(queue.settle).toHaveBeenCalledWith(['frete']);
    expect(edit.onMade).toHaveBeenCalledWith('frete');
    expect(document.activeElement).toBe(field());
  });

  it('criado e logo desfeito não fica esmaecido para sempre', async () => {
    const { set, edit, again } = setupEdit();
    set({ created: [{ id: 'x', name: 'X', at: 'layer/application' }] });
    for (let i = 0; i < 3; i++) again({ catalog: full(elements), edit });
    expect(document.querySelector('.at-wait')).toBeNull();
  });

  it('num sistema, contêiner ou banco dentro dele', async () => {
    const { user, queue } = setupEdit();
    await user.click(item('Sistemas'));
    await user.click(add('ERP'));
    expect([...screen.getByLabelText<HTMLSelectElement>('Tipo').options].map((o) => o.text)).toEqual(['Contêiner', 'Banco de dados']);
    await user.keyboard('Web{Enter}');
    expect(queue.add.mock.calls[0][1].place).toEqual({ parent: 'erp' });
  });

  it('Insert e + abrem a criação, Shift+F10 o menu; as setas continuam', async () => {
    const { user } = setupEdit();
    tree().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toBe(item('Varejo'));
    fireEvent.keyDown(tree(), { key: 'F10', shiftKey: true });
    await user.click(screen.getByRole('menuitem', { name: 'Editar u-var' }));
    expect(run).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    tree().focus();
    fireEvent.keyDown(tree(), { key: '+' });
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(tree());
    await user.keyboard('{Home}');
    fireEvent.keyDown(tree(), { key: 'Insert' });
    expect(document.activeElement).toBe(field());
    await user.keyboard('a b{Home}{ArrowRight}');
    expect(field().value).toBe('a b');
    expect(active()).toBe(item('Unidades de negócio'));
  });

  it('com o filtro não há +, o ⋯ continua; ao limpar, o texto da criação ainda está lá', async () => {
    const { user } = setupEdit();
    await user.click(add('Ofertas'));
    await user.keyboard('Conta');
    await user.type(filterBox(), 'loja');
    expect(screen.queryByRole('button', { name: /^Novo em/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mais ações de Loja' })).toBeTruthy();
    await user.clear(filterBox());
    expect(field().value).toBe('Conta');
    expect(document.activeElement).toBe(filterBox());
  });

  it('o lugar some: a linha fecha e o aviso traz o que estava escrito', async () => {
    const { user, edit, again } = setupEdit();
    await user.click(item('Sistemas'));
    await user.click(add('ERP'));
    await user.keyboard('Fatura');
    again({ catalog: full(elements.filter((e) => e.id !== 'erp')), edit });
    expect(screen.queryByLabelText('Nome')).toBeNull();
    expect(screen.getByText('O lugar em que você criava não existe mais. Ficou por criar: Fatura')).toBeTruthy();
  });

  it('3.000 elementos: a linha de criação fica à vista a cada Enter, e o DOM só tem o que se vê', async () => {
    const many = Array.from({ length: 3000 }, (_, i) => el(`s${i}`, 'application-component', `Sistema ${String(i).padStart(4, '0')}`, { unit: 'u-var' }));
    const list = [el('u-var', 'grouping', 'Varejo'), ...many];
    const { user, edit, again } = setupEdit({}, { catalog: full(list) });
    await user.click(item('Varejo').querySelector('.at-tg')!);
    await user.click(items().find((r) => labelOf(r) === 'Sistemas')!); // the one of the unit
    fireEvent.keyDown(tree(), { key: 'End' });
    fireEvent.keyDown(tree(), { key: 'Insert' });
    const top = () => Number.parseInt(document.querySelector<HTMLElement>('.at-new')!.style.top, 10) - tree().scrollTop;
    for (let i = 0; i < 3; i++) {
      await user.keyboard(`Aa ${i}{Enter}`);
      list.push(el(`n${i}`, 'application-component', `Aa ${i}`, { unit: 'u-var' }));
      const before = top();
      again({ catalog: full([...list]), edit });
      expect(top()).toBe(before);
      expect(top()).toBeGreaterThanOrEqual(0);
      expect(top()).toBeLessThanOrEqual(600 - 3 * 28);
      expect(items().length).toBeLessThan(60);
    }
  });

  it('Outros lugares: só o que a árvore não tem; escolher cria ali', async () => {
    const { user, queue } = setupEdit({}, { catalog: full(elements.filter((e) => e.type !== 'grouping')) });
    await user.click(screen.getByRole('button', { name: 'Outros lugares' }));
    expect(screen.getAllByRole('menuitem').map((x) => x.textContent)).toEqual(['Unidades de negócio', 'Motivação', 'Estratégia', 'Tecnologia e física', 'Implementação']);
    await user.click(screen.getByRole('menuitem', { name: 'Estratégia' }));
    await user.click(screen.getByRole('menuitem', { name: 'Capacidade' }));
    expect(document.activeElement).toBe(field());
    expect(labels().slice(0, 3)).toEqual(['Estratégia', 'Capacidade', 'Negócio']);
    await user.keyboard('Vender{Enter}');
    expect(queue.add.mock.calls[0][2].type).toBe('capability');
  });
  it('sem nada faltando, sem o botão; e sem edit também', () => {
    const one = (type: string) => { const t = p.types.find((x) => x.type === type)!; return el(type, type, type, { layer: t.layer, typeLabel: t.label }); };
    const all = [...elements, one('goal'), one('capability'), one('node'), one('work-package')];
    const r = setupEdit({}, { catalog: full(all) });
    expect(screen.queryByRole('button', { name: 'Outros lugares' })).toBeNull();
    r.unmount();
    setup();
    expect(screen.queryByRole('button', { name: 'Outros lugares' })).toBeNull();
  });

  it('o catálogo demora: três criações antes dele continuam à vista, e a última é a escolhida', () => {
    const { set, edit, again } = setupEdit();
    const made = (...n: string[]) => n.map((x) => ({ id: x, name: x.toUpperCase(), at: 'layer/application' }));
    set({ created: made('x') });
    set({ created: made('x', 'y') });
    set({ created: made('x', 'y', 'z') });
    expect([...document.querySelectorAll('.at-wait')].map((x) => x.textContent)).toEqual(['X', 'Y', 'Z']);
    again({ catalog: full([...elements, ...['x', 'y', 'z'].map((id) => el(id, 'application-component', id.toUpperCase()))]), edit });
    expect(edit.onMade).toHaveBeenLastCalledWith('z');
  });

  it('o + de outra pasta leva o que estava escrito; o filtro não troca o tipo escolhido', async () => {
    const { user, queue, edit } = setupEdit();
    await user.click(add('Ofertas'));
    await user.keyboard('Frete');
    expect(edit.onText).toHaveBeenLastCalledWith('Frete');
    await user.click(item('Sistemas'));
    await user.click(add('ERP'));
    expect(field().value).toBe('Frete');
    await user.selectOptions(screen.getByLabelText('Tipo'), 'Banco de dados');
    await user.type(filterBox(), 'erp');
    await user.clear(filterBox());
    expect(screen.getByLabelText<HTMLSelectElement>('Tipo').selectedOptions[0].text).toBe('Banco de dados');
    await user.type(field(), '{Enter}');
    expect(queue.add.mock.calls[0][2].tags).toEqual(['database']);
    expect(edit.onText).toHaveBeenLastCalledWith('');
  });

  it('puxar: só a linha de um elemento, só com o mouse, e não pelos botões dela', () => {
    const onPull = vi.fn();
    setupEdit({ onPull });
    const press = (el: Element, pointerType = 'mouse') => fireEvent.pointerDown(el, { pointerType, isPrimary: true, button: 0 });
    fireEvent.click(item('Sistemas'));
    const row = items().find((r) => r.dataset.linkId)!;
    press(row);
    expect(onPull.mock.calls.map(([x]) => x)).toEqual([row.dataset.linkId]);
    press(row, 'touch'); press(row.querySelector('button')!); press(item('Atacado')); press(item('Sistemas'));
    expect(onPull).toHaveBeenCalledTimes(1);
    expect([item('Atacado'), item('Sistemas')].map((r) => r.dataset.linkId)).toEqual([undefined, undefined]);
    fireEvent.click(add('Ofertas'));
    press(row);
    expect(onPull).toHaveBeenCalledTimes(1); // a name is being written
  });
});
