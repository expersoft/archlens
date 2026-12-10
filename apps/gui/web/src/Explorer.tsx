import { useState } from 'react';
import type { Catalog, ElementEntry, ViewSpec } from './api';
import { groupViews, type ViewRow } from './viewGroups';
import { LAYERS, typeHint } from './labels';
import { ChevronDownIcon, ChevronRightIcon } from './icons';

export interface ExplorerProps {
  catalog: Catalog;
  selected: string | null;
  /** Título da visão aberta (marca a linha ativa). */
  activeTitle?: string;
  onOpenView: (spec: ViewSpec, title: string) => void;
  onPick: (id: string) => void;
}

export function Explorer({ catalog, selected, activeTitle, onOpenView, onPick }: ExplorerProps) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const f = filter.trim().toLowerCase();

  const kids: Record<string, ElementEntry[]> = {};
  for (const e of catalog.elements) (kids[e.parent ?? '__root'] ??= []).push(e);

  const row = (e: ElementEntry, toggle: boolean) => (
    <div className={selected === e.id ? 'sel' : ''} data-id={e.id} onClick={() => onPick(e.id)}>
      <span className="tg" onClick={(ev) => { if (!toggle) return; ev.stopPropagation(); setOpen((o) => ({ ...o, [e.id]: !o[e.id] })); }}>
        {toggle && kids[e.id] ? (open[e.id] ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />) : ''}
      </span>
      {e.name}<span className="t">{typeHint(e)}</span>
    </div>
  );
  const node = (e: ElementEntry): JSX.Element => (
    <li key={e.id}>
      {row(e, true)}
      {kids[e.id] && open[e.id] && <ul className="tree">{kids[e.id].map(node)}</ul>}
    </li>
  );

  const viewRow = (r: ViewRow) => (
    <li key={r.key} data-depth={r.depth} style={{ paddingLeft: r.depth * 16 }} className={r.depth ? 'vdepth' : undefined}>
      <button
        type="button"
        className={r.entry.title === activeTitle ? 'on' : undefined}
        aria-current={r.entry.title === activeTitle ? 'page' : undefined}
        onClick={() => onOpenView(r.entry.spec, r.entry.title)}
      >
        {r.layerVar && <span className="vsq" style={{ background: `var(--${r.layerVar})`, borderColor: `var(--${r.layerVar}-s)` }} aria-hidden="true" />}
        <span className="vt">
          <span>{r.title}</span>
          {r.subtitle && <span className="vsub">{r.subtitle}</span>}
        </span>
        {!r.entry.saved && <span className="vsug">Sugerida</span>}
      </button>
    </li>
  );
  const groups = groupViews(catalog.views);
  // C4: a ordem do catálogo, ordenada (estável) pela profundidade, para o recuo descer do Panorama mesmo quando ele é
  // sugerido; ArchiMate: salvas antes das sugeridas.
  const c4Order = (rows: ViewRow[]) => [...rows].sort((a, b) => a.depth - b.depth);
  const savedFirst = (rows: ViewRow[]) => [...rows.filter((r) => r.entry.saved), ...rows.filter((r) => !r.entry.saved)];
  const group = (label: string, rows: ViewRow[]) => rows.length > 0 && (
    <>
      <div className="tag">{label}</div>
      <ul className="views">{rows.map(viewRow)}</ul>
    </>
  );

  const known = new Set(LAYERS.map(([l]) => l));
  const layerOf = (e: ElementEntry) => (known.has(e.layer) ? e.layer : 'other');
  const roots = kids.__root ?? [];
  return (
    <div className="explorer">
      {!f && group('C4', c4Order(groups.c4))}
      {!f && group('ArchiMate', savedFirst(groups.archimate))}
      <input type="search" className="xfilter" aria-label="Filtrar elementos" placeholder="Filtrar…" value={filter} onChange={(ev) => setFilter(ev.target.value)} />
      <div className="xtree">
        {f ? (
          <ul className="tree">
            {catalog.elements.filter((e) => `${e.name} ${e.id}`.toLowerCase().includes(f)).map((e) => <li key={e.id}>{row(e, false)}</li>)}
          </ul>
        ) : LAYERS.filter(([l]) => roots.some((e) => layerOf(e) === l)).map(([l, label]) => (
          <div key={l}>
            <div className="tag">{label}</div>
            <ul className="tree">{roots.filter((e) => layerOf(e) === l).map(node)}</ul>
          </div>
        ))}
      </div>
    </div>
  );
}
