// What can be created from a node: the palette of the server, in the words of the screen and in the order that fits the place.
import { getPalette, type Catalog, type ElementEntry, type Notation, type Palette, type PaletteType } from '../api';
import { ARCHIMATE_PT, C4_PT, LAYERS } from '../labels';

export interface Place { parent?: string; group?: string }
/** `kind`: the C4 role it takes there. */
export interface Choice { label: string; type: string; layer: string; tags?: string[]; kind: string | null; place: Place }

let asked: Promise<Palette> | null = null;
/** The same for every base: asked once; a failure is not kept. */
export const loadPalette = (base: string): Promise<Palette> => (asked ??= getPalette(base).catch((e: unknown) => { asked = null; throw e; }));

const C4_KIND: Record<string, string> = { person: 'Person', softwareSystem: 'Software System', container: 'Container', component: 'Component' };
const c4Name = (kind: string) => C4_PT[C4_KIND[kind]] ?? kind;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pt = (t: { label: string }) => ARCHIMATE_PT[t.label] ?? t.label;

const choice = (t: PaletteType, label: string, place: Place): Choice => ({ label, type: t.type, layer: t.layer, ...(t.tags ? { tags: t.tags } : {}), kind: t.kind, place });
const insideOf = (p: Palette, kind: 'softwareSystem' | 'container', parent: string) =>
  p.inside[kind].map((t) => choice(t, t.tags?.includes('database') ? 'Banco de dados' : capital(c4Name(t.kind ?? '')), { parent }));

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
  return [['business-actor', 'Pessoa'], ['application-component', 'Sistema']].flatMap(([type, label]) => p.types.filter((t) => t.type === type).map((t) => choice(t, label, place)));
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
