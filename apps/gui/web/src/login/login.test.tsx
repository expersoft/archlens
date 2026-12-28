// Entrar, sair, sessão vencida e o que cada base deixa fazer. O servidor é falso; `api.ts` é o de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./go', () => ({ go: vi.fn(), reload: vi.fn() }));

import { App } from '../App';
import { save, setDraftOwner } from '../plan/draftStore';
import * as nav from './go';
import { LoginGate } from './LoginGate';

type Reply = { status?: number; body: unknown };
const ANA = { id: 'ana', name: 'Ana Lima', email: 'ana@x.test', groups: ['ea'] };
const base = (id: string, can: string[]) => ({ id, name: `Base ${id}`, ok: true, can });
const ALL = ['ver', 'perguntar', 'planejar', 'aplicar'];
const LOST: Reply = { status: 401, body: { error: 'entre de novo', code: 'E_GUI_LOGIN' } };

let replies: Record<string, Reply>;
let asked: { path: string; method: string }[];
beforeEach(() => {
  asked = [];
  replies = {
    '/auth/me': { body: { login: true, user: ANA } },
    '/auth/logout': { body: { url: 'https://idp.test/sair' } },
    '/api/bases': { body: [base('a', ALL), base('b', ['ver'])] },
    '/api/info': { body: { ask: { enabled: true, provider: 'x', model: 'm', mode: 'tools' }, plan: { enabled: true, maxRounds: 8, timeoutMs: 1000 } } },
    '/api/bases/a/catalog': { body: { id: 'a', name: 'Base a', views: [], elements: [{ id: 'x', name: 'Loja', type: 'application-component', layer: 'application', kind: 'softwareSystem' }] } },
    '/api/bases/b/catalog': { body: { id: 'b', name: 'Base b', views: [], elements: [{ id: 'x', name: 'Loja', type: 'application-component', layer: 'application', kind: 'softwareSystem' }] } },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).split('?')[0];
    asked.push({ path, method: init?.method ?? 'GET' });
    const r = replies[path] ?? { status: 404, body: { error: 'nada' } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }));
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true, writable: true });
  window.history.replaceState(null, '', '/');
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); setDraftOwner(null); });

const open = () => render(<LoginGate>{(user) => <App user={user} />}</LoginGate>);
const home = (id: string) => screen.findByRole('heading', { level: 1, name: `Por onde você quer entender Base ${id}?` });
const back = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

