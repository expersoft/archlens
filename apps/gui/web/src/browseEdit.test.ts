import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), planElement: vi.fn() }));

import * as api from './api';
import { save } from './plan/draftStore';
import { createDraftSession, type DraftSession } from './draft/session';
import { useBrowseNode } from './browseEdit';

const draft = { 'archlens-draft': 1, base: { id: 'b', version: 'v' }, delta: null, plan: null, note: 'n' };
const card: api.Card = { element: { id: 'a', name: 'Cashback', type: 'application-component', layer: 'application' }, parent: null, children: [], outgoing: {}, incoming: {}, properties: { dono: 'time' } };

let session: DraftSession;
const start = (d: api.Draft | null) => { if (d) save('b', d, []); session = createDraftSession('b'); return session; };
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); });
afterEach(() => { session.close(); vi.restoreAllMocks(); });

describe('useBrowseNode', () => {
  it('com rascunho salvo, o nó vem como o rascunho o deixa', async () => {
    start(draft);
    const el = { card, doc: 'x', docRaw: 'x', docs: true, removed: false };
    vi.mocked(api.planElement).mockResolvedValue(el);
    const { result } = renderHook(() => useBrowseNode(session, 'a'));
    await waitFor(() => expect(result.current.el).toEqual(el));
    expect(api.planElement).toHaveBeenCalledWith('b', draft, 'a');
  });

  it('sem rascunho, el fica null (o Navegar usa o cartão da base)', async () => {
    start(null);
    vi.mocked(api.planElement).mockResolvedValue({ card, doc: null, docRaw: null, docs: true, removed: false });
    const { result } = renderHook(() => useBrowseNode(session, 'a'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.el).toBeNull();
  });

  it('com o Planejar desligado não consulta nada', async () => {
    start(draft);
    const { result } = renderHook(() => useBrowseNode(null, 'a'));
    expect(result.current).toMatchObject({ el: null, error: null });
    expect(api.planElement).not.toHaveBeenCalled();
  });

  it('relê quando o que o rascunho muda, ou a trava, muda; não com a conversa', async () => {
    start(draft);
    vi.mocked(api.planElement).mockResolvedValue({ card, doc: null, docRaw: null, docs: true, removed: false });
    const { result } = renderHook(() => useBrowseNode(session, 'a'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { session.note({ text: 'oi' }); });
    expect(api.planElement).toHaveBeenCalledTimes(1);
    const edited = { ...draft, edits: { a: { doc: 'x' } } };
    act(() => { session.commit(edited, []); });
    expect(result.current.loading).toBe(true);
    expect(result.current.el).not.toBeNull(); // o de antes fica até o novo chegar
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api.planElement).toHaveBeenLastCalledWith('b', edited, 'a');
    act(() => { session.hold('chat'); });
    await waitFor(() => expect(api.planElement).toHaveBeenCalledTimes(3));
  });

  it('erro do servidor vira error', async () => {
    start(draft);
    vi.mocked(api.planElement).mockRejectedValue(new Error('quebrado'));
    const { result } = renderHook(() => useBrowseNode(session, 'a'));
    await waitFor(() => expect(result.current.error).toBe('quebrado'));
    expect(result.current.el).toBeNull();
  });
});
