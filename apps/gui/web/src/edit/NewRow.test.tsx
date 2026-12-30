import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Catalog, Palette } from '../api';
import { NewRow, type NewRowProps } from './NewRow';
import { NotCreated } from './NotCreated';
import served from './palette.fixture.json';
import type { Offer } from './places';
import type { CreateQueue, QueueState } from './queue';
import { RowMenu } from './RowMenu';

const p = served as Palette;
const of = (type: string) => p.types.find((t) => t.type === type)!;
const offer: Offer = { types: [of('business-process'), of('business-function')], place: { group: 'v' }, at: 'units/v/processes' };
const c: Catalog = { id: 'b', name: 'B', views: [], elements: [{ id: 'v', name: 'Varejo', type: 'grouping', layer: 'other' }] };
const fake = (over: Partial<QueueState> = {}) => {
  const state: QueueState = { waiting: [], held: [], also: [], error: null, created: [], ...over };
  return { get: () => state, subscribe: () => () => {}, add: vi.fn(() => true), insist: vi.fn(), retry: vi.fn(), dismiss: vi.fn(), settle: vi.fn(), close: vi.fn() } satisfies CreateQueue;
};
const row = (over: Partial<NewRowProps> = {}) => {
  const queue = fake(), onClose = vi.fn(), onText = vi.fn();
  render(<NewRow queue={queue} offer={offer} start="" catalog={c} palette={p} waiting={false} startType={0} onType={vi.fn()} onClose={onClose} onText={onText} {...over} />);
  return { queue, onClose, onText };
};
const name = () => screen.getByLabelText<HTMLInputElement>('Nome');

describe('linha de criação', () => {
  it('Enter cria, limpa e continua no campo', async () => {
    const f = row();
    await userEvent.type(name(), ' Troca {Enter}');
    expect(f.queue.add).toHaveBeenCalledWith(['Troca'], offer, offer.types[0]);
    expect(name().value).toBe('');
    expect(document.activeElement).toBe(name());
    await userEvent.keyboard('{Enter}');
    expect(f.queue.add).toHaveBeenCalledTimes(1);
  });
  it('o tipo escolhido fica para os próximos, e a frase diz onde', async () => {
    const f = row();
    expect(screen.getByText('Processo de negócio, na unidade Varejo')).toBeTruthy();
    await userEvent.type(name(), 'a');
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('Tipo'));
    await userEvent.selectOptions(screen.getByLabelText('Tipo'), 'Função de negócio');
    await userEvent.type(name(), '{Enter}b{Enter}');
    expect(f.queue.add.mock.calls.map((x) => (x as unknown[])[2])).toEqual([offer.types[1], offer.types[1]]);
    expect(screen.getByText('Função de negócio, na unidade Varejo')).toBeTruthy();
  });
  it('um tipo só: sem escolha', () => {
    row({ offer: { ...offer, types: [offer.types[0]] } });
    expect(screen.queryByLabelText('Tipo')).toBeNull();
  });
  it('colar uma lista cria todos e mantém o que se escrevia; colar uma linha só escreve', async () => {
    const f = row();
    await userEvent.type(name(), 'Est');
    await userEvent.paste('- Um\n- Dois\n');
    expect(f.queue.add).toHaveBeenCalledWith(['Um', 'Dois'], offer, offer.types[0]);
    expect(name().value).toBe('Est');
    await userEvent.paste('orno');
    expect(name().value).toBe('Estorno');
    expect(f.queue.add).toHaveBeenCalledTimes(1);
  });
  it('Esc encerra; o Enter do teclado de composição não cria', () => {
    const f = row();
    fireEvent.change(name(), { target: { value: 'x' } });
    fireEvent.keyDown(name(), { key: 'Enter', isComposing: true });
    expect(f.queue.add).not.toHaveBeenCalled();
    fireEvent.keyDown(name(), { key: 'Escape' });
    expect(f.onClose).toHaveBeenCalled();
  });
  it('com o chat rodando, diz quando entram; o aviso e o que existe com outro tipo também aparecem', () => {
    row({ waiting: true });
    expect(screen.getByText('Entram quando o chat terminar.')).toBeTruthy();
    row({ queue: fake({ error: { text: 'No máximo 50 por vez; há 51.', names: [] } }) });
    expect(screen.getByText('No máximo 50 por vez; há 51.')).toBeTruthy();
    row({ queue: fake({ also: [{ id: 'x', name: 'Troca', type: 'business-service' }] }) });
    expect(screen.getByText('Também existe Troca (serviço de negócio).')).toBeTruthy();
  });
});

describe('não criados', () => {
  const ask = { names: ['a'], offer, type: offer.types[0] };
  it('cada um com o motivo e o que dá para fazer', async () => {
    const queue = fake({ held: [
      { name: 'Comprador', why: 'alias', same: false, of: { id: 'c', name: 'Cliente', type: 't' }, ask, key: 1 }, { name: 'Redis', why: 'alike', same: true, of: { id: 'r', name: 'Redis', type: 't' }, ask, key: 2 },
    ] });
    const onOpen = vi.fn();
    render(<NotCreated catalog={c} queue={queue} onOpen={onOpen} />);
    expect(screen.getByRole('status').textContent).toBe('2 não criados');
    expect(screen.getByText('Comprador é um nome antigo de Cliente. Dê outro nome.')).toBeTruthy();
    expect(screen.getByText('Já existe Redis.').parentElement!.textContent).toContain('Processo de negócio, na unidade Varejo');
    expect(screen.getAllByRole('button', { name: 'É outro, criar' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'É outro, criar' }));
    expect(queue.insist).toHaveBeenCalledWith(2);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir Cliente' }));
    expect(onOpen).toHaveBeenCalledWith('c');
    await userEvent.click(screen.getByRole('button', { name: 'Tirar Comprador da lista' }));
    expect(queue.dismiss).toHaveBeenCalledWith(1);
  });
  it('o erro traz os nomes, para tentar de novo ou desistir', async () => {
    const queue = fake({ error: { text: 'fora do ar', names: ['a', 'b'] } });
    render(<NotCreated catalog={c} queue={queue} onOpen={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toBe('2 não criados');
    expect(screen.getByText('a, b: fora do ar')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(queue.retry).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Desistir' }));
    expect(queue.dismiss).toHaveBeenCalledWith();
  });
  it('sem nada, só a região do aviso', () => {
    const { container } = render(<NotCreated catalog={c} queue={fake()} onOpen={vi.fn()} />);
    expect(container.textContent).toBe('');
  });
});

it('menu: o foco vai para o primeiro, as setas andam, Enter escolhe, Esc e um clique fora fecham', async () => {
  const run = vi.fn(), onClose = vi.fn();
  render(<RowMenu at={{ x: 1, y: 1 }} title="Criar em Varejo" items={[{ label: 'Um', run }, { label: 'Dois', off: 'espera', run }, { label: 'Três', run }]} onClose={onClose} />);
  const item = (n: string) => screen.getByRole('menuitem', { name: n });
  expect(document.activeElement).toBe(item('Um'));
  await userEvent.keyboard('{ArrowUp}');
  expect(document.activeElement).toBe(item('Três'));
  await userEvent.keyboard('{Home}{ArrowDown}{Enter}');
  expect(run).not.toHaveBeenCalled();
  await userEvent.keyboard('{End}{Enter}');
  expect(run).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  await userEvent.keyboard('{Escape}');
  await userEvent.click(document.body);
  expect(onClose).toHaveBeenCalledTimes(3);
});
