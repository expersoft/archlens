import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatMsg } from '../plan/draftStore';
import { Chat, type ChatProps } from './Chat';

const talk = () => ({ send: vi.fn(), cancel: vi.fn(), clear: vi.fn(), choose: vi.fn(), answer: vi.fn(), notes: vi.fn() });
const SCREEN = { showing: 'draft' as const, selected: 'x' };
let c = talk();
const props = (p: Partial<ChatProps> = {}): ChatProps => ({ chat: [], conversation: c, screen: () => SCREEN, onOpenView: vi.fn(), onOpenElement: vi.fn(), canPlan: true, ...p });
const show = (p: Partial<ChatProps> = {}) => render(<Chat {...props(p)} />);
const box = () => screen.getByLabelText<HTMLTextAreaElement>('Mensagem');
const btn = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const reply = (m: Partial<ChatMsg>): ChatMsg => ({ id: 2, role: 'assistant', text: '', ...m });
beforeEach(() => { c = talk(); });

describe('escrever', () => {
  it('Enter envia com o contexto da tela, Shift+Enter quebra a linha, Ctrl+Enter também envia', async () => {
    show();
    await userEvent.type(box(), 'a{Shift>}{Enter}{/Shift}b');
    expect([box().value, c.send.mock.calls.length]).toEqual(['a\nb', 0]);
    await userEvent.type(box(), '{Enter}');
    expect(c.send).toHaveBeenLastCalledWith({ message: 'a\nb', screen: SCREEN }, 'a\nb');
    expect(box().value).toBe('');
    await userEvent.type(box(), 'c{Control>}{Enter}{/Control}');
    expect(c.send).toHaveBeenLastCalledWith({ message: 'c', screen: SCREEN }, 'c');
  });
  it('Enter durante a composição de um acento não envia', () => {
    show();
    fireEvent.change(box(), { target: { value: 'na' } });
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(c.send).not.toHaveBeenCalled();
  });
  it('o botão Enviar espera ter texto e a edição da tela terminar', async () => {
    const { rerender } = show();
    expect(btn('Enviar').disabled).toBe(true);
    await userEvent.type(box(), 'oi');
    rerender(<Chat {...props({ locked: 'save' })} />);
    expect([btn('Enviar').disabled, btn('Enviar').title]).toEqual([true, 'Aguarde a gravação terminar']);
    await userEvent.type(box(), '{Enter}');
    expect(c.send).not.toHaveBeenCalled();
    rerender(<Chat {...props({ locked: 'chat' })} />); // a round under way: writing again cancels it
    await userEvent.click(btn('Enviar'));
    expect(c.send).toHaveBeenCalledTimes(1);
  });
  it('Limpar e /limpar limpam a conversa sem enviar nada', async () => {
    show({ chat: [{ id: 1, role: 'user', text: 'oi' }] });
    await userEvent.click(btn('Limpar conversa'));
    await userEvent.type(box(), '/limpar{Enter}');
    expect(c.clear).toHaveBeenCalledTimes(2);
    expect(c.send).not.toHaveBeenCalled();
  });
  it('cresce com o texto e volta ao tamanho inicial depois de enviar', async () => {
    const proto = HTMLTextAreaElement.prototype;
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get(this: HTMLTextAreaElement) { return 60 + this.value.split('\n').length * 20; } });
    try {
      show();
      const start = parseFloat(box().style.height);
      await userEvent.type(box(), 'a{Shift>}{Enter}{Enter}{/Shift}d');
      expect(parseFloat(box().style.height)).toBeGreaterThan(start);
      await userEvent.type(box(), '{Enter}');
      expect(parseFloat(box().style.height)).toBe(start);
    } finally { delete (proto as unknown as Record<string, unknown>).scrollHeight; }
  });
  it('montada com a aba escondida, onde tudo mede zero, a caixa se mede quando a aba aparece', () => {
    const proto = HTMLTextAreaElement.prototype;
    let tall = 0;
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => tall });
    try {
      const { rerender } = show({ visible: false });
      tall = 80;
      rerender(<Chat {...props({ visible: true })} />);
      expect(box().style.height).toBe('80px');
    } finally { delete (proto as unknown as Record<string, unknown>).scrollHeight; }
  });
});

describe('o que cada pessoa pode', () => {
  it('quem planeja pode pedir mudança e anexar um repositório', () => {
    show();
    expect(box().placeholder).toBe('Pergunte ou peça uma mudança…');
    expect(btn('Anexar repositório')).toBeTruthy();
  });
  it('quem não planeja só pergunta', () => {
    show({ canPlan: false });
    expect(box().placeholder).toBe('Pergunte sobre a arquitetura…');
    expect(screen.queryByRole('button', { name: 'Anexar repositório' })).toBeNull();
  });
  it('quem poderia planejar lê por que aqui não dá', () => {
    show({ canPlan: false, planOff: 'esta base é só de leitura' });
    expect(screen.getByText('Aqui só dá para perguntar: esta base é só de leitura.')).toBeTruthy();
  });
  it('sem modelo não há onde escrever, e a conversa diz o motivo', () => {
    show({ off: 'Falta ligar um modelo.' });
    expect(screen.queryByLabelText('Mensagem')).toBeNull();
    expect(screen.getByText('Falta ligar um modelo.')).toBeTruthy();
  });
});

