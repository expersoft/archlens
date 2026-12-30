// What each row of the tree creates. What fits where comes from the palette of the server; the folders, from the tree.
import type { Catalog, Palette, PaletteType } from '../api';
import { ARCHIMATE_PT } from '../labels';
import { CORE, foldersOf, type FolderDef, type Row } from '../tree';
import { insideName, type Place } from './palette';

export interface Offer { types: PaletteType[]; place: Place; /** Where its row goes, under this key. */ at: string }
/** `offer`: creates here; `pick`: chooses the folder first; null: creates nothing. */
export type RowCreate = { offer: Offer } | { pick: { folder: FolderDef; offer: Offer }[] } | null;

/** Of `folder`, under the row `under`. */
export const offerOf = (folder: FolderDef, under: string, p: Palette, unit?: string | null): Offer => ({
  types: folder.types.flatMap((type) => p.types.filter((t) => t.type === type)), place: unit ? { group: unit } : {}, at: `${under}/${folder.key}`,
});

/** `unit`: the one the tree is cut to. */
export function createAt(row: Row, p: Palette, c: Catalog, unit?: string | null): RowCreate {
  const [root, first, second, ...deeper] = row.key.split('/');
  if (row.status === 'retired' || row.change === '−' || (root === 'units' && second === 'uses')) return null;
  const pick = (folders: FolderDef[], under: string, of?: string | null): RowCreate => {
    const list = folders.map((folder) => ({ folder, offer: offerOf(folder, under, p, of) })).filter((x) => x.offer.types.length);
    return list.length > 1 ? { pick: list } : list.length ? { offer: list[0].offer } : null;
  };
  if (row.kind === 'element') {
    const e = c.elements.find((x) => x.id === row.id);
    const kind = e?.external ? null : e?.kind;
    return e && (kind === 'softwareSystem' || kind === 'container') && p.inside[kind].length ? { offer: { types: p.inside[kind], place: { parent: e.id }, at: row.key } } : null;
  }
  if (row.kind === 'unit') return pick(CORE.flatMap((l) => foldersOf(l, p)), row.key, row.id);
  if (row.key === 'units') return { offer: { types: [p.unit], place: {}, at: 'units' } };
  if (deeper.length || !row.layer) return null;
  if (root === 'layer' && second === undefined) return pick(foldersOf(first, p), row.key, unit);
  const folder = foldersOf(row.layer, p).find((f) => f.key === second);
  return folder ? pick([folder], row.key.slice(0, row.key.lastIndexOf('/')), root === 'units' ? first : unit) : null;
}

/** The name of the type there: inside a system, the one of C4. */
export const typeAt = (type: PaletteType, place: Place) => (place.parent ? insideName(type) : type.type === 'grouping' ? 'Unidade de negócio' : ARCHIMATE_PT[type.label] ?? type.label);

/** "Processo de negócio, na unidade Varejo" */
export function whereText(type: PaletteType, place: Place, c: Catalog): string {
  const nameOf = (id: string) => c.elements.find((e) => e.id === id)?.name ?? id;
  const name = typeAt(type, place);
  if (type.type === 'grouping') return name;
  return place.parent ? `${name}, em ${nameOf(place.parent)}` : place.group ? `${name}, na unidade ${nameOf(place.group)}` : `${name}, sem unidade`;
}
