// Random store operations that leave a base every connector can write, for the tests that compare two ways of writing it.
import { ELEMENT_TYPES, RELATIONSHIP_TYPES } from '../scripts/lib/registry.ts';

/** A generator of numbers in [0, 1) that repeats itself for the same seed (mulberry32). */
export function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` ops (a few more when one asks for others) over `base`, of every kind; `step` keeps the ids made here unique. */
export function randomOps({ raw }, random, count, step) {
  const pick = list => list[Math.floor(random() * list.length)];
  const els = new Map(raw.model.elements.map(e => [e.id, e]));
  const rels = new Map(raw.model.relationships.map(r => [r.id, r]));
  const views = new Map((raw.views ?? []).map(v => [v.key, v]));
  const docs = new Set(); // written here: these elements stay
  const ops = [];
  const put = element => { els.set(element.id, element); ops.push({ op: 'upsertElement', element }); };
  const link = relationship => { rels.set(relationship.id, relationship); ops.push({ op: 'upsertRelationship', relationship }); };
  const below = (id, top) => { for (let p = id, n = 0; p != null && n < 50; p = els.get(p)?.parent, n++) if (p === top) return true; return false; };
  const any = () => pick([...els.values()]);
  const kinds = {
    describe: () => put({ ...any(), description: `Descrição ${step}` }),
    rename: () => put({ ...any(), name: `Nome ${step}.${ops.length}` }),
    retype: () => put({ ...any(), type: pick(Object.keys(ELEMENT_TYPES)) }),
    move: () => { const e = any(), to = any(); const { parent: _, ...rest } = e; put(below(to.id, e.id) ? rest : { ...rest, parent: to.id }); },
    group: () => { const e = any(), to = any(); if (e !== to) put({ ...e, group: to.id }); else kinds.describe(); },
    create: () => put({ id: `novo-${step}-${ops.length}`, type: pick(Object.keys(ELEMENT_TYPES)), name: `Novo ${step}`, parent: any().id }),
    // what pointed at it is left as it is: its pages then show the bare id
    remove: () => {
      const e = any();
      if (docs.has(e.id) || els.size < 10) return kinds.describe();
      for (const r of rels.values()) if (r.from === e.id) { rels.delete(r.id); ops.push({ op: 'removeRelationship', id: r.id }); }
      els.delete(e.id);
      ops.push({ op: 'removeElement', id: e.id });
    },
    link: () => link({ id: `rel-${step}-${ops.length}`, from: any().id, to: any().id, type: pick(Object.keys(RELATIONSHIP_TYPES)) }),
    relink: () => (rels.size ? link({ ...pick([...rels.values()]), from: any().id, to: any().id }) : kinds.link()),
    unlink: () => { if (!rels.size) return kinds.link(); const r = pick([...rels.values()]); rels.delete(r.id); ops.push({ op: 'removeRelationship', id: r.id }); },
    doc: () => { const e = any(); docs.add(e.id); ops.push({ op: 'putDoc', id: e.id, text: random() < 0.3 ? '' : `Texto ${step}` }); },
    view: () => { const view = { ...(views.size && random() < 0.5 ? pick([...views.values()]) : { key: `visao-${step}`, notation: 'c4', level: 'landscape' }), title: `Visão ${step}` }; views.set(view.key, view); ops.push({ op: 'putView', view }); },
    unview: () => { if (!views.size) return kinds.view(); const key = pick([...views.keys()]); views.delete(key); ops.push({ op: 'removeView', key }); },
    note: () => ops.push({ op: 'putNote', name: pick(['overview', 'notes']), text: `Nota ${step}` }),
    manifest: () => ops.push({ op: 'setManifest', manifest: { ...Object.fromEntries(Object.entries(raw).filter(([k]) => !['model', 'views', 'changelog'].includes(k))), description: `Base ${step}` } }),
    history: () => ops.push({ op: 'appendHistory', entry: { id: `2026-10-01-${step}-${ops.length}`, date: '2026-10-01', summary: `Rodada ${step}`, added: [any().id], changed: [any().id], status: {}, removed: [], decisions: [] } }),
  };
  while (ops.length < count) kinds[pick(Object.keys(kinds))]();
  return ops;
}
