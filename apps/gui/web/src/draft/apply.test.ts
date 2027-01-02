import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planOpen: vi.fn(), planTurn: vi.fn(), planApplyStream: vi.fn(), planRefresh: vi.fn() }));

import * as api from '../api';
import { load, save } from '../plan/draftStore';
import { createApplying, type Applying } from './apply';
import { createConversation } from './conversation';
import { createDraftSession, type DraftSession } from './session';

const planApply = vi.mocked(api.planApplyStream);
const planRefresh = vi.mocked(api.planRefresh);
const planOpen = vi.mocked(api.planOpen);
const planTurn = vi.mocked(api.planTurn);
const draft = (n = 0): api.Draft => ({ 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: { x: n }, plan: { ops: n } });
const RESULT = {
  entry: { id: 'r1', summary: '+1', added: ['pag'], changed: [], removed: [] }, doc: 'ARCHITECTURE.md', behind: [], preserved: ['x.md'], notesDraftNeeded: true,
  build: { available: true, problems: 0, results: [] },
} as unknown as api.PlanApplyResult;
const written: api.ApplyEvent[] = [{ type: 'step', step: 'check', state: 'done' }, { type: 'step', step: 'write', state: 'start' }, { type: 'step', step: 'write', state: 'done' }];
const stream = (...events: api.ApplyEvent[]) => planApply.mockImplementation(async (_b, _d, _c, on) => { events.forEach(on); });
const GO = { opsHash: 'h1', count: 2 };

let session: DraftSession, applying: Applying;
const applied = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  save('b', draft(1), [{ id: 1, role: 'user', text: 'oi' }]);
  session = createDraftSession('b');
  applying = createApplying(session, createConversation(session), { applied });
  planTurn.mockResolvedValue(undefined);
});
afterEach(() => { session.close(); });
const said = () => session.get().chat.map((m) => m.warning ?? m.error ?? m.text);

