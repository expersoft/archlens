import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PlanChat } from './PlanChat';

const noop = () => {};

describe('PlanChat: anexar repositório', () => {
  it('anexa url e ref, mostra o chip url@ref e envia o anexo com a mensagem', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn();
    render(<PlanChat chat={[]} onSend={onSend} onAnswer={noop} />);
    await u.click(screen.getByRole('button', { name: 'Anexar repositório' }));
    await u.type(screen.getByLabelText('URL do repositório'), 'https://github.com/a/pagamentos.git');
    await u.type(screen.getByLabelText('Ref (opcional)'), 'v2');
    await u.click(screen.getByRole('button', { name: 'Anexar' }));
    expect(screen.getByText('https://github.com/a/pagamentos.git@v2')).toBeTruthy();
    await u.type(screen.getByLabelText('Mensagem'), 'leia{Control>}{Enter}{/Control}');
    expect(onSend).toHaveBeenCalledWith('leia', { url: 'https://github.com/a/pagamentos.git', ref: 'v2' });
    // the attachment goes once
    expect(screen.queryByText('https://github.com/a/pagamentos.git@v2')).toBeNull();
  });

  it('anexo sem texto envia um pedido de leitura', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn();
    render(<PlanChat chat={[]} onSend={onSend} onAnswer={noop} />);
    await u.click(screen.getByRole('button', { name: 'Anexar repositório' }));
    await u.type(screen.getByLabelText('URL do repositório'), 'git@github.com:a/b.git{Enter}');
    await u.type(screen.getByLabelText('Mensagem'), '{Control>}{Enter}{/Control}');
    expect(onSend).toHaveBeenCalledWith('Leia o repositório git@github.com:a/b.git', { url: 'git@github.com:a/b.git' });
  });

  it('web: anexar desabilitado com repositório no rascunho; chip mostra url@ref', () => {
    render(<PlanChat chat={[]} onSend={noop} onAnswer={noop} repo={{ url: 'https://github.com/a/b.git', ref: 'main', commit: 'abcdef1234' }} />);
    expect((screen.getByRole('button', { name: 'Anexar repositório' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('https://github.com/a/b.git@main')).toBeTruthy();
  });

  it('sem ref, o chip do rascunho mostra o commit curto', () => {
    render(<PlanChat chat={[]} onSend={noop} onAnswer={noop} repo={{ url: 'https://github.com/a/b.git', commit: 'abcdef1234' }} />);
    expect(screen.getByText('https://github.com/a/b.git@abcdef1')).toBeTruthy();
  });

  it('URL com credencial embutida é recusada no navegador e não vira anexo', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn();
    render(<PlanChat chat={[]} onSend={onSend} onAnswer={noop} />);
    await u.click(screen.getByRole('button', { name: 'Anexar repositório' }));
    await u.type(screen.getByLabelText('URL do repositório'), 'https://x-access-token:ghp_segredo@github.com/a/b.git');
    await u.click(screen.getByRole('button', { name: 'Anexar' }));
    expect(screen.getByText('a URL do repositório não pode ter credencial embutida; use o token do ambiente (.env)')).toBeTruthy();
    expect(screen.queryByText(/ghp_segredo@github.com\/a\/b.git@?/, { selector: '.chip' })).toBeNull();
    await u.type(screen.getByLabelText('Mensagem'), 'leia{Control>}{Enter}{/Control}');
    expect(onSend).toHaveBeenCalledWith('leia');
    expect(JSON.stringify(onSend.mock.calls)).not.toContain('ghp_segredo');
  });

  it('ssh com só o usuário é aceito; ssh com senha é recusado', async () => {
    const u = userEvent.setup();
    render(<PlanChat chat={[]} onSend={noop} onAnswer={noop} />);
    await u.click(screen.getByRole('button', { name: 'Anexar repositório' }));
    await u.type(screen.getByLabelText('URL do repositório'), 'ssh://git:senha@host/a.git{Enter}');
    expect(screen.getByText(/não pode ter credencial embutida/)).toBeTruthy();
    await u.clear(screen.getByLabelText('URL do repositório'));
    await u.type(screen.getByLabelText('URL do repositório'), 'ssh://git@host/a.git{Enter}');
    expect(screen.getByText('ssh://git@host/a.git')).toBeTruthy();
    expect(screen.queryByText(/não pode ter credencial embutida/)).toBeNull();
  });
});

