import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { QuotaNotice, quotaText } from './QuotaNotice';

const resetAt = '2026-12-30T00:00:00.000Z';
const now = new Date('2026-12-29T15:00:00Z');
const at = new Date(resetAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const text = (used: number, when = now) => quotaText({ limit: 1000, used, resetAt }, when);

describe('aviso do limite do dia', () => {
  afterEach(() => vi.useRealTimers());

  it('só fala a partir de 80%, e diz a hora local em que volta', () => {
    expect(text(799)).toBeNull();
    expect(text(809)).toBe(`Você já usou 80% do limite de hoje. Ele volta às ${at}.`);
    expect(text(999)).toBe(`Você já usou 99% do limite de hoje. Ele volta às ${at}.`);
    for (const used of [1000, 5000]) expect(text(used)).toBe(`Você atingiu o limite de hoje. Ele volta às ${at}.`);
    expect(text(5000, new Date(resetAt))).toBeNull();
    expect(quotaText(undefined, now)).toBeNull();
  });

  it('some sozinho quando o limite volta, com a página aberta', () => {
    vi.useFakeTimers({ now: new Date('2026-12-29T23:59:00Z') });
    render(<QuotaNotice quota={{ limit: 1000, used: 1000, resetAt }} />);
    expect(screen.getByRole('status').textContent).toMatch(/^Você atingiu/);
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
