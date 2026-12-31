// Creating in the tree: where the row of creation is, what is on its way, and the menus the rows open.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Catalog, Palette } from '../api';
import type { EditItem } from '../ContextMenu';
import { useStore } from '../draft/useStore';
import { entryOf, missingRows, withFolder, type Row, type TreeNode } from '../tree';
import { createAt, type Offer, type RowCreate } from './places';
import type { CreateQueue } from './queue';

/** What the tree needs to edit; without it, it only shows. */
export interface TreeEdit {
  palette: Palette; queue: CreateQueue;
  /** The chat holds the draft. */
  waiting: boolean;
  /** A creation begins: the screen goes to the draft. */
  onBegin(): void;
  /** The last one created is in the catalog. */
  onMade(id: string): void;
  menu(id: string): EditItem[];
  /** The row of an element is pressed: it may be pulled to whoever it links to. */
  onPull?(id: string, e: PointerEvent): void;
  /** What is written in the row of creation and was not asked for. */
  onText(text: string): void;
}

export type Line = { top: number; height: number } & ({ row: Row; i: number } | { making: true; level: number } | { wait: string; id: string; level: number });
export interface RowMenuAt { at: { x: number; y: number }; title: string; items: EditItem[] }
interface Making { offer: Offer; /** The row it began from. */ from: string }

const ABSENT = 'O lugar em que você criava não existe mais.';
/** After so many catalogs without it, who was created is not coming: it was undone. */
const PATIENCE = 2;

export function useRowCreate(edit: TreeEdit | undefined, catalog: Catalog, unit: string, onPlace: (at: string) => void) {
  const queue = useStore(edit?.queue);
  const [making, setMaking] = useState<Making | null>(null);
  const [menu, setMenu] = useState<RowMenuAt | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** What is written in the row, which may leave the screen meanwhile. */
  const text = useRef('');
  /** Which of the types of the place is chosen there. */
  const kind = useRef(0);
  const write = (t: string) => { text.current = t; edit?.onText(t); };
  const palette = edit?.palette ?? null;

  // what was written in another place comes along
  const start = (offer: Offer, from: string) => { kind.current = 0; setNote(null); setMaking({ offer, from }); onPlace(offer.at); edit?.onBegin(); };
  const stop = (why = '') => {
    const left = text.current.trim();
    setNote(why || left && why ? `${why}${left ? ` Ficou por criar: ${left}` : ''}` : null);
    write('');
    setMaking(null);
  };
  /** From a row: at once, or after choosing the folder. */
  const begin = (what: RowCreate, title: string, from: string, at: { x: number; y: number }) => {
    if (!what) return;
    if ('offer' in what) start(what.offer, from);
    else setMenu({ at, title: `Criar em ${title}`, items: what.pick.map(({ folder, offer }) => ({ label: folder.label, run: () => start(offer, from) })) });
  };

  const { parent, group } = making?.offer.place ?? {};
  const there = (id?: string) => { const e = id ? entryOf(catalog, id) : undefined; return !id || (!!e && e.change !== '−' && e.status !== 'retired'); };
  const lost = !!making && (!edit || !there(parent) || !there(group));
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the place that is gone closes it
  useLayoutEffect(() => { if (lost) stop(ABSENT); }, [lost]);

  // who arrived, and who is not coming
  const missed = useRef(new Map<string, number>());
  const looked = useRef<Catalog | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each catalog is looked at once for each creation
  useEffect(() => {
    const created = queue?.created ?? [], another = looked.current !== catalog;
    looked.current = catalog;
    if (!edit || !created.length) return;
    const here = created.filter((x) => entryOf(catalog, x.id));
    const done = here.map((x) => x.id);
    for (const { id } of created) {
      if (done.includes(id)) continue;
      const n = (missed.current.get(id) ?? 0) + (another ? 1 : 0);
      missed.current.set(id, n);
      if (n >= PATIENCE) done.push(id);
    }
    if (!done.length) return;
    for (const id of done) missed.current.delete(id);
    edit.queue.settle(done);
    if (here.length) edit.onMade(here[here.length - 1].id);
  }, [catalog, queue?.created]);

  /** The names on their way, by the row they go under. */
  const coming = useMemo(() => {
    const out = new Map<string, { id: string; name: string }[]>();
    const put = (at: string, id: string, name: string) => { const l = out.get(at); if (l) l.push({ id, name }); else out.set(at, [{ id, name }]); };
    for (const x of queue?.created ?? []) if (!entryOf(catalog, x.id)) put(x.at, x.id, x.name);
    (queue?.waiting ?? []).forEach((w, i) => { w.names.forEach((name, j) => { put(w.offer.at, `${i}/${j}`, name); }); });
    return out;
  }, [queue?.created, queue?.waiting, catalog]);

  const at = making && !lost ? making.offer.at : null;
  return {
    making: at === null ? null : making, text, kind, write, note, menu, begin, stop, closeMenu: () => setMenu(null), openMenu: setMenu, clearNote: () => setNote(null),
    createAt: (row: Row): RowCreate => (palette ? createAt(row, palette, catalog, unit) : null),
    /** The rows the tree does not have, for the button under it. */
    missing: (nodes: TreeNode[]) => (palette ? missingRows(nodes, !unit) : []),
    /** The tree with the folders where something is being created, empty as they may be. */
    place: (nodes: TreeNode[]): TreeNode[] => (palette ? [...new Set([...(at ? [at] : []), ...coming.keys()])].reduce((all, key) => withFolder(all, key, palette), nodes) : nodes),
    /** The rows of the screen, one under the other: the ones of the tree, and what is being created under its place. */
    lines: (rows: Row[], rowHeight: number, extra: boolean): { lines: Line[]; height: number } => {
      const lines: Line[] = [];
      let top = 0;
      const put = (l: { row: Row; i: number } | { making: true; level: number } | { wait: string; id: string; level: number }, height = rowHeight) => { lines.push({ ...l, top, height }); top += height; };
      rows.forEach((row, i) => {
        put({ row, i });
        if (!extra) return;
        if (row.key === at) put({ making: true, level: row.level + 1 }, 3 * rowHeight);
        if (row.key === at || row.open || !row.expandable) for (const x of coming.get(row.key) ?? []) put({ wait: x.name, id: x.id, level: row.level + 1 });
      });
      return { lines, height: top };
    },
  };
}
