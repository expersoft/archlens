// A view as data, beside its drawing.
import { ELEMENT_TYPES } from '../registry.ts';
import { explainEdge } from '../explain.ts';
import type { ElementType, Layer, Status } from '../registry.ts';
import type { Properties } from '../model.ts';
import type { ChangeKind, FieldChange, PendingQuestion } from '../preview.ts';
import type { Explanation } from '../explain.ts';
import type { LaidNode, LaidView } from '../layout.ts';
import type { MatrixRow } from '../query-archimate.ts';
import type { MapView } from '../view-summary.ts';
import type { EdgeType } from './edges.ts';

export interface ViewDataNode {
  name: string; typeLabel?: string; c4Label: string | null; layer?: Layer; technology: string; description: string; tags: string[]; properties: Properties;
  distance: number | null; role: string | null; isAnchor: boolean; inferred: boolean; status: Status; statusReason: string;
  change: ChangeKind | null; changeFields: FieldChange[]; pending: PendingQuestion[];
  /** The box it is drawn in, and the band of the outermost one. */
  nestedIn: string | null; band?: Layer; whereFrame?: true;
  x: number; y: number; w: number; h: number;
}
export interface ViewDataEdge {
  id: string; from: string; to: string; type: EdgeType; label: string; technology: string; derived: boolean; via: string[];
  step: number | null; change: ChangeKind | null; pending: PendingQuestion[]; help: Explanation;
}
/** What the script of the page and the GUI know of a view, as plain data. */
export interface ViewData {
  key: string; title: string; description: string; notation: LaidView['notation']; animation: LaidView['animation'];
  level: string | null; viewpoint: string | null; anchor: string | null; scope: string | null; mode: string | null;
  width: number; height: number; minFont: number;
  frames: Record<string, { name: string; description: string; status: Status; change: ChangeKind | null; members: string[] }>;
  nodes: Record<string, ViewDataNode>; edges: ViewDataEdge[];
  matrix: MatrixRow[] | null; pending: PendingQuestion[];
  /** Only in the summary map. */
  summary?: MapView['summary'];
}

/** The relationships a line stands for, and the elements a derived one goes through, by id. */
export interface Stands { rels: string[]; via: string[] }
/** What the GUI is told besides: the C4 systems drawn around others, and what each line stands for, by id. The page itself does not carry it. */
export type HostData = ViewData & { boundaries: string[]; stands: Record<string, Stands> };
export const hostData = (v: LaidView): HostData => ({
  ...viewData(v), boundaries: (v.boundaries ?? []).map(b => b.id),
  stands: Object.fromEntries(v.edges.filter(e => e.relIds?.length || e.viaIds?.length).map(e => [e.id, { rels: e.relIds ?? [], via: e.viaIds ?? [] }])),
});

export function viewData(v: LaidView): ViewData {
  // layer of the outermost nesting box: a nested child is shown with that box's band
  const byId = new Map(v.nodes.map(n => [n.id, n]));
  const band = (n: LaidNode): Layer | undefined => (n.nestedIn && byId.has(n.nestedIn) ? band(byId.get(n.nestedIn)!) : n.layer);
  return {
    key: v.key, title: v.title, description: v.description, notation: v.notation, animation: v.animation,
    level: v.level ?? null, viewpoint: v.viewpoint ?? null, anchor: v.anchor ?? null, scope: v.scope ?? null, mode: v.mode ?? null,
    width: Math.ceil(v.width), height: Math.ceil(v.height), minFont: v.minFont,
    frames: Object.fromEntries((v.frames ?? []).map(fr => [fr.id, {
      name: fr.name, description: fr.description ?? '', status: fr.status ?? 'active', change: fr.change ?? null,
      members: v.nodes.filter(n => n.group === fr.id).map(n => n.id),
    }])),
    nodes: Object.fromEntries(v.nodes.map(n => [n.id, {
      name: n.name, typeLabel: ELEMENT_TYPES[n.type as ElementType]?.label, c4Label: n.c4Label ?? null, layer: n.layer,
      technology: n.technology ?? '', description: n.description ?? '', tags: n.tags ?? [], properties: n.properties ?? {},
      distance: n.distance ?? null, role: n.role ?? null, isAnchor: !!n.isAnchor, inferred: !!n.inferred, status: n.status ?? 'active', statusReason: n.statusReason ?? '', change: n.change ?? null, changeFields: n.changeFields ?? [], pending: n.pending ?? [],
      nestedIn: n.nestedIn ?? null, band: band(n), ...(n.whereFrame ? { whereFrame: true } : {}),
      x: n.x, y: n.y, w: n.w, h: n.h,
    }])),
    edges: v.edges.map(e => ({
      id: e.id, from: e.from, to: e.to, type: e.type, label: e.label ?? '', technology: e.technology ?? '', derived: !!e.derived, via: e.via ?? [], step: e.step ?? null, change: e.change ?? null, pending: e.pending ?? [],
      help: explainEdge(e, Object.fromEntries(v.nodes.map(n => [n.id, { name: n.name, type: n.type }])), v.notation),
    })),
    matrix: v.matrix ?? null, pending: v.pending ?? [],
    ...(v.summary ? { summary: v.summary } : {}),
  };
}