describe('entrar', () => {
  it('sem login no servidor: abre direto, sem nome nem "Sair"', async () => {
    replies['/auth/me'] = { body: { login: false } };
    open();
    await home('a');
    expect(screen.queryByRole('button', { name: 'Sair' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Planejar' })).toBeTruthy();
  });

  it('sem sessão: um link para entrar, sem ir sozinho e sem montar a GUI', async () => {
    replies['/auth/me'] = { body: { login: true, user: null } };
    open();
    const link = await screen.findByRole('link', { name: 'Entrar com o login da empresa' });
    expect(link.getAttribute('href')).toBe('/auth/login');
    expect(nav.go).not.toHaveBeenCalled();
    expect(asked.every((a) => a.path === '/auth/me')).toBe(true);
  });

  it.each([
    ['recusado', 'O login foi recusado pelo provedor da empresa.'],
    ['expirado', 'O login demorou demais ou foi aberto em outra aba. Tente de novo.'],
    ['indisponivel', 'Não consegui falar com o provedor de login. Tente de novo em alguns minutos.'],
    ['invalido', 'O provedor respondeu, mas o login não pôde ser confirmado. Avise quem administra o archlens.'],
  ])('o motivo "%s" vira uma frase e sai do endereço', async (reason, text) => {
    replies['/auth/me'] = { body: { login: true, user: null } };
    window.history.replaceState(null, '', `/?login=${reason}`);
    open();
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(window.location.search).toBe('');
  });

  it('um motivo desconhecido não mostra nada', async () => {
    replies['/auth/me'] = { body: { login: true, user: null } };
    window.history.replaceState(null, '', '/?login=constructor');
    open();
    await screen.findByRole('link', { name: 'Entrar com o login da empresa' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('servidor sem resposta: diz isso e tenta de novo, sem montar a GUI', async () => {
    replies['/auth/me'] = { status: 500, body: { error: 'caiu' } };
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('caiu');
    replies['/auth/me'] = { body: { login: true, user: ANA } };
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await home('a');
  });

  it('o rascunho lido é o da pessoa', async () => {
    const draft = { 'archlens-draft': 1, base: { id: 'a', version: 'v' }, delta: null, plan: null };
    open();
    await home('a');
    save('a', draft, []);
    expect(localStorage.getItem('archlens-gui-draft:ana:a')).toBeTruthy();
    expect(localStorage.getItem('archlens-gui-draft:a')).toBeNull();
  });
});

describe('dentro', () => {
  it('mostra o nome e sai pelo endereço que o servidor devolve', async () => {
    open();
    await home('a');
    expect(screen.getByText('Ana Lima')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sair' }));
    await waitFor(() => expect(nav.go).toHaveBeenCalledWith('https://idp.test/sair'));
    expect(asked.find((a) => a.path === '/auth/logout')?.method).toBe('POST');
    await new Promise((r) => setTimeout(r, 50));
    expect(nav.reload).not.toHaveBeenCalled(); // a própria aba não ouve o que contou às outras
  });

  it('nenhuma base: diz com que conta entrou e os grupos', async () => {
    replies['/api/bases'] = { body: [] };
    open();
    await screen.findByText('Sua conta não tem acesso a nenhuma base.');
    const text = document.body.textContent;
    expect(text).toContain('Ana Lima');
    expect(text).toContain('ana@x.test');
    expect(text).toContain('Grupos reconhecidos: ea');
    expect(screen.getByRole('button', { name: 'Sair' })).toBeTruthy();
  });

  it('nenhuma base e grupos incompletos: diz o que resolve', async () => {
    replies['/api/bases'] = { body: [] };
    replies['/auth/me'] = { body: { login: true, user: { id: 'z', name: 'Zé', groups: [], incomplete: true } } };
    open();
    await screen.findByText('Sua conta não tem acesso a nenhuma base.');
    expect(document.body.textContent).toContain('Grupos reconhecidos: nenhum');
    expect(document.body.textContent).toContain('O provedor não enviou todos os seus grupos. Quem administra pode resolver isso usando papéis de aplicativo.');
  });

  it('grupos incompletos com alguma base: avisa que pode faltar acesso, e o aviso se fecha', async () => {
    replies['/auth/me'] = { body: { login: true, user: { ...ANA, groups: [], incomplete: true } } };
    open();
    await home('a');
    expect(screen.getByText(/O provedor não enviou todos os seus grupos/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Fechar o aviso' }));
    expect(screen.queryByText(/O provedor não enviou todos os seus grupos/)).toBeNull();
  });

  it('cada base mostra só o que a pessoa pode fazer nela', async () => {
    open();
    await home('a');
    expect(screen.getByRole('button', { name: 'Planejar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Perguntar' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Conversa e histórico' }));
    expect(screen.getByRole('textbox', { name: 'Pergunta' })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Base' }), 'b');
    await home('b');
    expect(screen.queryByRole('button', { name: 'Planejar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Perguntar' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Pergunta' })).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Buscar' }).getAttribute('placeholder')).toBe('Buscar elemento pelo nome (Ctrl+K)');
  });
});

describe('sessão vencida', () => {
  const lose = async () => {
    open();
    await home('a');
    await userEvent.click(screen.getByRole('button', { name: 'Conversa e histórico' }));
    for (const p of ['/api/bases/a/ask', '/api/bases/a/find']) replies[p] = LOST;
    await userEvent.type(screen.getByRole('textbox', { name: 'Pergunta' }), 'o que mudou?{Enter}'); // em fluxo
    await screen.findByText('Sua sessão venceu.');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar' }), 'loja{Enter}'); // comum
    await userEvent.type(screen.getByRole('textbox', { name: 'Pergunta' }), 'meu texto');
  };
  const text = () => (screen.getByRole('textbox', { name: 'Pergunta' }) as HTMLTextAreaElement).value;

  it('um só aviso; o login abre em outra aba e o que foi escrito continua', async () => {
    await lose();
    expect(screen.getAllByText('Sua sessão venceu.')).toHaveLength(1);
    const link = screen.getByRole('link', { name: 'Entrar de novo' });
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['/auth/login', '_blank']);
    expect(text()).toBe('meu texto');
    await back(); // a mesma pessoa entrou na outra aba
    await waitFor(() => expect(screen.queryByText('Sua sessão venceu.')).toBeNull());
    expect(text()).toBe('meu texto');
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it('o rascunho que a sessão vencida não deixou abrir abre quando a pessoa entra de novo', async () => {
    const draft = { 'archlens-draft': 1, base: { id: 'a', version: 'v' }, delta: null, plan: null };
    setDraftOwner('ana');
    save('a', draft, []);
    replies['/api/bases/a/plan/open'] = LOST;
    open();
    await home('a');
    await userEvent.click(screen.getByRole('button', { name: 'Planejar' }));
    await screen.findByText('Sua sessão venceu.');
    await screen.findByText(/o rascunho continua guardado/);
    expect(document.body.textContent).not.toMatch(/descarte-o/);
    replies['/api/bases/a/plan/open'] = { body: { draft } };
    await back();
    await waitFor(() => expect(screen.queryByText(/o rascunho continua guardado/)).toBeNull());
    expect(asked.filter((a) => a.path === '/api/bases/a/plan/open')).toHaveLength(2);
  });

  it('sair numa aba tira a outra do que mostrava; entrar de novo numa tira o aviso da outra', async () => {
    await lose();
    const other = new BroadcastChannel('archlens-login');
    other.postMessage({ user: 'ana' });
    await waitFor(() => expect(screen.queryByText('Sua sessão venceu.')).toBeNull());
    expect(nav.reload).not.toHaveBeenCalled();
    other.postMessage({ user: null });
    await waitFor(() => expect(nav.reload).toHaveBeenCalledTimes(1));
    other.close();
  });

  it('voltar sem ter entrado mantém o aviso', async () => {
    await lose();
    replies['/auth/me'] = { body: { login: true, user: null } };
    await back();
    expect(screen.getByText('Sua sessão venceu.')).toBeTruthy();
  });

  it('outra pessoa entrou neste navegador: a tela recomeça', async () => {
    open();
    await home('a');
    replies['/auth/me'] = { body: { login: true, user: { ...ANA, id: 'bia', name: 'Bia' } } };
    await back();
    await waitFor(() => expect(nav.reload).toHaveBeenCalled());
  });
});
