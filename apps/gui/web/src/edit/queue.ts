// The names typed one after another in the tree: one request at a time, without holding the keyboard.
import type { Held, OtherElement, PaletteType } from '../api';
import type { DraftSession } from '../draft/session';
import type { Offer } from './places';

export const PASTE_MAX = 50;

/** The mark of a list, which comes apart from the name by a space or, from a word processor, a tab. */
const MARK = /^\s*[-*•–·▪●◦](?:\s+|$)/;
/** One name per line: no bullets, the first cell that has something, blanks out. */
export const namesOf = (text: string): string[] =>
  text.split(/\r?\n/).map((line) => (line.replace(MARK, '').split('\t').find((cell) => cell.trim()) ?? '').trim()).filter(Boolean);

export interface Waiting { names: string[]; offer: Offer; type: PaletteType; /** They are others, as the person said. */ distinct?: true }
/** `at`: where its row goes. */
export interface Created { id: string; name: string; at: string }
export interface QueueState {
  /** The one under way comes first. */
  waiting: Waiting[];
  /** `key`: two may have the same name, for two places. */
  held: (Held & { ask: Waiting; key: number })[];
  /** Those with the same name and another type, of the last answer. */
  also: OtherElement[];
  /** With names, it can be tried again. */
  error: { text: string; names: string[] } | null;
  created: Created[];
}
export interface CreateQueue {
  get(): QueueState;
  subscribe(fn: () => void): () => void;
  /** False: too many, and nothing is created. */
  add(names: string[], offer: Offer, type: PaletteType): boolean;
  /** It is another one: asks again for it, as said. */
  insist(key: number): void;
  /** What went wrong is asked for again. */
  retry(): void;
  /** Those created that are already seen elsewhere. */
  settle(ids: string[]): void;
  /** One of those held; without a key, the error. */
  dismiss(key?: number): void;
  close(): void;
}

const alike = (a: Waiting, b: Waiting) =>
  a.type.type === b.type.type && String(a.type.tags ?? '') === String(b.type.tags ?? '') && a.distinct === b.distinct && a.offer.at === b.offer.at && a.offer.place.parent === b.offer.place.parent && a.offer.place.group === b.offer.place.group;

export function createQueue(session: DraftSession): CreateQueue {
  let state: QueueState = { waiting: [], held: [], also: [], error: null, created: [] };
  /** What `error` has the names of. */
  let failed: Waiting[] = [];
  let busy = false, closed = false, last = 0;
  const heard = new Set<() => void>();
  const set = (p: Partial<QueueState>) => { state = { ...state, ...p }; for (const fn of [...heard]) fn(); };
  const stop = (text: string, list: Waiting[]) => { failed = [...failed, ...list]; set({ waiting: [], error: { text, names: failed.flatMap((w) => w.names) } }); };

  async function pump(): Promise<void> {
    if (busy || closed || !state.waiting.length || session.get().lock) return;
    busy = true;
    let [first, ...rest] = state.waiting;
    while (rest.length && alike(first, rest[0]) && first.names.length + rest[0].names.length <= PASTE_MAX) {
      first = { ...first, names: [...first.names, ...rest[0].names] };
      rest = rest.slice(1);
    }
    set({ waiting: [first, ...rest] });
    const { offer, type, names, distinct } = first;
    const r = await session.edit({ op: 'create', names, type: type.type, ...(type.tags ? { tags: type.tags } : {}), ...offer.place, ...(distinct ? { distinct } : {}) });
    busy = false;
    if (closed) return;
    const later = state.waiting.slice(1);
    if (!r.ok) { stop(r.error, [first, ...later]); return; }
    const held = r.held ?? [], taken = [...names];
    for (const h of [...held].reverse()) { const i = taken.lastIndexOf(h.name); if (i >= 0) taken.splice(i, 1); } // of two alike in a list, the first goes in
    set({
      waiting: later, also: r.also ?? [], held: [...state.held, ...held.map((h) => ({ ...h, ask: first, key: ++last }))],
      created: [...state.created, ...(r.created ?? []).map((id, i) => ({ id, name: taken[i] ?? id, at: offer.at }))],
    });
    void pump();
  }
  // never inside of what the session is telling its listeners
  const soon = () => queueMicrotask(() => { void pump(); });
  const leave = session.subscribe(() => { if (state.waiting.length && !busy) soon(); });

  session.onCalledOff(() => { if (!closed && !busy && state.waiting.length) stop('O rascunho foi descartado.', state.waiting); });

  return {
    get: () => state,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    add(names, offer, type) {
      if (closed || !names.length) return !closed;
      if (names.length > PASTE_MAX) { set({ error: { text: `No máximo ${PASTE_MAX} por vez; há ${names.length}.`, names: failed.flatMap((w) => w.names) } }); return false; }
      set({ waiting: [...state.waiting, { names, offer, type }], error: failed.length ? state.error : null });
      soon();
      return true;
    },
    insist(key) {
      const h = state.held.find((x) => x.key === key);
      if (!h || closed) return;
      set({ held: state.held.filter((x) => x !== h), waiting: [...state.waiting, { ...h.ask, names: [h.name], distinct: true }] });
      soon();
    },
    retry() {
      const again = failed;
      failed = [];
      set({ error: null, waiting: [...state.waiting, ...again] });
      soon();
    },
    settle(ids) { set({ created: state.created.filter((x) => !ids.includes(x.id)) }); },
    dismiss(key) {
      if (key !== undefined) { set({ held: state.held.filter((h) => h.key !== key) }); return; }
      failed = [];
      set({ error: null });
    },
    close() {
      if (closed) return;
      closed = true;
      leave();
      const left = busy ? state.waiting.slice(1) : state.waiting;
      if (left.length) stop('Não entraram, porque a base foi trocada.', left);
    },
  };
}
