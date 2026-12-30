import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ScreenConflict } from '../api';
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
  const t = (name: string, what: 'create' | 'change' | 'link') => ({ id: name, name, what });
  it('você excluiu e o chat mexe ali: quantos muda e cria, com a lista', () => {
    const onChoose = vi.fn();
    render(<ScreenConflictDialog conflict={{ kind: 'removed-here', id: 'loja', field: 'remove', touches: [t('API', 'change'), t('Pix', 'create'), t('Boleto', 'create')] }} nodeName="Loja" onChoose={onChoose} />);
    expect(screen.getByRole('heading').textContent).toBe('Você excluiu Loja; o chat quer mudar 1 e criar 2 elementos nele');
    expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['API: mudar', 'Pix: criar', 'Boleto: criar']);
    fireEvent.click(screen.getByLabelText('Usar o do chat'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenCalledWith('theirs');
  });
  it.each<[ReturnType<typeof t>[], string]>([
    [[t('API', 'change')], 'o chat quer mudar 1 elemento nele'],
    [[t('Pix', 'create')], 'o chat quer criar 1 elemento nele'],
    [[t('A → B', 'link')], 'o chat quer criar 1 relação nele'],
    [[t('API', 'change'), t('A → B', 'link'), t('A → C', 'link')], 'o chat quer mudar 1 elemento e criar 2 relações nele'],
  ])('diz só o que há: %j', (touches, text) => {
    render(<ScreenConflictDialog conflict={{ kind: 'removed-here', id: 'loja', field: 'remove', touches }} nodeName="Loja" onChoose={vi.fn()} />);
    expect(screen.getByRole('heading').textContent).toBe(`Você excluiu Loja; ${text}`);
  });

  it('o chat exclui o que você mudou: as respostas dizem o que fica', () => {
    const onChoose = vi.fn();
    render(<ScreenConflictDialog conflict={{ kind: 'removed-there', id: 'loja', field: 'remove-chat', touches: [t('API', 'change'), t('Pix', 'create')] }} nodeName="Loja" onChoose={onChoose} />);
    expect(screen.getByRole('heading').textContent).toBe('O chat quer excluir Loja, e você mudou 2 coisas nele');
    expect(screen.getByText('Não exclui; ficam as suas mudanças')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onChoose).toHaveBeenCalledWith('mine');
  });

  const taken = { kind: 'taken' as const, id: 'x', field: 'create', name: 'Estorno', by: { id: 'd', name: 'Devolução' }, sameId: false };
  it('o nome já é de outro: Renomear ou Desfazer', () => {
    const onChoose = vi.fn(), onRename = vi.fn();
    render(<ScreenConflictDialog conflict={taken} nodeName="Estorno" onChoose={onChoose} onRename={onRename} />);
    expect(screen.getByRole('heading').textContent).toBe('O nome Estorno já é de Devolução na base');
    const name = screen.getByLabelText<HTMLInputElement>('Outro nome');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renomear' }).disabled).toBe(true); // it is the same one
    fireEvent.change(name, { target: { value: ' Estorno parcial ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Renomear' }));
    expect(onRename).toHaveBeenCalledWith('Estorno parcial');
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer a criação' }));
    expect(onChoose).toHaveBeenCalledWith('theirs');
  });
  it('com o mesmo identificador, ou com o lugar sumido, só Desfazer', () => {
    const { rerender } = render(<ScreenConflictDialog conflict={{ ...taken, sameId: true }} nodeName="Estorno" onChoose={vi.fn()} onRename={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Desfazer a criação']);
    rerender(<ScreenConflictDialog conflict={{ kind: 'orphan', id: 'x', field: 'create', name: 'Pix', missing: 'Loja' }} nodeName="Pix" onChoose={vi.fn()} onRename={vi.fn()} />);
    expect(screen.getByRole('heading').textContent).toBe('Pix ficou sem lugar: Loja não existe mais na base');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Desfazer a criação']);
  });
  it('mais de um: diz qual é', () => {
    render(<ScreenConflictDialog conflict={conflict} nodeName="N" onChoose={vi.fn()} of={3} />);
    expect(screen.getByText('1 de 3')).toBeTruthy();
  });

  describe('ligações', () => {
    const at = { id: 'chk', field: 'link:x', name: 'Checkout → Pagamentos' };
    const show = (c: ScreenConflict) => { const onChoose = vi.fn(); render(<ScreenConflictDialog conflict={c} nodeName="Checkout" onChoose={onChoose} />); return onChoose; };
    it('excluída aqui e proposta lá', () => {
      const onChoose = show({ kind: 'link-removed', ...at });
      expect(screen.getByRole('heading').textContent).toBe('Você excluiu a ligação Checkout → Pagamentos; o chat quer mantê-la');
      expect(screen.getByLabelText<HTMLInputElement>('Manter o seu').checked).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
      expect(onChoose).toHaveBeenCalledWith('mine');
    });
    it('criada pelos dois com outro texto: os dois valores', () => {
      show({ kind: 'link-differs', ...at, part: 'accessType', mine: 'read', theirs: 'readwrite' });
      expect(screen.getByRole('heading').textContent).toBe('Você e o chat criaram a ligação Checkout → Pagamentos, com acesso diferente');
      expect([...document.querySelectorAll('.val')].map((x) => x.textContent)).toEqual(['lê', 'lê e grava']);
    });
    it('a que não cabe mais: o motivo, e só Desfazer', () => {
      const onChoose = show({ kind: 'link-refused', ...at, why: 'a visão "Compra" usa essa ligação como passo' });
      expect(screen.getByRole('heading').textContent).toBe('Checkout → Pagamentos: a visão "Compra" usa essa ligação como passo');
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Desfazer']);
      fireEvent.click(screen.getByRole('button'));
      expect(onChoose).toHaveBeenCalledWith('theirs');
    });
    it('o chat exclui o que a tela só ligou: diz que foram relações', () => {
      show({ kind: 'removed-there', id: 'crm', field: 'remove-chat', touches: [{ id: 'chk', name: 'CRM → Checkout', what: 'link' }] });
      expect(screen.getByRole('heading').textContent).toBe('O chat quer excluir Checkout, e você criou 1 relação nele');
    });
  });
});
