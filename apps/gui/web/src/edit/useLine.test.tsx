import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planLine: vi.fn() }));
vi.mock('../bridge', async (orig) => ({ ...(await orig<typeof import('../bridge')>()), send: vi.fn() }));
import * as api from '../api';
import { send } from '../bridge';
import type { DraftSession } from '../draft/session';
import type { Step } from '../history';
import { useLine, type LineProps } from './useLine';
import { STALE } from './useNodeEdit';

const planLine = vi.mocked(api.planLine);
const ref = (id: string, from = 'a', to = 'b'): api.LinkRef => ({ id, from, to, type: 'serving' });
const lineOf = (...ids: string[]): api.LineRels => ({ links: { a: { name: 'A', n: 2 }, b: { name: 'B', n: 1 } }, rels: ids.map((id) => ({ ref: ref(id), sentence: `${id}.`, origin: 'base' as const })) });
const edge = (id: string, over: object = {}) => ({ id, from: 'a', to: 'b', type: 'serving', help: { sentence: 'A serve B.' }, ...over });
const stepOf = (html: string, over: object = {}) => ({ view: { html, data: { nodes: {}, edges: [edge('e'), edge('d', { derived: true, to: 'c' }), edge('x')], stands: { e: { rels: ['r1'], via: [] }, d: { rels: ['r1', 'r2'], via: ['b'] } } }, ...over } }) as unknown as Step;
let state: { rev: number; draft: unknown };
let heard: () => void;
const edit = vi.fn(), sync = vi.fn(), toDraft = vi.fn(), say = vi.fn(), before = vi.fn(), leave = vi.fn();
const session = { base: 'k', get: () => state, subscribe: (f: () => void) => { heard = f; return () => {}; }, edit, sync } as unknown as DraftSession;
let line: ReturnType<typeof useLine>, props: LineProps;
function Host(p: LineProps) { line = useLine(p); return <>{line.card}</>; }
let again: (p: Partial<LineProps>) => Promise<void>;
beforeEach(() => {
  vi.resetAllMocks();
  state = { rev: 1, draft: null };
  toDraft.mockResolvedValue(undefined);
  leave.mockReturnValue(true);
  edit.mockResolvedValue({ ok: true });
  planLine.mockResolvedValue(lineOf('r1'));
  props = { sel: { frame: { current: null } }, session, source: { showing: 'base' } as LineProps['source'], toDraft, list: null, step: stepOf('1'), drawn: true, presenting: false, covered: false, lock: false, leave, say, onUncover: vi.fn(), before };
});
function mount(over: Partial<LineProps> = {}) {
  props = { ...props, ...over };
  const r = render(<Host {...props} />);
  again = async (p) => { props = { ...props, ...p }; await act(async () => { r.rerender(<Host {...props} />); }); };
}
const click = (id = 'e') => act(async () => { line.onLine({ id, x: 3, y: 4 }); });
const card = () => screen.queryByRole('dialog', { name: 'Ligação' });
const remove = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Excluir' })); });

