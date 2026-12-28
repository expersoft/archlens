// The room a grouping frame needs, in both notations.
import type { LayoutOptions } from 'elkjs';
import type { LaidView, Point } from './types.ts';

/** Width of a grouping frame's chip (C4 chip has two lines, ArchiMate is compact; a preview mark adds room). */
export function frameChipWidth(name: string, compact: boolean, change = false): number {
  return Math.ceil(Math.max(compact ? 120 : 170, name.length * 17 * 0.58 + 52)) + (change ? 30 : 0);
}
/** ELK options that keep a frame at least as wide as its chip (14px margin each side). */
export const frameMin = (name: string, compact: boolean, change = false): LayoutOptions => ({
  'elk.nodeSize.constraints': 'MINIMUM_SIZE',
  'elk.nodeSize.minimum': `(${frameChipWidth(name, compact, change) + 28}, ${compact ? 100 : 124})`,
});

/** Frames keep a margin of at least FRAME_MARGIN units from the left/right canvas edges. */
const FRAME_MARGIN = 16;
export function frameMargin(laid: LaidView): LaidView {
  const fr = laid.frames ?? [];
  if (!fr.length) return laid;
  const dx = Math.max(0, FRAME_MARGIN - Math.min(...fr.map(q => q.x)));
  const width = Math.ceil(Math.max(laid.width + dx, Math.max(...fr.map(q => q.x + q.w)) + dx + FRAME_MARGIN));
  if (!dx && width === laid.width) return laid;
  const mv = <T extends Point>(o: T): T => ({ ...o, x: o.x + dx });
  const pt = (p: Point) => ({ ...p, x: p.x + dx });
  const bands = (laid.bands ?? []).map((b, i, all) => {
    if (b.vertical) {
      const x = i ? b.x + dx : 0;
      return { ...b, x, width: (i < all.length - 1 ? b.x + b.width + dx : width) - x };
    }
    return { ...b, x: 0, width };
  });
  return {
    ...laid, width, bands,
    nodes: laid.nodes.map(mv), boundaries: (laid.boundaries ?? []).map(mv), frames: fr.map(mv),
    edges: laid.edges.map(e => ({ ...e, points: e.points.map(pt), labelBox: e.labelBox ? mv(e.labelBox) : e.labelBox })),
  };
}
