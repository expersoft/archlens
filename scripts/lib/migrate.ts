// 1.x → 2.0: translate with toCanonical, check that the 2.0 model means what the 1.x reader read (elements, kinds,
// parents, groups, relationships), rewrite relationship ids that changed in saved views and record the round. Pure.
import { toCanonical, isEngineRealization, FORMAT } from './canonical.ts';
import { normalizeLegacy, legacyKindOf } from './canonical-legacy.ts';
import { normalizeModel } from './model.ts';
import { validateModel } from './validate.ts';
import { canonicalJson } from './merge.ts';
import type { CanonicalRelationship, FreeModel } from './canonical.ts';
import type { LegacyModel } from './canonical-legacy.ts';
import type { RawModel } from './formats.ts';
import type { Model } from './model.ts';
import type { UncheckedModel } from './unchecked.ts';
import type { Finding } from './validate.ts';

export type MigrationReport = ReturnType<typeof toCanonical>['report'];
/** `raw` is null when the 1.x base has errors, or when the 2.0 one would not mean the same (`diffs`). `idMap`: 1.x relationship id → 2.0 id. */
export interface Migration { raw: RawModel | null; report: MigrationReport | null; idMap: Map<string, string>; errors: Finding[]; diffs: string[] }

export function migrateRaw(raw: UncheckedModel, { today = new Date().toISOString().slice(0, 10) }: { today?: string } = {}): Migration {
  const notLists = malformedLists(raw);
  if (notLists.length) return { raw: null, report: null, idMap: new Map(), errors: notLists, diffs: [] };
  const legacy = normalizeLegacy(raw);
  const legacyErrors = legacy.issues.filter(i => i.level === 'error').map(({ level, ...i }) => i);
  if (legacyErrors.length) return { raw: null, report: null, idMap: new Map(), errors: legacyErrors, diffs: [] };
  const { raw: v2, report, databases } = toCanonical(raw as FreeModel); // the 1.x reading checked the model, not the changelog nor the items of "views"
  const model = normalizeModel(v2);
  const { diffs, idMap } = equivalence(legacy, model, databases);
  // The 1.x reading checks the model only: a malformed "views" or "changelog" stops here, before they are read.
  const malformed = model.issues.filter(i => i.code === 'E_SCHEMA' && i.level === 'error').map(({ level, ...i }) => i);
  if (malformed.length) return { raw: null, report, idMap, errors: malformed, diffs };
  for (const v of v2.views || []) {
    if (Array.isArray(v.steps)) v.steps = v.steps.map(s => (s?.rel && idMap.get(s.rel) && idMap.get(s.rel) !== s.rel ? { ...s, rel: idMap.get(s.rel) } : s));
  }
  const seq = (v2.changelog || []).filter(e => e.date === today).length + 1;
  v2.changelog = [...(v2.changelog || []), {
    id: `${today}-${String(seq).padStart(2, '0')}`, date: today, summary: `migração para o formato ${FORMAT}`,
    added: [], changed: [], status: {}, removed: [], decisions: reportLines(report),
  }];
  const errors = validateModel(v2).errors;
  return { raw: errors.length || diffs.length ? null : v2, report, idMap, errors, diffs };
}

/** The lists of a 1.x model that are not lists: the frozen 1.x reader walks them without checking. */
function malformedLists(raw: UncheckedModel): Finding[] {
  const errors: Finding[] = [];
  type Item = { tags?: unknown; children?: unknown } | null | undefined;
  const listAt = (v: unknown, path: string): Item[] => {
    if (!v || Array.isArray(v)) return (v || []) as Item[];
    errors.push({ code: 'E_SCHEMA', message: `"${path}" não é uma lista`, path, hint: 'use uma lista' });
    return [];
  };
  const walk = (list: unknown, path: string): void => listAt(list, path).forEach((e, i) => {
    listAt(e?.tags, `${path}[${i}].tags`);
    walk(e?.children, `${path}[${i}].children`);
  });
  walk(raw?.model?.elements, 'model.elements');
  listAt(raw?.model?.relationships, 'model.relationships').forEach((r, i) => listAt(r?.tags, `model.relationships[${i}].tags`));
  return errors;
}

export function reportLines(r: MigrationReport): string[] {
  return [
    `${r.types} tipo(s) reescrito(s) para ArchiMate`,
    `${r.uses} relação(ões) "uses" convertida(s) para serving/access`,
    `${r.databases} banco(s) de dados: data-object → application-component (container)`,
    `${r.kinds} kind(s) C4 inferido(s) pela hierarquia`,
  ];
}

/** Differences between the 1.x reading and the 2.0 model, and 1.x relationship id → 2.0 id. */
function equivalence(legacy: LegacyModel, model: Model, databases: Set<string>): Pick<Migration, 'diffs' | 'idMap'> {
  const diffs: string[] = [];
  for (const [id, a] of legacy.elements) {
    const b = model.elements.get(id);
    if (!b) { diffs.push(`elemento ${id} sumiu`); continue; }
    const type = databases.has(id) && a.type === 'data-object' ? 'application-component' : a.type;
    const pairs: [string, unknown, unknown][] = [['type', type, b.type], ['c4', legacyKindOf(legacy, a), b.c4?.kind ?? null], ['parent', a.parent, b.parent],
      ['group', a.groupId, b.groupId], ['status', a.status, b.status], ['properties', a.properties, b.properties]];
    for (const [f, x, y] of pairs) if (canonicalJson(x ?? null) !== canonicalJson(y ?? null)) diffs.push(`${id}.${f}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
  }
  for (const id of model.elements.keys()) if (!legacy.elements.has(id)) diffs.push(`elemento ${id} apareceu`);
  // 1.x accesses to a database are 2.0 servings from it, engines realizing it serve it; the rest keeps from/type/to.
  type Named = Pick<CanonicalRelationship, 'from' | 'type' | 'to'> & { id: string };
  const key = (r: Named) => `${r.from}|${r.type}|${r.to}`;
  const types = new Map([...legacy.elements].map(([id, e]) => [id, e.type]));
  const expected = legacy.relationships.map((r): Named => {
    if (r.type === 'access' && databases.has(r.to)) return { id: r.id, from: r.to, type: 'serving', to: r.from };
    if (isEngineRealization(r, types, databases)) return { id: r.id, from: r.from, type: 'serving', to: r.to };
    return r;
  });
  const group = (list: Named[]) => { const m = new Map<string, string[]>(); for (const r of list) m.set(key(r), [...(m.get(key(r)) ?? []), r.id]); return m; };
  const before = group(expected), after = group(model.relationships);
  const idMap = new Map<string, string>();
  for (const [k, ids] of before) {
    const now = after.get(k) ?? [];
    if (now.length !== ids.length) diffs.push(`relação ${k}: ${ids.length} antes, ${now.length} depois`);
    ids.forEach((id, i) => { if (now[i]) idMap.set(id, now[i]); });
  }
  for (const [k, ids] of after) if (!before.has(k)) diffs.push(`relação ${k} apareceu (${ids.join(', ')})`);
  return { diffs, idMap };
}