describe('a linha clicada', () => {
  it('pergunta pelo que ela representa; excluir passa pelo rascunho, e então fecha', async () => {
    mount();
    await click();
    expect(before).toHaveBeenCalledTimes(1);
    expect(planLine).toHaveBeenCalledWith('k', null, ['r1'], undefined);
    expect(screen.getByText('B fica sem nenhuma ligação.')).toBeTruthy();
    expect(toDraft).not.toHaveBeenCalled();
    await remove();
    expect(toDraft).toHaveBeenCalledTimes(1);
    expect(edit).toHaveBeenCalledWith({ op: 'unlink', rels: [ref('r1')] });
    expect(card()).toBeNull();
  });

  it('a derivada manda também o caminho; sem o que representa, o próprio id', async () => {
    state.draft = { d: 1 };
    mount({ source: { showing: 'draft' } as LineProps['source'] });
    await click('d');
    expect(planLine).toHaveBeenLastCalledWith('k', { d: 1 }, ['r1', 'r2'], ['a', 'b', 'c']);
    await click('x');
    expect(planLine).toHaveBeenLastCalledWith('k', { d: 1 }, ['x'], undefined);
  });

  it('quem só consulta, ou no mapa resumido: só a explicação, sem perguntar ao servidor', async () => {
    mount({ session: null });
    await click();
    expect(card()!.textContent).toContain('A serve B.');
    expect(screen.queryByRole('button', { name: /Excluir/ })).toBeNull();
    await act(async () => { line.close(); });
    await again({ session, step: stepOf('2', { summary: {} }) });
    await click();
    expect(card()).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Como ler/ })).toBeNull();
    expect(planLine).not.toHaveBeenCalled();
  });

  it('o rascunho mudou noutra aba: não exclui, diz, e lê de novo', async () => {
    mount();
    await click();
    sync.mockImplementation(() => { state = { rev: 2, draft: null }; heard(); });
    planLine.mockResolvedValue(lineOf('r1', 'r9'));
    await remove();
    expect(edit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(STALE);
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('a recusa fica no cartão; com ele fechado, é dita', async () => {
    mount();
    await click();
    edit.mockResolvedValueOnce({ ok: false, error: 'não deu' });
    await remove();
    expect(screen.getByRole('alert').textContent).toBe('não deu');
    let answer!: (r: unknown) => void;
    edit.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await remove();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await act(async () => { answer({ ok: false, error: 'tarde' }); });
    expect(say).toHaveBeenCalledWith('tarde');
  });

  it('a leitura falha: diz; clicar de novo tenta outra vez', async () => {
    planLine.mockRejectedValueOnce(new Error('sem rede'));
    mount();
    await click();
    expect(screen.getByRole('alert').textContent).toBe('sem rede');
    expect(card()!.textContent).toContain('A serve B.');
    await click();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Excluir' })).toBeTruthy();
  });

  it('fecha com outra visão, outro clique e Esc; a resposta que chega depois não o reabre', async () => {
    mount();
    await click();
    await again({ step: stepOf('2') });
    expect(card()).toBeNull();
    await click();
    fireEvent.keyDown(card()!, { key: 'Escape' });
    expect(card()).toBeNull();
    let late!: (r: api.LineRels) => void;
    planLine.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    await click();
    await act(async () => { line.onLine(null); });
    await act(async () => { late(lineOf('r1')); });
    expect(card()).toBeNull();
  });

  it('não abre sobre um texto por guardar, nem apresentando, nem para uma linha que a visão não tem', async () => {
    mount();
    leave.mockReturnValueOnce(false);
    await click();
    await click('nada');
    await again({ presenting: true });
    await click();
    expect(card()).toBeNull();
    expect(before).not.toHaveBeenCalled();
  });

  it('o chat respondendo: lê, mas espera para excluir', async () => {
    mount({ lock: 'chat' });
    await click();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Excluir' }).disabled).toBe(true);
  });

  it('por Detalhes, sem diagrama: tudo o que liga os dois', async () => {
    planLine.mockResolvedValue(lineOf('r1', 'r2'));
    mount({ drawn: false, step: undefined });
    await act(async () => { line.open({ between: ['a', 'b'], sentence: 'A serve B.' }); });
    expect(planLine).toHaveBeenCalledWith('k', null, [], ['a', 'b']);
    expect(screen.getByRole('heading').textContent).toBe('O que liga os dois');
    expect(screen.queryByRole('button', { name: /Como ler/ })).toBeNull();
  });

  it('a exclusão feita na tela se desfaz daqui; a do chat, não', async () => {
    const got = lineOf('r1');
    got.rels[0].leaving = true;
    planLine.mockResolvedValue(got);
    mount({ list: [{ sign: '−', kind: 'relationship', id: 'r1', name: '', type: 'serving', origin: 'tela', fields: [], link: ref('r1') } as api.PreviewChange] });
    await click();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Desfazer a exclusão' })); });
    expect(edit).toHaveBeenCalledWith({ op: 'undo-link', rel: ref('r1') });
    await again({ list: [] });
    await click();
    expect(screen.queryByRole('button', { name: 'Desfazer a exclusão' })).toBeNull();
  });

  it('"Como ler" abre o glossário no tipo da linha', async () => {
    mount();
    await click();
    fireEvent.click(screen.getByRole('button', { name: 'Como ler este tipo de relação?' }));
    expect(send).toHaveBeenCalledWith(null, { type: 'act', act: 'glossary', kind: 'serving' });
    expect(card()).toBeNull();
  });
});
