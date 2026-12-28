// ArchiMate: the boxes, the frames and the nesting: what more than one style uses.
import { ELEMENT_TYPES } from '../registry.ts';
import { FONT, wrap } from './text.ts';
import type { ArchimateNode, ArchimateView } from '../query-archimate.ts';
import type { Frame } from '../view-ir.ts';
import type { Layer } from '../registry.ts';
import type { BoxText } from './types.ts';
import type { ElkNode, LayoutOptions } from 'elkjs';

export const AM_W = 210, STRIP = 56, PAD_X = 36, BAND_PAD = 44, COL_GAP = 46;
interface AmBox { w: number; h: number; lines: BoxText; nestW: number }

export function amGroup(n: ArchimateNode): 0 | 1 | 2 {
  if (n.layer === 'motivation' || n.layer === 'implementation' || n.layer === 'other') return 0;
  if (n.aspect === 'composite' || ELEMENT_TYPES[n.type].icon === 'service') return 0;
  if (n.aspect === 'behavior') return 1;
  return 2;
}

export function amNodeBox(n: ArchimateNode): AmBox {
  const name = wrap(n.name, FONT.amName, AM_W - 44, 3);
  // as a nesting box the name is one bold line at the top: 14px margin, room for the change/pending/inferred marks, the
  // icon (44px); bold glyphs measured as in frameChipWidth (0.58 × size)
  const marks = (n.change ? 26 : 0) + (n.pending?.length ? 26 : 0) + (n.inferred ? 26 : 0);
  const nestW = Math.ceil(14 + marks + String(n.name).length * FONT.amName * 0.58 + 44);
  return { w: AM_W, h: Math.max(76, 30 + name.length * 22 + 18), lines: { title: name }, nestW };
}

export interface AmFrame extends Frame { layer: Layer; key: string; members: string[] }
/** ArchiMate frames: one per (grouping × layer) with members on the view, so no frame crosses a band. */
export function amFrames(view: ArchimateView): AmFrame[] {
  const out: AmFrame[] = [];
  for (const layer of view.layers) {
    for (const g of view.groups ?? []) {
      const members = view.nodes.filter(n => !n.nestedIn && n.layer === layer && n.group === g.id).map(n => n.id);
      if (members.length) out.push({ ...g, layer, key: `frame:${g.id}@${layer}`, members });
    }
  }
  return out;
}
export const AM_FRAME_PAD = '[top=60,left=24,bottom=24,right=24]';
const AM_NEST_PAD = '[top=46,left=22,bottom=22,right=22]';

type Kids = Map<string, string[]>;
/** id → ids nested directly in it (view order). */
export function nestedKids(view: ArchimateView): Kids {
  const kids: Kids = new Map();
  for (const n of view.nodes) if (n.nestedIn) { if (!kids.has(n.nestedIn)) kids.set(n.nestedIn, []); kids.get(n.nestedIn)!.push(n.id); }
  return kids;
}

/** Layer a node is placed in: its outermost nesting box's (a nested child stays in its parent's band). */
export function placeLayers(view: ArchimateView): Map<string, Layer> {
  const byId = new Map(view.nodes.map(n => [n.id, n]));
  const top = (n: ArchimateNode): ArchimateNode => (n.nestedIn && byId.has(n.nestedIn) ? top(byId.get(n.nestedIn)!) : n);
  return new Map(view.nodes.map(n => [n.id, top(n).layer]));
}

/** ELK node for `id`: a plain box, or a compound one holding its nested elements (at least a plain box's size). */
export function amElkNode(id: string, boxes: Map<string, AmBox>, kids: Kids, layoutOptions: LayoutOptions = {}): ElkNode {
  const b = boxes.get(id)!;
  if (!kids.has(id)) return { id, width: b.w, height: b.h, layoutOptions };
  return {
    id, children: kids.get(id)!.map(c => amElkNode(c, boxes, kids)),
    layoutOptions: { 'elk.padding': AM_NEST_PAD, 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': `(${Math.max(b.w, b.nestW)}, ${b.h})`, ...layoutOptions },
  };
}
