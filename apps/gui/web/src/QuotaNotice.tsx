// Quanto a pessoa ainda pode usar do modelo hoje: só fala perto do limite. Quem recusa é o servidor.
import { useEffect, useState } from 'react';
import type { Quota } from './api';

const NEAR = 80; // %

/** O aviso, ou nulo quando não há o que dizer. */
export function quotaText(quota: Quota | undefined, now = new Date()): string | null {
  if (!quota || now.getTime() >= Date.parse(quota.resetAt)) return null;
  const pct = Math.floor((quota.used / quota.limit) * 100);
  if (pct < NEAR) return null;
  const back = `Ele volta às ${new Date(quota.resetAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`;
  return pct >= 100 ? `Você atingiu o limite de hoje. ${back}` : `Você já usou ${pct}% do limite de hoje. ${back}`;
}

export function QuotaNotice({ quota }: { quota?: Quota }) {
  const [, turned] = useState(0);
  const resetAt = quota?.resetAt;
  useEffect(() => {
    if (!resetAt) return undefined;
    const timer = setTimeout(() => turned((n) => n + 1), Math.max(0, Date.parse(resetAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [resetAt]);
  const text = quotaText(quota);
  return text && <div className="warn quota-notice" role="status">{text}</div>;
}
