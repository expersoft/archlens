import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArchTree, type ArchTreeProps } from './ArchTree';
import type { Catalog, ElementEntry } from './api';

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
const items = () => screen.getAllByRole('treeitem');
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
