import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ScreenConflictDialog } from './ScreenConflictDialog';

const conflict = { id: 'a', field: 'properties.dono', mine: 'time', theirs: 'squad' };

describe('ScreenConflictDialog', () => {
  it('pergunta o que fazer, com Manter o seu como padrão', () => {
    render(<ScreenConflictDialog conflict={conflict} nodeName="Cashback" onChoose={vi.fn()} />);
    expect(screen.getByText('O chat quer mudar algo que você editou')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('Cashback');
    expect(screen.getByRole('dialog').textContent).toContain('propriedade dono');
    expect(screen.getByRole('dialog').textContent).not.toContain('properties.dono');
    expect((screen.getByLabelText('Manter o seu') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Usar o do chat') as HTMLInputElement).checked).toBe(false);
  });

  it('Manter o seu chama onChoose mine; Usar o do chat chama theirs', () => {
    const onChoose = vi.fn();
    const { rerender } = render(<ScreenConflictDialog conflict={conflict} nodeName="Cashback" onChoose={onChoose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenLastCalledWith('mine');
    rerender(<ScreenConflictDialog conflict={conflict} nodeName="Cashback" onChoose={onChoose} />);
    fireEvent.click(screen.getByLabelText('Usar o do chat'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenLastCalledWith('theirs');
  });

  it('mostra o texto de documentação sem despejar tudo', () => {
    const big = 'x'.repeat(100_000);
    render(<ScreenConflictDialog conflict={{ id: 'a', field: 'doc', mine: big, theirs: 'y' }} nodeName="N" onChoose={vi.fn()} />);
    expect(screen.getByRole('dialog').textContent!.length).toBeLessThan(2000);
  });

  it('travado, Confirmar fica desabilitado', () => {
    render(<ScreenConflictDialog conflict={conflict} nodeName="N" onChoose={vi.fn()} locked />);
    const b = screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.title).toBe('Aguarde o chat terminar para editar');
  });

  it('conflito de documentação mostra "documentação" em vez do campo cru', () => {
    render(<ScreenConflictDialog conflict={{ id: 'a', field: 'doc', mine: 'meu', theirs: 'do chat' }} nodeName="Cashback" onChoose={vi.fn()} />);
    expect(screen.getByRole('dialog').textContent).toContain('Cashback · documentação');
  });

  it('travado só pela gravação, a dica pede para esperar a gravação', () => {
    render(<ScreenConflictDialog conflict={conflict} nodeName="N" onChoose={vi.fn()} locked="save" />);
    const b = screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.title).toBe('Aguarde a gravação terminar');
  });
});

describe('conflitos com exclusão e com o nome', () => {
  const touches = [{ id: 'a', name: 'API', what: 'change' as const }];
  it('o chat exclui o que a tela mudou: as duas respostas dizem o que fica', () => {
    const onChoose = vi.fn();
    render(<ScreenConflictDialog conflict={{ kind: 'removed-there', id: 'loja', field: 'remove-chat', touches }} nodeName="Loja" onChoose={onChoose} />);
    expect(screen.getByText(/exclusão/)).toBeTruthy();
    expect(screen.getByText('Não exclui; ficam as suas mudanças em API')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenCalledWith('mine');
  });

  it('o nome já é de outro: só dá para desfazer', () => {
    const onChoose = vi.fn();
    render(<ScreenConflictDialog conflict={{ kind: 'taken', id: 'x', field: 'create', name: 'Estorno', by: { id: 'd', name: 'Devolução' }, sameId: false }} nodeName="Estorno" onChoose={onChoose} />);
    expect(screen.queryByLabelText('Manter o seu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenCalledWith('theirs');
  });
});
