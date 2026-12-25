import type { ViewEntry } from './api';
import { LAYER_VAR } from './labels';

export interface ViewRow {
  key: string;
  title: string;
  subtitle: string | null;
  depth: 0 | 1 | 2 | 3;
  layerVar: string | null;
  entry: ViewEntry;
}

const C4_DEPTH: Record<string, 0 | 1 | 2 | 3> = { landscape: 0, context: 1, container: 2, component: 3, dynamic: 0 };

const VIEWPOINT_LAYER: Record<string, string> = {
  business: 'business', application: 'application', 'application-cooperation': 'application', technology: 'technology',
  strategy: 'strategy', motivation: 'motivation', 'implementation-migration': 'implementation',
};

function layerVarOf(spec: ViewEntry['spec']): string | null {
  const layers = Array.isArray(spec.layers) ? spec.layers : null;
  if (layers) return layers.length === 1 && typeof layers[0] === 'string' ? (LAYER_VAR[layers[0]] ?? null) : null;
  const vp = typeof spec.viewpoint === 'string' ? VIEWPOINT_LAYER[spec.viewpoint] : undefined;
  return vp ? LAYER_VAR[vp] : null;
}

function rowOf(entry: ViewEntry, isC4: boolean): ViewRow {
  const { spec } = entry;
  const i = entry.title.indexOf(' — ');
  const [title, subtitle] = i < 0 ? [entry.title, null] : [entry.title.slice(0, i), entry.title.slice(i + 3) || null];
  return {
    key: entry.key, title, subtitle,
    depth: isC4 && typeof spec.level === 'string' ? (C4_DEPTH[spec.level] ?? 0) : 0,
    layerVar: isC4 ? null : layerVarOf(spec),
    entry,
  };
}

/** Separa as visões em C4 e ArchiMate (notação da spec; sem ela, o `level` C4 decide), preservando a ordem. */
export function groupViews(views: ViewEntry[]): { c4: ViewRow[]; archimate: ViewRow[] } {
  const out = { c4: [] as ViewRow[], archimate: [] as ViewRow[] };
  for (const v of views) {
    const { notation, level } = v.spec;
    const isC4 = notation ? notation === 'c4' : typeof level === 'string' && level in C4_DEPTH;
    (isC4 ? out.c4 : out.archimate).push(rowOf(v, isC4));
  }
  return out;
}
