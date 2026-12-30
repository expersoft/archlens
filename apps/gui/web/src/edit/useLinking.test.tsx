import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), planLink: vi.fn() }));
import * as api from '../api';
import type { DraftSession } from '../draft/session';
import { useLinking, type LinkingProps } from './useLinking';

const el = (id: string, over: Partial<api.ElementEntry> = {}): api.ElementEntry => ({ id, name: id.toUpperCase(), type: 'application-component', layer: 'application', ...over });
const catalog = (...elements: api.ElementEntry[]) => ({ id: 'b', name: 'B', views: [], elements }) as api.Catalog;
const choice: api.LinkChoice = { phrase: 'usa', type: 'serving', from: 'b', to: 'a', sentence: 'B serve A.', impact: '' };
const state = { rev: 1, draft: null };
const session = { base: 'b', get: () => state, subscribe: () => () => {}, edit: vi.fn() } as unknown as DraftSession;
let linking: ReturnType<typeof useLinking>;
let props: LinkingProps;
function Host(p: LinkingProps) {
  linking = useLinking(p);
  return <>{linking.strip}{linking.card(null, null)}</>;
}
const pick = vi.fn(), say = vi.fn();
let again: (p: Partial<LinkingProps>) => Promise<void>;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(api.planLink).mockResolvedValue({ from: { id: 'a', name: 'A', type: 't' }, to: { id: 'b', name: 'B', type: 't' }, phrases: [choice], more: [choice], now: [], inside: null });
  props = {
    sel: { pick, select: vi.fn(), now: { current: { selected: 'a' } }, frame: { current: null } } as unknown as LinkingProps['sel'],
    session, source: { showing: 'draft', stamp: 's', find: vi.fn() } as unknown as LinkingProps['source'], toDraft: async () => {}, catalog: catalog(el('a'), el('b')), list: [],
    step: undefined, drawn: false, home: true, presenting: false, covered: false, lock: false, leave: () => true, onDirty: vi.fn(), say, onUncover: vi.fn(),
  };
  const r = render(<Host {...props} />);
  again = async (p) => { props = { ...props, ...p }; await act(async () => { r.rerender(<Host {...props} />); }); };
  await act(async () => { linking.begin('a'); });
});

describe('ligar, enquanto o resto muda', () => {
  it('a origem sai do rascunho: encerra e diz', async () => {
    expect(screen.getByRole('region', { name: 'Ligar' })).toBeTruthy();
    await again({ catalog: catalog(el('a', { change: '−' }), el('b')) });
    expect(linking.at).toBeNull();
    expect(pick).toHaveBeenLastCalledWith(null);
    expect(say).toHaveBeenCalledWith('A ligação não continuou: a origem saiu do rascunho.');
  });

  it('o destino sai: volta a escolher, com o motivo', async () => {
    await act(async () => { linking.pick('b'); });
    expect(screen.getByRole('dialog', { name: 'Ligar A a B' })).toBeTruthy();
    await again({ catalog: catalog(el('a')) });
    expect(linking.at).toEqual({ from: 'a', to: null });
    expect(screen.getByRole('alert').textContent).toBe('Esse elemento não está mais no rascunho.');
  });

  it('a origem recém-criada pode chegar só no catálogo seguinte', async () => {
    await act(async () => { linking.begin('novo'); });
    expect(linking.at?.from).toBe('novo');
    await again({ catalog: catalog(el('a'), el('novo')) });
    expect(linking.at?.from).toBe('novo');
  });

  it('o chat respondendo: o cartão fica, e espera com o motivo', async () => {
    await act(async () => { linking.pick('b'); });
    await again({ lock: 'chat' });
    expect(screen.getByRole('status').textContent).toMatch(/chat/i);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ligar' }).disabled).toBe(true);
  });

  it('quem cobria o diagrama abre espaço; apresentando, some de vista e o diagrama volta ao normal', async () => {
    await act(async () => { linking.end(); });
    await again({ covered: true });
    await act(async () => { linking.begin('a'); });
    expect(props.onUncover).toHaveBeenCalledTimes(1);
    await again({ presenting: true });
    expect(pick).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('region', { name: 'Ligar' })).toBeNull();
  });
});
