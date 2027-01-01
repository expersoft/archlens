import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NodeBar, type NodeBarProps } from './NodeBar';
import { Popover } from './Popover';

const box = { id: 'a', x: 400, y: 300, w: 100, h: 60, visible: true }, stage = { w: 1000, h: 600 };
const bar = (p: Partial<NodeBarProps> = {}) => {
  const onOpen = vi.fn();
  return { onOpen, ...render(<NodeBar box={box} stage={stage} name="Loja" open={null} lock={false} onOpen={onOpen} {...p} />) };
};
const buttons = () => screen.getAllByRole('button');

describe('a barra', () => {
  it('é uma barra de ferramentas do elemento, com os cinco ícones na ordem', () => {
    const { onOpen } = bar();
    expect(screen.getByRole('toolbar', { name: 'Editar Loja' })).toBeTruthy();
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Editar nome e descrição', 'Ciclo de vida', 'Novo', 'Ligar', 'Excluir']);
    for (const b of buttons()) fireEvent.click(b);
    expect(onOpen.mock.calls.flat()).toEqual(['edit', 'life', 'new', 'link', 'remove']);
  });

  it('um só no Tab; setas, Home e End andam entre os ícones', async () => {
    bar();
    await userEvent.tab();
    expect(document.activeElement).toBe(buttons()[0]);
    const order: [string, number][] = [['{ArrowRight}', 1], ['{ArrowLeft}', 0], ['{ArrowLeft}', 4], ['{ArrowRight}', 0], ['{End}', 4], ['{Home}', 0]];
    for (const [k, i] of order) {
      await userEvent.keyboard(k);
      expect(document.activeElement).toBe(buttons()[i]);
      expect(buttons().map((b) => b.tabIndex)).toEqual(buttons().map((_, n) => (n === i ? 0 : -1)));
    }
    await userEvent.tab();
    expect(buttons()).not.toContain(document.activeElement);
  });

  it('uma unidade não se liga', () => {
    const { onOpen } = bar({ unit: true });
    expect(buttons().map((b) => b.getAttribute('aria-label'))).not.toContain('Ligar');
    fireEvent.keyDown(buttons()[0], { key: 'c' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('puxar "Ligar" começa o arrasto; os outros, não, nem enquanto espera', () => {
    const onPull = vi.fn();
    const { rerender } = bar({ onPull });
    for (const b of buttons()) fireEvent.pointerDown(b);
    expect(onPull).toHaveBeenCalledTimes(1);
    rerender(<NodeBar box={box} stage={stage} name="Loja" open={null} lock="chat" onOpen={vi.fn()} onPull={onPull} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Ligar' }));
    expect(onPull).toHaveBeenCalledTimes(1);
  });

  it('C liga; Ctrl+C, não', () => {
    const { onOpen } = bar();
    fireEvent.keyDown(buttons()[0], { key: 'c', ctrlKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(buttons()[0], { key: 'C' });
    expect(onOpen).toHaveBeenCalledWith('link');
  });

  it('F2 e Delete com o foco nela abrem os cartões', () => {
    const { onOpen } = bar();
    fireEvent.keyDown(buttons()[1], { key: 'F2' });
    fireEvent.keyDown(buttons()[1], { key: 'Delete' });
    expect(onOpen.mock.calls.flat()).toEqual(['edit', 'remove']);
  });

  it('nó fora da área visível ou sendo arrastado: não desenha', () => {
    bar({ box: { ...box, visible: false } });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('durante uma rodada do chat fica apagada, com o motivo, e nada abre', () => {
    const { onOpen } = bar({ lock: 'chat' });
    for (const b of buttons()) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.title).toContain('Aguarde o chat terminar para editar');
      fireEvent.click(b);
    }
    fireEvent.keyDown(buttons()[0], { key: 'Delete' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('o cartão aberto fica marcado no ícone', () => {
    bar({ open: 'life' });
    expect(buttons().map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false', null, 'false']);
  });

  it('o que o rascunho exclui: só Desfazer, com o texto dado', () => {
    const run = vi.fn();
    bar({ undo: { label: 'Desfazer a exclusão de Plataforma de E-commerce', run } });
    expect(buttons()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer a exclusão de Plataforma de E-commerce' }));
    expect(run).toHaveBeenCalledTimes(1);
  });
});

function Host({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Abrir</button>
      <p>diagrama</p>
      {open && <Popover box={box} stage={stage} label="Editar Loja" onClose={() => { onClose(); setOpen(false); }}><input aria-label="Nome" /><button type="button">Salvar</button></Popover>}
    </div>
  );
}
describe('o cartão', () => {
  it('o foco entra no primeiro campo e volta a quem abriu; Esc fecha', async () => {
    render(<Host />);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(screen.getByRole('dialog', { name: 'Editar Loja' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Nome'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Abrir' }));
  });

  it('data-autofocus manda no foco inicial', () => {
    render(<Popover box={box} stage={stage} label="x" onClose={() => {}}><button type="button">Excluir</button><button type="button" data-autofocus>Cancelar</button></Popover>);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
  });

  it('um clique fora não fecha: quem fecha decide', async () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    await userEvent.type(screen.getByLabelText('Nome'), 'Novo');
    await userEvent.click(screen.getByText('diagrama'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>('Nome').value).toBe('Novo');
  });
});