describe('PlanChat: caixa de mensagem', () => {
  it('cresce com o texto e volta ao tamanho inicial depois de enviar', async () => {
    const u = userEvent.setup();
    const proto = HTMLTextAreaElement.prototype;
    const sh = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get(this: HTMLTextAreaElement) { return 60 + this.value.split('\n').length * 20; } });
    try {
      render(<PlanChat chat={[]} onSend={noop} onAnswer={noop} />);
      const box = screen.getByLabelText('Mensagem') as HTMLTextAreaElement;
      const start = parseFloat(box.style.height);
      await u.type(box, 'a{Enter}b{Enter}c{Enter}d');
      expect(parseFloat(box.style.height)).toBeGreaterThan(start);
      await u.type(box, '{Control>}{Enter}{/Control}');
      expect(parseFloat(box.style.height)).toBe(start);
    } finally {
      delete (proto as unknown as Record<string, unknown>).scrollHeight;
      if (sh) Object.defineProperty(Element.prototype, 'scrollHeight', sh);
    }
  });
});

describe('PlanChat: enviar e limpar', () => {
  it('Enter quebra a linha; Ctrl+Enter e o botão Enviar enviam', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn();
    render(<PlanChat chat={[]} onSend={onSend} onAnswer={noop} />);
    const box = screen.getByLabelText('Mensagem') as HTMLTextAreaElement;
    const send = screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await u.type(box, 'a{Enter}b');
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toBe('a\nb');
    await u.click(send);
    expect(onSend).toHaveBeenLastCalledWith('a\nb');
    await u.type(box, 'c{Control>}{Enter}{/Control}');
    expect(onSend).toHaveBeenLastCalledWith('c');
    expect(box.value).toBe('');
  });

  it('o botão Limpar e /limpar limpam a conversa sem enviar nada', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn();
    const onClear = vi.fn();
    const chat = [{ id: 1, role: 'user' as const, text: 'oi' }];
    render(<PlanChat chat={chat} onSend={onSend} onAnswer={noop} onClear={onClear} />);
    await u.click(screen.getByRole('button', { name: 'Limpar conversa' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    await u.type(screen.getByLabelText('Mensagem'), '/limpar{Control>}{Enter}{/Control}');
    expect(onClear).toHaveBeenCalledTimes(2);
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('PlanChat: arquivos que ficaram para trás', () => {
  const msg = { id: 1, role: 'assistant' as const, text: 'Plano aplicado: base gravada.', behind: [{ output: 'document' as const, name: 'ARCHITECTURE.md', revision: 3 }] };
  const botao = () => screen.getByRole('button', { name: 'Atualizar arquivos salvos' }) as HTMLButtonElement;

  it('mostra o aviso com o botão, desligado durante uma rodada ou uma gravação', async () => {
    const u = userEvent.setup();
    const onRefresh = vi.fn();
    const { rerender } = render(<PlanChat chat={[msg]} onSend={noop} onAnswer={noop} onRefresh={onRefresh} />);
    expect(screen.getByText('Ficaram para trás: ARCHITECTURE.md (revisão 3)')).toBeTruthy();
    await u.click(botao());
    expect(onRefresh).toHaveBeenCalledWith(msg);
    rerender(<PlanChat chat={[msg, { id: 2, role: 'assistant', text: '', status: 'running' }]} onSend={noop} onAnswer={noop} onRefresh={onRefresh} />);
    expect(botao().disabled).toBe(true);
    rerender(<PlanChat chat={[msg]} onSend={noop} onAnswer={noop} onRefresh={onRefresh} locked />);
    expect(botao().disabled).toBe(true);
    rerender(<PlanChat chat={[{ ...msg, behind: undefined }]} onSend={noop} onAnswer={noop} onRefresh={onRefresh} />);
    expect(screen.queryByRole('button', { name: 'Atualizar arquivos salvos' })).toBeNull();
  });
});

describe('PlanChat: a resposta de uma consulta', () => {
  it('a tabela abre em "Ver a resposta", e HTML da base vira texto', () => {
    const { container } = render(<PlanChat chat={[{ id: 1, role: 'assistant', text: 'Visão: V', markdown: '# V\n\n| Nome |\n|---|\n| <img src=x onerror=alert(1)> |' }]} onSend={noop} onAnswer={noop} />);
    const details = container.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Ver a resposta');
    expect(details.querySelector('td')!.textContent).toContain('<img');
    expect(container.querySelector('img')).toBeNull();
  });
});
