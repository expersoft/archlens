// The resolved view, as the queries produce it and the drawing, the answers and the summary read it: what the notations
// share. Only types; each notation has the rest (query-c4.ts, query-archimate.ts), and view-summary.ts has the map.
import type { C4Kind, ElementType, Layer, RelationshipType, Status } from './registry.ts';
import type { Properties } from './model.ts';
import type { ViewSpec } from './formats.ts';
import type { ChangeKind, FieldChange, PendingQuestion } from './preview.ts';

/** A view spec as someone asks for it: resolveView gives it a key, and checks what it uses. */
export type SpecInput = Partial<ViewSpec>;

/** What a preview adds to a node, an edge or a frame (annotateView). */
export interface PreviewMarks { change?: ChangeKind; pending?: PendingQuestion[] }

export interface ViewNodeBase extends PreviewMarks {
  id: string; name: string; type: ElementType; layer: Layer; c4Kind: C4Kind | null;
  technology?: string | null; description?: string | null; tags: string[]; properties: Properties;
  inferred: boolean; status: Status; statusReason?: string | null;
  /** The visible grouping it belongs to. */
  group?: string;
  changeFields?: FieldChange[];
}
export interface ViewEdgeBase extends PreviewMarks {
  id: string; from: string; to: string; type: RelationshipType | 'uses'; label: string; technology: string; status?: Status;
  /** The relationships of the model that this line stands for. */
  relIds: string[];
  /** Deduced through elements that are not shown; `via` has their names. */
  derived?: boolean; via?: string[];
}
export interface Frame extends PreviewMarks { id: string; name: string; description: string; status: Status }

export interface ViewBase {
  key: string; title: string; description: string; layout: ViewSpec['layout'] | null;
  animation: NonNullable<ViewSpec['animation']>; direction: string;
  groups?: Frame[];
  /** With "where": the ids that match it, without the ancestors kept as frames. */
  whereResults?: string[];
  pending?: PreviewMarks['pending'];
}
