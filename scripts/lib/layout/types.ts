// What a drawing is made of: every engine gives back a LaidView, and render/ draws it.
import type { FONT } from './text.ts';
import type { View } from '../query.ts';
import type { MapView } from '../view-summary.ts';
import type { Frame, ViewBase, ViewEdgeBase, ViewNodeBase } from '../view-ir.ts';
import type { C4Boundary, C4Edge, C4Node, C4View } from '../query-c4.ts';
import type { ArchimateEdge, ArchimateNode, ArchimateView, MatrixRow } from '../query-archimate.ts';
import type { Layer } from '../registry.ts';

export interface Point { x: number; y: number }
export interface Box extends Point { w: number; h: number }
/** What a drawing starts from: a resolved view or the summary map. */
export type Drawable = View | MapView;

type Optional<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
/** What `T` adds to `Base`, all optional: only one of the notations has it. */
type Extra<T extends Base, Base> = Partial<Omit<T, keyof Base>>;
/** The text of a box, already broken into lines; ArchiMate boxes only have the title. */
export interface BoxText { title: string[]; meta?: string[]; desc?: string[] }
/** A node with its box. The renderer reads the nodes of every notation through this one type, so what only some have is optional. */
export type LaidNode = Optional<ViewNodeBase, 'type' | 'layer' | 'inferred'> & Extra<C4Node, ViewNodeBase> & Extra<ArchimateNode, ViewNodeBase> & Box & {
  lines: BoxText;
  /** C4: the room of the head of a person and of the top of a cylinder, over the text. */
  headH?: number; topH?: number;
  /** ArchiMate: other nodes are drawn inside it. */
  isParent?: boolean;
};
/** An edge with its route: the corners of a polyline or, with `curve`, the four points of a Bézier. */
export type LaidEdge = Optional<ViewEdgeBase, 'relIds'> & Extra<C4Edge, ViewEdgeBase> & Extra<ArchimateEdge, ViewEdgeBase> & {
  /** Empty when the engine gave no route: the edge is not drawn. */
  points: Point[]; labelBox: Box | null; labelLines: string[]; curve?: true; undirected?: true;
};
export type LaidBoundary = C4Boundary & Box;
/** In ArchiMate a grouping has one frame per layer, each with its own `key`. */
export type LaidFrame = Frame & Box & { key?: string; layer?: Layer };
export interface Band { layer: Layer; label: string; x: number; y: number; width: number; height: number; vertical?: boolean }
export interface LayoutQuality { score: number; textPx: number; crossings: number; through: number; bends: number }
/** A view laid out, ready to draw. As in the nodes, what only one of the notations has is optional. */
export interface LaidView extends ViewBase {
  notation: View['notation']; width: number; height: number; minFont: number; fonts: typeof FONT;
  nodes: LaidNode[]; edges: LaidEdge[]; boundaries: LaidBoundary[]; frames: LaidFrame[]; bands: Band[];
  level?: C4View['level']; scope?: string | null; whereIgnored?: true;
  viewpoint?: ArchimateView['viewpoint']; anchor?: string | null; mode?: ArchimateView['mode'];
  granularity?: ArchimateView['granularity']; nesting?: ArchimateView['nesting'];
  /** Always there in ArchiMate. */
  layers?: Layer[];
  matrix?: MatrixRow[] | null;
  /** Only in the summary map. */
  summary?: MapView['summary'];
  /** Set in the summary map: whether every label fits without hovering. In the others, C4 shows them and ArchiMate does not. */
  edgeLabels?: boolean;
  /** Only in ArchiMate: the style drawn, whether it was chosen here (only then with the score of each style tried), and why it is not the one asked for. */
  layoutStyle?: AmStyle; layoutAuto?: boolean; layoutNote?: string; layoutScores?: Partial<Record<AmStyle, LayoutQuality>>;
  /** Only in the style "bands": boxes per row. */
  columns?: number;
}

export type AmStyle = 'flow' | 'bands' | 'bands-flow';
