import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Catalog, ElementEntry, Held, Palette } from '../api';
import served from './palette.fixture.json';
import { NewCard, type NewCardProps } from './NewCard';

const p = served as Palette;
const e = (id: string, name: string, over: Partial<ElementEntry> = {}): ElementEntry => ({ id, name, type: 'application-component', layer: 'application', ...over });
const c: Catalog = { id: 'b', name: 'B', views: [], elements: [
  e('loja', 'Loja', { kind: 'softwareSystem', unit: 'varejo' }), e('pedir', 'Pedir', { type: 'business-process', layer: 'business', unit: 'varejo' }),
  e('varejo', 'Varejo', { type: 'grouping', layer: 'other' }), e('atacado', 'Atacado', { type: 'grouping', layer: 'other' }), e('saindo', 'Saindo', { type: 'grouping', layer: 'other', change: '−' }),
] };
const card = (from: string | null, notation: 'c4' | 'archimate', over: Partial<NewCardProps> = {}) => {
  const f = { onCreate: vi.fn<NewCardProps['onCreate']>(async () => ['novo']), onDone: vi.fn(), onCancel: vi.fn(), onDirty: vi.fn(), onOpen: vi.fn(), onForget: vi.fn() };
  const props = { palette: p, from: c.elements.find((x) => x.id === from) ?? null, notation, catalog: c, busy: false, error: null, held: [], also: [], ...f, ...over };
  return { ...f, ...render(<NewCard {...props} />), props };
};
const name = () => screen.getByLabelText<HTMLInputElement>('Nome');
const types = () => screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent);
const chosen = () => screen.getAllByRole<HTMLInputElement>('radio').find((r) => r.checked)!.closest('label')!.textContent;
const press = (n: string) => userEvent.click(screen.getByRole('button', { name: n }));

describe('Novo em C4', () => {
  it('oferece o que cabe no sistema; Enter cria e fecha', async () => {
    const f = card('loja', 'c4');
    expect(types()).toEqual(['Contêiner', 'Banco de dados']);
    expect(chosen()).toBe('Contêiner');
    expect(screen.getByText('Dentro de Loja, na unidade Varejo. Em ArchiMate, aparece como componente de aplicação.')).toBeTruthy();
    expect(screen.queryByLabelText('Unidade')).toBeNull();
    await userEvent.type(name(), 'Busca{Enter}');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Busca'], type: 'application-component', parent: 'loja' });
    await waitFor(() => expect(f.onDone).toHaveBeenCalledWith('novo', 'Busca'));
  });

  it('o banco vai com a etiqueta e a descrição', async () => {
    const f = card('loja', 'c4');
    await userEvent.click(screen.getByLabelText('Banco de dados'));
    await userEvent.type(name(), 'Pedidos');
    await userEvent.type(screen.getByLabelText('Descrição (opcional)'), 'Guarda');
    await press('Criar');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Pedidos'], type: 'application-component', tags: ['database'], parent: 'loja', description: 'Guarda' });
  });

  it('"Mais tipos" mostra as camadas, começando pela do nó, e mantém o nome', async () => {
    const f = card('loja', 'c4');
    await userEvent.type(name(), 'Checkout');
    await press('Mais tipos');
    expect(name().value).toBe('Checkout');
    expect(screen.getByLabelText<HTMLSelectElement>('Camada').value).toBe('application');
    await userEvent.selectOptions(screen.getByLabelText('Camada'), 'business');
    await userEvent.click(screen.getByLabelText('Processo de negócio'));
    await press('Criar');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Checkout'], type: 'business-process', group: 'varejo' });
  });
});

describe('Novo em ArchiMate', () => {
  it('trocar de camada mantém nome e unidade escolhida', async () => {
    const f = card('pedir', 'archimate');
    expect(chosen()).toBe('Processo de negócio');
    expect(screen.getByLabelText<HTMLSelectElement>('Unidade').value).toBe('varejo');
    await userEvent.type(name(), 'Entregar');
    await userEvent.selectOptions(screen.getByLabelText('Unidade'), 'atacado');
    await userEvent.selectOptions(screen.getByLabelText('Camada'), 'technology');
    expect(chosen()).toBe('Nó');
    expect(screen.getByLabelText<HTMLSelectElement>('Unidade').value).toBe('atacado');
    await press('Criar');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Entregar'], type: 'node', group: 'atacado' });
  });
  it('a unidade pode ser tirada; a que o rascunho exclui não é oferecida', async () => {
    const f = card('pedir', 'archimate');
    expect([...screen.getByLabelText<HTMLSelectElement>('Unidade').options].map((o) => o.text)).toEqual(['Nenhuma', 'Atacado', 'Varejo']);
    await userEvent.selectOptions(screen.getByLabelText('Unidade'), 'Nenhuma');
    await userEvent.type(name(), 'X{Enter}');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['X'], type: 'business-process' });
  });
});

