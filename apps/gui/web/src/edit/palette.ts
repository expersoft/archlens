// What can be created from a node: the palette of the server, in the words of the screen and in the order that fits the place.
import { getPalette, type Catalog, type ElementEntry, type Notation, type Palette, type PaletteType } from '../api';
import { ARCHIMATE_PT, C4_PT, LAYERS } from '../labels';

export interface Place { parent?: string; group?: string }
export type Holder = 'softwareSystem' | 'container';
/** `kind`: the C4 role it takes there. `icon`: in SVG, in a box of 28 by 20. `within`: it goes inside one of these, for the person to say which; `place.parent` is the first guess. */
export interface Choice { label: string; type: string; layer: string; icon: string; tags?: string[]; kind: string | null; place: Place; within?: Holder }

const draw = (d: string) => `<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${d}</g>`;
/** C4 has no symbols of its own, and in it almost all is an application component: these tell its roles apart. */
const C4_ICON: Record<string, string> = {
  person: draw('<circle cx="14" cy="6" r="4"/><path d="M5 18c0-5 4-7 9-7s9 2 9 7"/>'),
  softwareSystem: draw('<rect x="4" y="2" width="20" height="16" rx="2"/>'),
  container: draw('<rect x="3" y="2" width="22" height="16" rx="2" stroke-dasharray="3 2.4"/><rect x="9" y="6.5" width="10" height="7" rx="1"/>'),
  database: draw('<ellipse cx="14" cy="4.5" rx="8" ry="2.7"/><path d="M6 4.5v11c0 1.5 3.6 2.7 8 2.7s8-1.2 8-2.7v-11M6 10c0 1.5 3.6 2.7 8 2.7s8-1.2 8-2.7"/>'),
  component: draw('<rect x="8" y="2" width="16" height="16"/><rect x="4" y="5" width="8" height="3"/><rect x="4" y="11" width="8" height="3"/>'),
};

let asked: Promise<Palette> | null = null;
/** The same for every base: asked once; a failure is not kept. */
export const loadPalette = (base: string): Promise<Palette> => (asked ??= getPalette(base).catch((e: unknown) => { asked = null; throw e; }));

const C4_KIND: Record<string, string> = { person: 'Person', softwareSystem: 'Software System', container: 'Container', component: 'Component' };
const c4Name = (kind: string) => C4_PT[C4_KIND[kind]] ?? kind;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pt = (t: { label: string }) => ARCHIMATE_PT[t.label] ?? t.label;

const choice = (t: PaletteType, label: string, place: Place): Choice => ({ label, type: t.type, layer: t.layer, icon: t.icon, ...(t.tags ? { tags: t.tags } : {}), kind: t.kind, place });
const isDb = (t: PaletteType) => !!t.tags?.includes('database');
const c4Choice = (t: PaletteType, label: string, place: Place): Choice => ({ ...choice(t, label, place), icon: C4_ICON[isDb(t) ? 'database' : t.kind ?? ''] ?? t.icon });
/** Of what goes inside a system or a container. */
export const insideName = (t: PaletteType) => (isDb(t) ? 'Banco de dados' : capital(c4Name(t.kind ?? '')));
const insideOf = (p: Palette, kind: Holder, parent?: string) => p.inside[kind].map((t) => c4Choice(t, insideName(t), parent ? { parent } : {}));
/** The symbol of a type where it goes. */
export const iconAt = (t: PaletteType, place: Place) => (place.parent ? c4Choice(t, '', place).icon : t.icon);
const outside = (p: Palette, place: Place) => [['business-actor', 'Pessoa'], ['application-component', 'Sistema']].flatMap(([type, label]) => p.types.filter((t) => t.type === type).map((t) => c4Choice(t, label, place)));

export const layersOf = (p: Palette): [string, string][] => LAYERS.filter(([layer]) => p.types.some((t) => t.layer === layer));
export const choicesOf = (p: Palette, layer: string, place: Place): Choice[] => p.types.filter((t) => t.layer === layer).map((t) => choice(t, pt(t), place));

/** What "Novo" offers first at `e`, by notation; the first one comes chosen. */
export function choicesAt(p: Palette, e: ElementEntry, notation: Notation, c: Catalog): Choice[] {
  const unit = e.type === 'grouping' ? e.id : e.unit;
  const place: Place = unit ? { group: unit } : {};
  const own = e.external ? null : e.kind;
  const inside = own === 'softwareSystem' || own === 'container' ? insideOf(p, own, e.id) : [];
  if (notation === 'archimate') {
    const all = choicesOf(p, layersOf(p).some(([l]) => l === e.layer) ? e.layer : 'business', place);
    return [...all.filter((x) => x.type === e.type), ...all.filter((x) => x.type !== e.type), ...inside];
  }
  const around = c.elements.find((x) => x.id === e.parent);
  const beside = around && (own === 'container' || own === 'component') && (around.kind === 'softwareSystem' || around.kind === 'container') ? insideOf(p, around.kind, around.id) : [];
  if (inside.length || beside.length) return [...inside, ...beside];
  return outside(p, place);
}

/** Who can hold something: of the house, and staying. */
export const holders = (c: Catalog, kind: Holder): ElementEntry[] => c.elements.filter((e) => e.kind === kind && !e.external && e.change !== '−').sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

/** What "Novo" offers with no node to begin from. `about`: what the open view is of, if anything; what fits in it comes first. */
export function choicesAnywhere(p: Palette, about: ElementEntry | null, notation: Notation, c: Catalog): Choice[] {
  if (notation === 'archimate') return about ? choicesAt(p, about, notation, c) : choicesOf(p, 'business', {});
  const unit = about?.type === 'grouping' ? about.id : about?.unit;
  const around: Partial<Record<Holder, string>> = {};
  for (let e = about ?? undefined; e; e = c.elements.find((x) => x.id === e!.parent)) if (e.kind === 'softwareSystem' || e.kind === 'container') around[e.kind] ??= e.id;
  const of = (kind: Holder) => {
    const all = holders(c, kind), parent = all.find((e) => e.id === around[kind])?.id;
    return { near: !!parent, list: all.length ? insideOf(p, kind, parent).map((x) => ({ ...x, within: kind })) : [] };
  };
  const parts = [of('container'), of('softwareSystem')];
  return [...parts.filter((x) => x.near).flatMap((x) => x.list), ...outside(p, unit ? { group: unit } : {}), ...parts.reverse().filter((x) => !x.near).flatMap((x) => x.list)];
}

/** How it shows in the notation that is not on screen. */
export function otherNotation(x: Choice, notation: Notation): string {
  if (notation === 'archimate') return x.kind ? `No C4, aparece como ${c4Name(x.kind)}.` : 'Não aparece nas visões C4.';
  return `Em ArchiMate, aparece como ${typeName({ types: [] }, x.type)}.`;
}

/** The type in the middle of a sentence. */
export function typeName(p: Pick<Palette, 'types'>, type: string): string {
  const label = p.types.find((t) => t.type === type)?.label ?? type.split('-').map((w) => (w === 'of' ? w : capital(w))).join(' ');
  return (ARCHIMATE_PT[label] ?? type).toLowerCase();
}
