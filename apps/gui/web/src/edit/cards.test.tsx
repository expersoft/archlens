import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Held } from '../api';
import { EditCard, type EditCardProps } from './EditCard';
import { HeldList } from './Held';
import { LifeCard } from './LifeCard';

const alike = (over: Partial<Held> = {}): Held => ({ name: 'Pedidos', why: 'alike', same: true, of: { id: 'p', name: 'API de Pedidos', type: 't' }, ...over });

describe('editar', () => {
  const card = (p: Partial<EditCardProps> = {}) => {
    const f = { onSave: vi.fn(), onCancel: vi.fn(), onDirty: vi.fn(), onOpen: vi.fn() };
    const r = render(<EditCard start={{ name: 'Loja', description: 'Vende' }} busy={false} error={null} held={[]} {...f} {...p} />);
    return { ...f, ...r };
  };
  const name = () => screen.getByLabelText<HTMLInputElement>('Nome');
  const text = () => screen.getByLabelText<HTMLTextAreaElement>('Descrição');

  it('Enter no nome salva; Ctrl+Enter e Meta+Enter na descrição também; Enter nela não', async () => {
    const { onSave } = card();
    await userEvent.type(name(), ' nova{Enter}');
    expect(onSave).toHaveBeenLastCalledWith('Loja nova', 'Vende');
    fireEvent.keyDown(text(), { key: 'Enter' });
    expect(onSave).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(text(), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(text(), { key: 'Enter', metaKey: true });
    expect(onSave).toHaveBeenCalledTimes(3);
  });

  it('Enter no meio da composição de um acento não salva', () => {
    const { onSave } = card();
    fireEvent.keyDown(name(), { key: 'Enter', isComposing: true });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('nome vazio: diz e nada é pedido', async () => {
    const { onSave } = card();
    await userEvent.clear(name());
    await userEvent.type(name(), '  {Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Dê um nome ao elemento.');
    expect(name().getAttribute('aria-invalid')).toBe('true');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('há o que perder só quando o texto difere do inicial', async () => {
    const { onDirty } = card();
    await userEvent.type(name(), 's');
    expect(onDirty).toHaveBeenLastCalledWith(true);
    await userEvent.type(name(), '{Backspace}');
    expect(onDirty).toHaveBeenLastCalledWith(false);
    await userEvent.type(text(), '.');
    expect(onDirty).toHaveBeenLastCalledWith(true);
  });

  it('erro e espera: o texto fica, e nada se manda outra vez', async () => {
    const { rerender, onSave, ...f } = card();
    await userEvent.type(name(), ' nova');
    rerender(<EditCard start={{ name: 'Loja', description: 'Vende' }} busy error="não deu" held={[]} onSave={onSave} {...f} />);
    expect(name().value).toBe('Loja nova');
    expect(screen.getByRole('alert').textContent).toBe('não deu');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Guardando…' }).disabled).toBe(true);
    fireEvent.keyDown(name(), { key: 'Enter' });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('esperando o chat: o motivo aparece', () => {
    card({ wait: 'Aguarde o chat terminar para editar' });
    expect(screen.getByRole('status').textContent).toBe('Aguarde o chat terminar para editar');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Salvar' }).disabled).toBe(true);
  });

  it('"É outro, salvar" manda distinct com o nome digitado; mudar o nome tira a pergunta', async () => {
    const { onSave } = card({ held: [alike({ name: 'Loja nova' })] });
    await userEvent.type(name(), ' nova');
    await userEvent.click(screen.getByRole('button', { name: 'É outro, salvar' }));
    expect(onSave).toHaveBeenCalledWith('Loja nova', 'Vende', true);
    await userEvent.type(name(), 's');
    expect(screen.queryByRole('button', { name: 'É outro, salvar' })).toBeNull();
  });
});

describe('o nome que ficou de fora', () => {
  const list = (held: Held[]) => { const f = { onOpen: vi.fn(), onDistinct: vi.fn() }; render(<HeldList held={held} verb="criar" busy={false} {...f} />); return f; };
  it('nome antigo de outro: diz de quem é, abre, e não há "É outro"', async () => {
    const f = list([alike({ name: 'Comprador', why: 'alias', of: { id: 'c', name: 'Cliente', type: 't' } })]);
    expect(screen.getByRole('alert').textContent).toContain('Comprador é um nome antigo de Cliente.');
    expect(screen.queryByRole('button', { name: /É outro/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Abrir Cliente' }));
    expect(f.onOpen).toHaveBeenCalledWith('c');
  });
  it('igual e parecido têm textos próprios, e "É outro, criar"', async () => {
    const f = list([alike(), alike({ name: 'API Pedidos', same: false })]);
    const items = screen.getAllByRole('listitem').map((x) => x.textContent);
    expect(items[0]).toContain('Já existe API de Pedidos.');
    expect(items[1]).toContain('API Pedidos é parecido com API de Pedidos.');
    await userEvent.click(screen.getAllByRole('button', { name: 'É outro, criar' })[1]);
    expect(f.onDistinct).toHaveBeenCalledWith('API Pedidos');
  });
});

describe('ciclo de vida', () => {
  it('os cinco, com o atual marcado; um clique escolhe', async () => {
    const onPick = vi.fn();
    render(<LifeCard name="Loja" status="planned" busy={false} error={null} onPick={onPick} />);
    const all = screen.getAllByRole('radio');
    expect(all.map((r) => r.textContent)).toEqual(['Em discussão', 'Planejado', 'Ativo', 'Obsoleto', 'Aposentado…']);
    expect(all.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false', 'false']);
    await userEvent.click(all[3]);
    expect(onPick).toHaveBeenCalledWith('deprecated');
  });
  it('setas andam sem escolher; Enter escolhe', async () => {
    const onPick = vi.fn();
    render(<LifeCard name="Loja" status="active" busy={false} error={null} onPick={onPick} />);
    screen.getByRole('radio', { name: 'Ativo' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Obsoleto' }));
    expect(onPick).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith('deprecated');
  });
});
