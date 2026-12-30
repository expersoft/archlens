// Drafts saved before the screen could create, rename or remove: they open, plan and apply as they always did.
// The answers were recorded with the code of then (tests/fixtures/drafts-v0.json); `RECORD=1` writes them again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { modelOf } from './base-jobs.ts';
import { checkDraft, draftOpsHash, newDraft, replanDraft } from './plan/draft.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';

const at = path => new URL(`../../../tests/fixtures/${path}`, import.meta.url).pathname;
const FILE = at('drafts-v0.json');
const store = openStore(resolveBase(at('loja-online/architecture')));
const snapshot = await store.read();
const ctx = { id: 'loja', version: snapshot.version, model: modelOf(snapshot.raw), store };

const chat = (elements, relationships = [], extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, model: { elements, relationships }, ...extra });
const mixed = chat(
  [{ id: 'fila', name: 'Fila de avisos', type: 'application-component', parent: 'loja' }, { id: 'loja', name: 'Loja nova', properties: { criticidade: 'baixa' } }, { id: 'outro-cliente', name: 'Cliente', type: 'business-actor' }],
  [{ from: 'loja.pedidos', to: 'fila', type: 'flow', description: 'avisa' }],
  { ops: [{ op: 'rename', id: 'cliente', name: 'Consumidor' }, { op: 'status', id: 'crm', status: 'retired' }, { op: 'remove', id: 'erp' }] });
const answered = (draft, answers) => ({ ...draft, plan: { ...draft.plan, items: draft.plan.items.map(i => (i.key in answers ? { ...i, resolution: answers[i.key] } : i)) } });

const plan = draft => replanDraft(ctx, checkDraft(JSON.parse(JSON.stringify(draft)), ctx, snapshot), snapshot).draft;
const CASES = {
  'só o chat, perguntas em aberto': () => plan({ ...newDraft(ctx), delta: mixed }),
  'só o chat, tudo respondido': () => {
    const open = plan({ ...newDraft(ctx), delta: mixed });
    return plan(answered(open, Object.fromEntries(open.plan.items.filter(i => 'resolution' in i).map(i => [i.key, i.class === 'op' ? 'yes' : i.class === 'conflict' ? 'take' : 'different']))));
  },
  'só a tela': () => plan({ ...newDraft(ctx), edits: { loja: { properties: { criticidade: 'média', nova: 'x' } } } }),
  'o chat e a tela, com conflito': () => plan({ ...newDraft(ctx), delta: chat([{ id: 'loja', properties: { criticidade: 'baixa' } }]), edits: { loja: { properties: { criticidade: 'média' } }, sumiu: { properties: { a: '1' } } } }),
};
/** What does not depend on the day or on the version of the program. */
const seen = d => JSON.parse(JSON.stringify({ hash: draftOpsHash(d), items: d.plan.items, delta: d.plan.delta, errors: d.plan.errors, state: d.plan.state, extra: Object.keys(d.plan).filter(k => k !== 'conflicts').sort(),
  ops: d.plan.ops?.map(o => (o.op === 'appendHistory' ? { ...o, entry: { ...o.entry, id: null, date: null } } : o)) }));

const now = Object.fromEntries(Object.entries(CASES).map(([name, make]) => [name, seen(make())]));
if (process.env.RECORD) writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
const recorded = JSON.parse(readFileSync(FILE, 'utf8'));
for (const name of Object.keys(CASES)) test(`rascunho de antes: ${name}`, () => assert.deepEqual(now[name], recorded[name]));
