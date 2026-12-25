import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SystemList } from './SystemList';

const systems = [
  { id: 'a', name: 'Logística', links: 9, units: ['u'], spec: { scope: 'a' } },
  { id: 'b', name: 'Cobrança', links: 1, units: ['u'], spec: { scope: 'b' } },
  { id: 'c', name: 'Portal', links: 0, units: ['u'], spec: { scope: 'c' } },
];
const names = () => screen.queryAllByRole('listitem').map((li) => li.textContent);

describe('SystemList', () => {
  it('mostra os sistemas na ordem recebida, com o número de ligações, e o clique abre o contexto', async () => {
    const onOpen = vi.fn();
    render(<SystemList systems={systems} onOpen={onOpen} />);
    expect(names()).toEqual(['Logística9 ligações', 'Cobrança1 ligação', 'Portal0 ligações']);
    await userEvent.click(screen.getByRole('button', { name: /Cobrança/ }));
    expect(onOpen).toHaveBeenCalledWith({ scope: 'b' }, 'Cobrança');
  });

  it('lista filtra sem diferenciar acento nem maiúscula', async () => {
    render(<SystemList systems={systems} onOpen={vi.fn()} />);
    const box = screen.getByLabelText('Filtrar pelo nome');
    await userEvent.type(box, 'LOGISTICA');
    expect(names()).toEqual(['Logística9 ligações']);
    await userEvent.clear(box);
    await userEvent.type(box, 'cobrança');
    expect(names()).toEqual(['Cobrança1 ligação']);
    await userEvent.clear(box);
    await userEvent.type(box, 'zzz');
    expect(names()).toEqual([]);
    expect(screen.getByText('Nenhum nome com “zzz”.')).toBeTruthy();
  });

  it('sem nada para listar, diz o que há em vez de culpar o filtro', () => {
    render(<SystemList systems={[]} title="Sistemas sem unidade (0)" empty="Nenhum sistema aqui." onOpen={vi.fn()} />);
    expect(screen.getByText('Nenhum sistema aqui.')).toBeTruthy();
    expect(screen.queryByText(/Nenhum nome com/)).toBeNull();
  });

  it('aberta a partir do mapa: o foco vai para o filtro e há volta', async () => {
    const onBack = vi.fn();
    render(<SystemList systems={systems} onOpen={vi.fn()} onBack={onBack} />);
    expect(document.activeElement).toBe(screen.getByLabelText('Filtrar pelo nome'));
    await userEvent.click(screen.getByRole('button', { name: 'Voltar ao mapa' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