it('"Criar e adicionar outro" mantém tipo e lugar, limpa os textos e conta o que já criou', async () => {
  const f = card('loja', 'c4');
  await userEvent.click(screen.getByLabelText('Banco de dados'));
  await userEvent.type(name(), 'A');
  await userEvent.type(screen.getByLabelText('Descrição (opcional)'), 'd');
  await press('Criar e adicionar outro');
  await waitFor(() => expect(name().value).toBe(''));
  expect(document.activeElement).toBe(name());
  expect(chosen()).toBe('Banco de dados');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Descrição (opcional)').value).toBe('');
  expect(screen.getByRole('status').textContent).toBe('Criados agora: A');
  expect(f.onDone).not.toHaveBeenCalled();
  expect(f.onDirty).toHaveBeenLastCalledWith(false);
  await userEvent.type(name(), 'B');
  await press('Criar e adicionar outro');
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Criados agora: A, B'));
});

it('nada criado: o texto fica; sem nome, nem pede', async () => {
  const f = card('loja', 'c4', { onCreate: vi.fn(async () => []) });
  await press('Criar');
  expect(screen.getByRole('alert').textContent).toBe('Dê um nome ao elemento.');
  await userEvent.type(name(), 'A{Enter}');
  expect(name().value).toBe('A');
  expect(f.onDone).not.toHaveBeenCalled();
});

it('nome parecido: "É outro, criar" manda distinct, para o mesmo botão que foi usado', async () => {
  const held: Held[] = [{ name: 'Busca', why: 'alike', same: true, of: { id: 'x', name: 'Busca', type: 't' } }];
  const f = card('loja', 'c4', { onCreate: vi.fn<NewCardProps['onCreate']>().mockResolvedValueOnce([]).mockResolvedValue(['n']) });
  await userEvent.type(name(), 'Busca');
  await press('Criar e adicionar outro');
  f.rerender(<NewCard {...f.props} held={held} />);
  await press('É outro, criar');
  expect(f.props.onCreate).toHaveBeenLastCalledWith({ op: 'create', names: ['Busca'], type: 'application-component', parent: 'loja', distinct: true });
  await waitFor(() => expect(screen.getByText('Criados agora: Busca')).toBeTruthy());
  expect(f.onDone).not.toHaveBeenCalled();
});

it('o mesmo nome em outro tipo é só informação', () => {
  card('loja', 'c4', { also: [{ id: 's', name: 'Checkout', type: 'application-service' }] });
  expect(screen.getByText('Também existe Checkout (serviço de aplicação).')).toBeTruthy();
});

describe('Novo sem partir de um nó', () => {
  const where = () => screen.getByLabelText<HTMLSelectElement>('Dentro de');
  it('pessoa e sistema vão para a unidade que se escolhe', async () => {
    const f = card(null, 'c4');
    expect(types()).toEqual(['Pessoa', 'Sistema', 'Contêiner', 'Banco de dados']);
    expect(screen.getByLabelText<HTMLSelectElement>('Unidade').value).toBe('');
    await userEvent.click(screen.getByLabelText('Sistema'));
    await userEvent.selectOptions(screen.getByLabelText('Unidade'), 'atacado');
    await userEvent.type(name(), 'Frete{Enter}');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Frete'], type: 'application-component', group: 'atacado' });
  });
  it('o contêiner pede o sistema: sem ele, diz o que falta e não cria', async () => {
    const f = card(null, 'c4');
    await userEvent.click(screen.getByLabelText('Contêiner'));
    expect(screen.queryByLabelText('Unidade')).toBeNull();
    expect([...where().options].map((o) => o.text)).toEqual(['Escolha o sistema', 'Loja']);
    await userEvent.type(name(), 'Busca{Enter}');
    expect(f.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Escolha o sistema em que ele fica.');
    expect(document.activeElement).toBe(where());
    await userEvent.selectOptions(where(), 'loja');
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Criar');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Busca'], type: 'application-component', parent: 'loja' });
  });
  it('na visão de um sistema, já vem dentro dele', async () => {
    const f = card(null, 'c4', { about: c.elements[0] });
    expect(chosen()).toBe('Contêiner');
    expect(where().value).toBe('loja');
    await userEvent.type(name(), 'Busca{Enter}');
    expect(f.onCreate).toHaveBeenCalledWith({ op: 'create', names: ['Busca'], type: 'application-component', parent: 'loja' });
  });
});