describe('as respostas', () => {
  const view = { spec: { notation: 'c4' }, title: 'Contexto da Loja' };
  const answer = { title: view.title, spec: view.spec, sections: [{ label: 'Aplicação', rows: [{ name: 'Loja', type: 'Sistema' }] }], edges: [], notes: [] };

  it('com visão: o texto, o título, a tabela, Abrir visão e Copiar markdown', async () => {
    const write = vi.fn(async (_t: string) => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    const onOpenView = vi.fn();
    const msg = reply({ text: 'veja abaixo\nVisão: Contexto da Loja', view, answer, markdown: '# V', pending: 2 });
    const { rerender } = show({ chat: [msg], onOpenView });
    expect(screen.getByText('veja abaixo')).toBeTruthy();
    expect(screen.getByText('Contexto da Loja')).toBeTruthy();
    expect(screen.getByRole('table').textContent).toContain('Loja');
    expect(screen.getByText('Inclui 2 itens do rascunho, ainda não aplicados.')).toBeTruthy();
    fireEvent.click(btn('Copiar markdown'));
    expect(write).toHaveBeenCalledWith('# V');
    fireEvent.click(btn(/^Abrir visão/));
    expect(onOpenView).toHaveBeenCalledWith(view, msg);
    vi.unstubAllGlobals();

    // after reloading there is no table; the view still opens
    const saved = { ...msg, answer: undefined, markdown: undefined };
    rerender(<Chat {...props({ chat: [saved], onOpenView })} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copiar markdown' })).toBeNull();
    fireEvent.click(btn(/^Abrir visão/));
    expect(onOpenView).toHaveBeenLastCalledWith(view, saved);
  });

  it('qual deles?: um botão por opção; escolhida uma, todos ficam desabilitados', () => {
    const msg = reply({ text: 'Qual deles?\n- Loja (loja)\n- Loja Web (web)', options: [{ id: 'loja', name: 'Loja', typeLabel: 'Componente' }, { id: 'web', name: 'Loja Web' }] });
    const { rerender } = show({ chat: [msg] });
    expect(screen.getByText('Qual deles?')).toBeTruthy();
    fireEvent.click(btn(/^Loja Componente/));
    expect(c.choose).toHaveBeenCalledWith(msg, msg.options![0], SCREEN);
    rerender(<Chat {...props({ chat: [{ ...msg, chosen: 'loja' }] })} />);
    expect([btn(/^Loja Componente/).disabled, btn('Loja Web').disabled]).toEqual([true, true]);
  });

  it('visões sugeridas são botões, e nenhuma abre sozinha', () => {
    const onOpenView = vi.fn();
    const suggested = [{ spec: { k: 1 }, title: 'Panorama' }, { spec: { k: 2 }, title: 'Pagamentos' }];
    const msg = reply({ text: 'montei', suggested });
    show({ chat: [msg], onOpenView });
    expect(onOpenView).not.toHaveBeenCalled();
    fireEvent.click(btn('Abrir visão: Pagamentos'));
    expect(onOpenView).toHaveBeenCalledWith(suggested[1], msg);
  });

  it('elemento: abre os detalhes', () => {
    const onOpenElement = vi.fn();
    show({ chat: [reply({ text: 'Elemento: Loja (loja)', element: { id: 'loja', name: 'Loja' } })], onOpenElement });
    fireEvent.click(btn('Ver detalhes de Loja'));
    expect(onOpenElement).toHaveBeenCalledWith('loja');
  });

  it('decisão: as opções com a recomendação; respondida, trava', () => {
    const item = { n: 1, key: 'k', question: 'Juntar?', options: ['sim', 'não'], recommendation: 'sim', reason: 'são iguais' };
    const msg = reply({ text: 'Juntar?', item });
    const { rerender } = show({ chat: [msg] });
    fireEvent.click(btn('não'));
    expect(c.answer).toHaveBeenCalledWith(msg, 'não');
    rerender(<Chat {...props({ chat: [{ ...msg, answered: 'não' }] })} />);
    expect([btn('sim').disabled, screen.getByText('respondida: não')]).toBeTruthy();
    expect(btn('sim').disabled).toBe(true);
  });

  it('HTML da base vira texto', () => {
    const { container } = show({ chat: [reply({ text: '<img src=x>', view: { spec: {}, title: '<img src=y>' } })] });
    expect(container.querySelector('img')).toBeNull();
  });

  it('andamento, cancelada, erro e aviso', () => {
    show({ chat: [reply({ id: 1, status: 'running' }), reply({ id: 2, status: 'running', stage: 'buscando' }), reply({ id: 3, status: 'canceled' }), reply({ id: 4, error: 'caiu' }), reply({ id: 5, warning: 'cuidado' })] });
    for (const t of ['pensando…', 'buscando…', 'cancelada', 'caiu', 'cuidado']) expect(screen.getByText(t)).toBeTruthy();
  });

  it('mensagem salva por uma versão anterior abre como estava', () => {
    show({ chat: [{ id: 1, role: 'user', text: 'oi' }, reply({ text: 'Visão: Antiga' }), reply({ id: 3, text: 'Qual?\n- A (a)' })] });
    expect(screen.getByText('Visão: Antiga')).toBeTruthy();
    expect(screen.getByText(/- A \(a\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Abrir visão/ })).toBeNull();
  });
});

describe('arquivos que ficaram para trás', () => {
  const msg = reply({ text: 'Plano aplicado: base gravada.', behind: [{ output: 'document', name: 'ARCHITECTURE.md', revision: 3 }] });
  const update = () => btn('Atualizar arquivos salvos');
  it('o aviso com o botão, desligado durante uma rodada ou uma gravação', () => {
    const onRefresh = vi.fn();
    const { rerender } = show({ chat: [msg], onRefresh });
    expect(screen.getByText('Ficaram para trás: ARCHITECTURE.md (revisão 3)')).toBeTruthy();
    fireEvent.click(update());
    expect(onRefresh).toHaveBeenCalledTimes(1);
    rerender(<Chat {...props({ chat: [msg, reply({ id: 9, status: 'running' })], onRefresh, locked: 'chat' })} />);
    expect(update().disabled).toBe(true);
    rerender(<Chat {...props({ chat: [msg], onRefresh, locked: 'save' })} />);
    expect(update().disabled).toBe(true);
  });
});

it('os avisos de limite e de espaço ficam acima do campo', () => {
  show({ notice: <p>quase no limite</p> });
  expect(screen.getByText('quase no limite').compareDocumentPosition(box())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

describe('anexar repositório', () => {
  const attach = async (url: string, ref = '') => {
    await userEvent.click(btn('Anexar repositório'));
    await userEvent.type(screen.getByLabelText('URL do repositório'), url);
    if (ref) await userEvent.type(screen.getByLabelText('Ref (opcional)'), ref);
    await userEvent.click(btn('Anexar'));
  };
  it('mostra o chip url@ref e envia o anexo uma vez, com a mensagem', async () => {
    show();
    await attach('https://github.com/a/p.git', 'v2');
    expect(screen.getByText('https://github.com/a/p.git@v2')).toBeTruthy();
    await userEvent.type(box(), 'leia{Enter}');
    expect(c.send).toHaveBeenCalledWith({ message: 'leia', attach: { url: 'https://github.com/a/p.git', ref: 'v2' }, screen: SCREEN }, 'leia\n(anexo: https://github.com/a/p.git@v2)');
    expect(screen.queryByText('https://github.com/a/p.git@v2')).toBeNull();
  });
  it('sem texto, pede a leitura', async () => {
    show();
    await attach('git@github.com:a/b.git');
    await userEvent.type(box(), '{Enter}');
    expect(c.send.mock.calls[0][0]).toMatchObject({ message: 'Leia o repositório git@github.com:a/b.git', attach: { url: 'git@github.com:a/b.git' } });
  });
  it('um por rascunho: com um no rascunho, o botão desliga e o chip diz qual', () => {
    const { rerender } = show({ repo: { url: 'https://h/a.git', ref: 'main', commit: 'abcdef1234' } });
    expect(btn('Anexar repositório').disabled).toBe(true);
    expect(screen.getByText('https://h/a.git@main')).toBeTruthy();
    rerender(<Chat {...props({ repo: { url: 'https://h/a.git', commit: 'abcdef1234' } })} />);
    expect(screen.getByText('https://h/a.git@abcdef1')).toBeTruthy();
  });
  it.each(['https://x:ghp_segredo@github.com/a/b.git', 'ssh://git:ghp_segredo@host/a.git'])('credencial na URL é recusada aqui e não chega à conversa: %s', async (url) => {
    show();
    await attach(url);
    expect(screen.getByText(/não pode ter credencial embutida/)).toBeTruthy();
    await userEvent.type(box(), 'leia{Enter}');
    expect(JSON.stringify(c.send.mock.calls)).not.toContain('ghp_segredo');
  });
  it('ssh com só o usuário é aceito', async () => {
    show();
    await attach('ssh://git@host/a.git');
    expect(screen.getByText('ssh://git@host/a.git')).toBeTruthy();
  });
});
