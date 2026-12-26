// A base as someone may have written it, before validateModel: any field may be missing or null. The type of a field is
// what the schema asks for, not what is there: the readers (model.ts, canonical-legacy.ts) check it and report the issue.
import type { DeltaElement, DeltaRelationship, RawChangelogEntry, RawModel, ViewSpec } from './formats.ts';

export type Unchecked<T> = { [K in keyof T]?: T[K] | null };
export type UncheckedElement = Unchecked<DeltaElement>;
export type UncheckedRelationship = Unchecked<DeltaRelationship>;
export interface UncheckedModel {
  archlens?: string | null; name?: string | null; description?: string | null;
  meta?: Record<string, unknown> | null; assumptions?: string[] | null; properties?: RawModel['properties'] | null;
  model?: { elements?: (UncheckedElement | null)[] | null; relationships?: (UncheckedRelationship | null)[] | null } | null;
  views?: ViewSpec[] | null;
  changelog?: (RawChangelogEntry | null)[] | null;
}