describe('Aplicar', () => {
  it('grava o plano confirmado, descarta o rascunho uma vez e só então avisa; as notas vêm no Fechar', async () => {
    stream(...written, { type: 'result', ...RESULT });
    const commit = vi.spyOn(session, 'commit');
    applied.mockImplementation(() => { expect(load('b')?.draft).toBeNull(); });
    applying.start();
    const p = applying.apply(GO);
    expect(applying.get()).toMatchObject({ open: true, busy: true });
    expect(session.get().lock).toBe('save');
    await p;
    expect(planApply.mock.calls[0].slice(0, 3)).toEqual(['b', draft(1), 'h1']);
    expect(commit.mock.calls.filter(([d]) => d === null)).toHaveLength(1);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(said()).toEqual(['oi', 'Plano aplicado: base gravada e ARCHITECTURE.md regenerado.', 'Texto do nó removido guardado em x.md.', expect.stringMatching(/sem problemas/)]);
    expect(applying.get()).toMatchObject({ open: true, busy: false, run: { kind: 'apply', phase: 'done', count: 2 } });
    expect(planTurn).not.toHaveBeenCalled();
    applying.close();
    expect(planTurn.mock.calls[0][1]).toMatchObject({ applied: { summary: '+1', added: ['pag'] } });
    expect(applying.get()).toMatchObject({ open: false, run: null });
  });

  it('não começa durante uma rodada, nem sem rascunho', async () => {
    const free = session.hold('chat')!;
    await applying.apply(GO);
    free();
    session.discard();
    await applying.apply(GO);
    expect(planApply).not.toHaveBeenCalled();
  });

  it('interrompido depois de gravar: a janela diz isso, e o rascunho vai', async () => {
    planApply.mockImplementation(async (_b, _d, _c, on) => { written.forEach(on); throw new Error('caiu'); });
    await applying.apply(GO);
    expect(applying.get().run).toMatchObject({ phase: 'failed', failure: { message: 'caiu', written: true } });
    expect(session.get().draft).toBeNull();
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('interrompido antes de gravar: o rascunho fica', async () => {
    stream({ type: 'step', step: 'check', state: 'done' });
    await applying.apply(GO);
    expect(applying.get().run).toMatchObject({ phase: 'failed', failure: { written: false } });
    expect(load('b')?.draft).toEqual(draft(1));
    expect(applied).not.toHaveBeenCalled();
  });

  it.each(['E_STORE_UNCERTAIN', 'E_STORE_BUSY'])('%s: a mensagem inteira, o rascunho fica e Aplicar volta a valer', async (code) => {
    stream({ type: 'step', step: 'check', state: 'done' }, { type: 'step', step: 'write', state: 'start' }, { type: 'error', error: 'Não consegui confirmar.', code, written: false } as api.ApplyEvent);
    applying.start();
    await applying.apply(GO);
    expect(applying.get()).toMatchObject({ open: true, busy: false, run: null, error: 'Não consegui confirmar.', replannable: false });
    expect(load('b')?.draft).toEqual(draft(1));
    expect(applied).not.toHaveBeenCalled();
    stream(...written, { type: 'result', ...RESULT });
    await applying.apply(GO);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('plano que não muda nada: fecha, e o rascunho fica', async () => {
    stream({ type: 'result', ...RESULT, entry: null } as api.ApplyEvent);
    applying.start();
    await applying.apply(GO);
    expect(applying.get()).toMatchObject({ open: false, run: null });
    expect(said().at(-1)).toBe('O plano não muda nada na base; nada foi gravado.');
    expect(session.get().draft).toEqual(draft(1));
  });

  it('o plano mudou: troca o rascunho pelo novo, para revisar', async () => {
    planApply.mockRejectedValue(new api.ApiError('o plano mudou', 'E_GUI_PLAN_CHANGED', 409, { draft: draft(2), screenConflicts: [] }));
    applying.start();
    await applying.apply(GO);
    expect(applying.get()).toMatchObject({ open: false, busy: false, run: null });
    expect(load('b')?.draft).toEqual(draft(2));
    expect(said().at(-1)).toBe('o plano mudou');
  });

  it('a base mudou: volta à confirmação, e Replanejar troca o plano', async () => {
    stream({ type: 'error', error: 'a base mudou', code: 'E_PLAN_STALE', written: false } as api.ApplyEvent);
    applying.start();
    await applying.apply(GO);
    expect(applying.get()).toMatchObject({ open: true, run: null, error: 'a base mudou', replannable: true });
    planOpen.mockResolvedValue({ draft: draft(3) });
    await applying.replan();
    expect(applying.get()).toMatchObject({ open: false, busy: false });
    expect(session.get().draft).toEqual(draft(3));
    expect(said().at(-1)).toMatch(/refeito sobre a base atual/);
  });

  it('sair da base no meio: o que foi gravado tira o rascunho do navegador', async () => {
    let end!: () => void;
    planApply.mockImplementation((_b, _d, _c, on) => new Promise((r) => { end = () => { [...written, { type: 'result', ...RESULT } as api.ApplyEvent].forEach(on); r(); }; }));
    const p = applying.apply(GO);
    session.close();
    end();
    await p;
    expect(load('b')?.draft).toBeNull();
  });
});

describe('atualizar os arquivos salvos', () => {
  const behind = [{ output: 'diagrams', name: 'd.html', revision: 1 }] as api.Behind[];
  it('pela conversa: o aviso sai e fica salvo; fechar não pede as notas', async () => {
    session.note({ text: 'aplicado', behind });
    planRefresh.mockImplementation(async (_b, on) => { on({ type: 'result', doc: null, build: null, behind: [] } as unknown as api.RefreshEvent); });
    await applying.refresh();
    expect(applying.get()).toMatchObject({ open: true, run: { kind: 'refresh', phase: 'done' } });
    expect(session.get().chat.some((m) => m.behind)).toBe(false);
    expect(load('b')?.chat.at(-1)?.text).toBe('Arquivos salvos atualizados.');
    applying.close();
    expect(planTurn).not.toHaveBeenCalled();
  });

  it('que caiu: o aviso continua', async () => {
    session.note({ text: 'aplicado', behind });
    planRefresh.mockResolvedValue(undefined);
    await applying.refresh();
    expect(applying.get().run?.phase).toBe('failed');
    expect(session.get().chat.at(-1)?.behind).toEqual(behind);
    expect(session.get().lock).toBe(false);
  });
});
