import type { Catalog, ViewSpec } from './api';
import { groupViews, type ViewRow } from './viewGroups';

export interface ViewsTabProps {
  catalog: Catalog;
  /** Título da visão aberta (marca a linha ativa). */
  activeTitle?: string;
  onOpenView: (spec: ViewSpec, title: string) => void;
}

export function ViewsTab({ catalog, activeTitle, onOpenView }: ViewsTabProps) {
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

  return (
    <div className="explorer">
      {catalog.views.length === 0 && <p className="muted">Esta base não tem visões.</p>}
      {group('C4', c4Order(groups.c4))}
      {group('ArchiMate', savedFirst(groups.archimate))}
    </div>
  );
}
