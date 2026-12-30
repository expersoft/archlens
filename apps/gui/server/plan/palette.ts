// What can be created on screen, and what fits inside what: read from the registry of the core.
import { ELEMENT_TYPES, ICONS, inferKind } from '../../../../scripts/lib/index.ts';
import type { C4Kind, ElementType, Layer } from '../../../../scripts/lib/index.ts';

/** `label`: in English, as the registry has it; the screen translates it. `kind`: the C4 role it takes there. `icon`: the symbol the diagram
 * draws, in SVG, in a box of 28 by 20. */
export interface PaletteType { type: ElementType; label: string; layer: Layer; icon: string; tags?: string[]; kind: C4Kind | null }
export interface Palette { types: PaletteType[]; unit: PaletteType; inside: { softwareSystem: PaletteType[]; container: PaletteType[] } }

const COMPONENT = 'application-component' satisfies ElementType;
const entry = (type: ElementType, parent: C4Kind | null = null, tags?: string[]): PaletteType => {
  const { label, layer, icon } = ELEMENT_TYPES[type];
  return { type, label, layer, icon: ICONS[icon] ?? '', ...(tags ? { tags } : {}), kind: inferKind(type, parent ? { type: COMPONENT, kind: parent } : null) };
};

const made: Palette = {
  // the units have a place of their own, and a location is not used as a node
  types: (Object.keys(ELEMENT_TYPES) as ElementType[]).filter(t => ELEMENT_TYPES[t].layer !== 'other').map(t => entry(t)),
  unit: entry('grouping'),
  inside: {
    softwareSystem: [entry(COMPONENT, 'softwareSystem'), entry(COMPONENT, 'softwareSystem', ['database'])],
    container: [entry(COMPONENT, 'container')],
  },
};
export const palette = (): Palette => made;
