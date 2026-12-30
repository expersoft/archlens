import { useState, type ReactNode } from 'react';
import type { Impact, ViewData } from '../api';

export interface RemoveCardProps {
  name: string;
  /** A business unit: who is in it stays, without one. */
  unit: boolean;
  action: 'remove' | 'retired';
  /** Created in this draft: nothing to retire. */
  fresh: boolean;
  /** Null: on its way. */
  impact: Impact | null;
  /** The view on screen, when there is one. */
  viewData: ViewData | null;
  busy: boolean; wait?: string; error: string | null;
  onRemove(): void; onRetire(): void; onCancel(): void;
}

const plural = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** The view may draw it lifted to the ones around, joined with others, as a step of a derived one, or as a box inside another. */
function shows(v: ViewData, r: Impact['relationships'][number]): boolean {
  const pair = (a?: string, b?: string) => (a === r.from && b === r.to) || (a === r.to && b === r.from);
  const inside = r.type === 'composition' || r.type === 'aggregation';
  if (inside && (v.nodes[r.to]?.nestedIn === r.from || v.nodes[r.from]?.nestedIn === r.to)) return true;
  return v.edges.some((e) => {
    const of = v.stands?.[e.id];
    if (e.id === r.id || of?.rels.includes(r.id)) return true;
    if (!of?.via.length) return false;
    const path = [e.from, ...of.via, e.to];
    return path.some((id, i) => i > 0 && pair(path[i - 1], id));
  });
}

/** What goes along with it, before the person says yes. */
export function RemoveCard({ name, unit, action, fresh, impact, viewData, busy, wait, error, onRemove, onRetire, onCancel }: RemoveCardProps) {
  const [open, setOpen] = useState<string | null>(null);
  const retire = action === 'retired';
  const lists: Record<string, string[]> = {};
  const count = (key: string, label: string, names: string[]) => {
    lists[key] = names;
    return <button type="button" className="linkish" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>{label}</button>;
  };
  const said: [string, ReactNode][] = [];
  if (impact && !impact.refused) {
    const { elements, relationships: rels, members, views } = impact;
    const of = unit ? 'dela' : 'dele';
    if (retire) said.push(['stay', `O registro e as relações ficam. ${unit ? 'Ela' : 'Ele'} deixa de aparecer nas visões comuns.`]);
    const hidden = viewData ? rels.filter((r) => !shows(viewData, r)).length : 0;
    if (!retire && (elements.length || rels.length)) {
      said.push(['along', (
        <>
          {elements.length + rels.length === 1 ? 'Some' : 'Somem'} junto{' '}
          {elements.length > 0 && <>{count('elements', plural(elements.length, 'elemento', 'elementos'), elements.map((e) => e.name))} dentro {of}</>}
          {elements.length > 0 && rels.length > 0 && ' e '}
          {rels.length > 0 && count('rels', plural(rels.length, 'relação', 'relações'), rels.map((r) => `${r.fromName} → ${r.toName}`))}
          {hidden > 0 && (rels.length === 1 ? ', que não aparece nesta visão' : `, ${hidden} delas não ${hidden === 1 ? 'aparece' : 'aparecem'} nesta visão`)}.
        </>
      )]);
    }
    if (members.length) said.push(['members', <>{count('members', plural(members.length, 'elemento', 'elementos'), members.map((m) => m.name))} {members.length === 1 ? 'fica' : 'ficam'} sem unidade.</>]);
    const over = views.filter((v) => v.action === 'remove'), other = views.filter((v) => v.action !== 'remove');
    const saved = (n: number) => plural(n, 'visão salva', 'visões salvas');
    const ends = `${over.length === 1 ? 'deixa' : 'deixam'} de existir: ${over.map((v) => v.title).join(', ')}.`;
    if (other.length) {
      const one = other.length === 1;
      const what = retire ? `${one ? 'deixa' : 'deixam'} de mostrá-l${unit ? 'a' : 'o'}` : one ? 'muda' : 'mudam';
      said.push(['views', <>{count('views', saved(other.length), other.map((v) => v.title))} {what}{over.length ? `; ${over.length} ${ends}` : '.'}</>]);
    } else if (over.length) said.push(['views', `${saved(over.length)} ${ends}`]);
    if (!said.length) said.push(['none', 'Nada mais muda.']);
  }
  const verb = retire ? 'Aposentar' : 'Excluir';
  const stop = busy || !!wait;
  return (
    <>
      <h3>{verb} {name}?</h3>
      {impact ? (
        <div data-testid="impact" className="card-impact">
          {said.map(([key, s]) => <p key={key}>{s}</p>)}
          {open && lists[open] && <ul>{lists[open].map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </div>
      ) : !error && <p className="card-note" role="status">{retire ? 'Vendo o que muda…' : 'Vendo o que some junto…'}</p>}
      {(impact?.refused ?? error) && <p className="card-err" role="alert">{impact?.refused ?? error}</p>}
      {wait && <p className="card-note" role="status">{wait}</p>}
      <div className="card-acts">
        <button type="button" data-autofocus onClick={onCancel}>Cancelar</button>
        {!retire && !fresh && <button type="button" disabled={stop} onClick={onRetire}>Aposentar no lugar</button>}
        {!impact?.refused && <button type="button" className={retire ? 'primary' : 'danger'} disabled={stop || !impact} onClick={onRemove}>{busy ? 'Guardando…' : verb}</button>}
      </div>
    </>
  );
}
