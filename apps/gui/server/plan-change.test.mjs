// The operations of the screen, through the job that puts them in the draft.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from './base-jobs.ts';
import { conflictsOf, draftOpsHash, newDraft } from './plan/draft.ts';
import { planJobs } from './plan/jobs.ts';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
import { openQuestions } from '../../../scripts/lib/merge.ts';

const freeze = v => {
  if (v instanceof Map) for (const x of v.values()) freeze(x);
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return v;
  Object.freeze(v);
  for (const x of Object.values(v)) freeze(x);
  return v;
};
const el = (id, name, type = 'application-component', more = {}) => ({ id, name, type, ...more });
const raw = {
  archlens: '2.0', name: 'T',
  model: {
    elements: [el('vendas', 'Vendas', 'grouping'), el('canais', 'Canais', 'grouping'), el('loja', 'Loja', undefined, { group: 'vendas', c4: { kind: 'softwareSystem' }, description: 'antiga' }),
      el('loja.web', 'Site', undefined, { parent: 'loja', c4: { kind: 'container' } }), el('loja.api', 'Serviços', undefined, { parent: 'loja', c4: { kind: 'container' }, documentation: undefined }),
      el('crm', 'CRM', undefined, { c4: { kind: 'softwareSystem' }, group: 'canais', status: 'planned' }), el('cliente', 'Cliente', 'business-actor', { aliases: ['Comprador'] })],
    relationships: [{ id: 'r1', from: 'crm', to: 'loja.api', type: 'flow' }, { id: 'r2', from: 'loja.web', to: 'loja.api', type: 'flow' }],
  },
  views: [{ key: 'crm', title: 'Só o CRM', notation: 'c4', level: 'container', scope: 'crm' }, { key: 'loja', title: 'A loja', notation: 'c4', level: 'container', scope: 'loja' },
    { key: 'unidades', title: 'Unidades', notation: 'archimate', viewpoint: 'layered', groups: { only: ['canais'] } }],
};
const store = openStore(resolveBase(new URL('../../../tests/fixtures/loja-online/architecture', import.meta.url).pathname));
const snapshot = freeze({ raw: JSON.parse(JSON.stringify(raw)), notes: {}, version: 'v' });
const base = { id: 't', version: 'v', model: freeze(modelOf(snapshot.raw)), snapshot, store };
const chat = (elements = [], extra = {}) => ({ 'archlens-delta': '1.0', source: { kind: 'prompt', ref: 'chat' }, model: { elements, relationships: [] }, ...extra });
const start = delta => planJobs.replan(base, { draft: { ...newDraft(base), ...(delta ? { delta } : {}) } }).draft;
/** Every draft an edit gives back has to open again, or the person loses it. */
const put = (over, draft, edit) => { const out = planJobs.edit(over, { draft, edit }); planJobs.open(over, { draft: JSON.parse(JSON.stringify(out.draft)) }); return out; };
const run = (draft, ...edits) => edits.reduce((out, edit) => put(base, out.draft, edit), { draft });
const refuses = (fn, re, code = 'E_GUI_DRAFT') => assert.throws(fn, e => e.code === code && e.status === 400 && re.test(e.message));
const clean = d => { assert.deepEqual([d.plan.errors, openQuestions(d.plan), conflictsOf(d)], [[], [], []]); assert.ok(draftOpsHash(d)); };
const makeIt = { op: 'create', names: ['Fila'], type: 'application-component', parent: 'loja' };

test('create: devolve os criados, os que ficaram de fora e os iguais de outro tipo', () => {
  const out = planJobs.edit(base, { edit: { op: 'create', names: ['Fila', 'Comprador', 'Cliente'], type: 'business-process' } });
  assert.deepEqual([out.created, out.held.map(h => h.name), out.also.map(o => o.id)], [['fila', 'cliente-2'], ['Comprador'], ['cliente']]);
  clean(out.draft);
});

test('rename: nome e descrição, e o igual ao da base sai da camada', () => {
  const { draft } = run(start(), { op: 'rename', id: 'loja', name: ' Mercado ', description: 'nova' });
  assert.deepEqual(draft.edits, { loja: { name: 'Mercado', description: 'nova' } });
  clean(draft);
  assert.deepEqual(run(draft, { op: 'rename', id: 'loja', name: 'Loja', description: 'antiga' }).draft.edits, {});
  assert.deepEqual(run(draft, { op: 'rename', id: 'loja', name: 'Loja' }).draft.edits, { loja: { description: 'nova' } });
  assert.deepEqual(run(start(), { op: 'rename', id: 'loja', name: 'LOJA' }).draft.edits, { loja: { name: 'LOJA' } }, 'só a caixa também é um nome');
  clean(run(start(), { op: 'rename', id: 'loja', name: 'Loja', description: '' }).draft);
});

test('rename: apelido de outro ou parecido fica de fora, e nada muda; com distinct, o parecido entra', () => {
  const before = start();
  const out = run(before, { op: 'rename', id: 'loja', name: 'Comprador', description: 'x' });
  assert.deepEqual([out.held.map(h => h.why), out.draft.edits], [['alias'], {}]);
  const alike = { op: 'rename', id: 'loja', name: 'CRM' };
  assert.deepEqual(run(before, alike).held.map(h => [h.why, h.same, h.of.id]), [['alike', true, 'crm']]);
  clean(run(before, { ...alike, distinct: true }).draft);
  assert.deepEqual(run(before, { op: 'rename', id: 'loja', name: 'Cliente' }).also.map(o => o.id), ['cliente']);
  const { draft } = run(before, { ...makeIt, names: ['Zeta'] }, { op: 'rename', id: 'loja.zeta', name: 'Serviços', distinct: true });
  assert.deepEqual(draft.edits['loja.zeta'].distinct, ['loja.api']);
  clean(draft);
});

test('rename responde ao nome que o chat propõe; outro nome dele depois é conflito', () => {
  const proposal = name => chat([], { ops: [{ op: 'rename', id: 'loja', name }] });
  const { draft } = run(start(proposal('Do chat')), { op: 'rename', id: 'loja', name: 'Loja' });
  assert.deepEqual(draft.edits, { loja: { name: 'Loja' } }, 'o da base também é uma resposta');
  clean(draft);
  assert.deepEqual(draft.plan.ops, []);
  const later = planJobs.replan(base, { draft: { ...draft, delta: proposal('Outro') } }).draft;
  assert.deepEqual(conflictsOf(later), [{ id: 'loja', field: 'name', mine: 'Loja', theirs: 'Outro' }]);
  const theirs = run(later, { op: 'resolve', id: 'loja', field: 'name', choice: 'theirs' }).draft;
  assert.deepEqual([theirs.edits, conflictsOf(theirs)], [{}, []]);
  clean(run(later, { op: 'resolve', id: 'loja', field: 'name', choice: 'mine' }).draft);
});

test('status: na base e no criado; o da base sai da camada', () => {
  const { draft } = run(start(), { op: 'status', id: 'crm', status: 'active' }, makeIt, { op: 'status', id: 'loja.fila', status: 'planned' });
  assert.deepEqual([draft.edits.crm, draft.edits['loja.fila'].status], [{ status: 'active' }, 'planned']);
  clean(draft);
  assert.equal(run(draft, { op: 'status', id: 'crm', status: 'planned' }).draft.edits.crm, undefined);
  assert.deepEqual(run(start(), { op: 'status', id: 'loja', status: 'active' }).draft.edits, {}, 'sem ciclo de vida na base é ativo');
  refuses(() => run(start(), { op: 'status', id: 'crm', status: 'morto' }), /ciclo de vida/);
});

test('remove: da base, com o que o chat já propunha ali respondido', () => {
  const { draft } = run(start(chat([{ id: 'loja.web', properties: { a: '1' } }])), { op: 'remove', id: 'loja' });
  assert.deepEqual(draft.edits, { loja: { remove: true } });
  clean(draft);
  assert.deepEqual(draft.plan.entry.removed.filter(x => !x.startsWith('r')).sort(), ['loja', 'loja.api', 'loja.web']);
  const more = planJobs.replan(base, { draft: { ...draft, delta: chat([{ id: 'loja.web', properties: { a: '2' } }]) } }).draft;
  assert.deepEqual(conflictsOf(more).map(c => c.kind), ['removed-here']);
  assert.equal(draftOpsHash(more), null);
  clean(run(more, { op: 'resolve', id: 'loja', field: 'remove', choice: 'mine' }).draft);
  const back = run(more, { op: 'resolve', id: 'loja', field: 'remove', choice: 'theirs' }).draft;
  assert.deepEqual([back.edits, conflictsOf(back)], [{}, []]);
});

test('remove: o que a tela criou some da camada, com os de dentro; a unidade criada solta os dela', () => {
  const { draft } = run(start(), makeIt, { op: 'create', names: ['Leitor'], type: 'application-component', parent: 'loja.fila' });
  assert.deepEqual(run(draft, { op: 'remove', id: 'loja.fila' }).draft.edits, {});
  assert.deepEqual(run(draft, { op: 'undo', id: 'loja.fila', field: 'create' }).draft.edits, {});
  assert.deepEqual(run(draft, { op: 'undo', id: 'loja.fila' }).draft.edits, {});
  const unit = run(start(), { op: 'create', names: ['Nova'], type: 'grouping' }, { op: 'create', names: ['Troca'], type: 'business-process', group: 'nova' }).draft;
  assert.deepEqual(run(unit, { op: 'undo', id: 'nova' }).draft.edits, { troca: { name: 'Troca', create: { type: 'business-process' } } });
});

test('remove: o criado que o chat ligou some do plano, sem erro, e volta se a exclusão for desfeita', () => {
  const made = run(start(), makeIt).draft, delta = chat();
  delta.model.relationships = [{ from: 'crm', to: 'loja.fila', type: 'flow' }];
  const linked = planJobs.replan(base, { draft: { ...made, delta } }).draft;
  const { draft } = run(linked, { op: 'remove', id: 'loja.fila' });
  assert.equal(draft.edits['loja.fila'].remove, true);
  assert.deepEqual([draft.plan.errors, draft.plan.ops, conflictsOf(draft)], [[], [], []]);
  const back = run(draft, { op: 'undo', id: 'loja.fila' }).draft;
  assert.deepEqual(back.edits, made.edits);
  clean(back);
});

test('remove: o que só o chat criou', () => {
  const { draft } = run(start(chat([el('zeta', 'Zeta')])), { op: 'remove', id: 'zeta' });
  assert.deepEqual([draft.plan.errors, draft.plan.ops], [[], []]);
  assert.equal(run(draft, { op: 'undo', id: 'zeta', field: 'remove' }).draft.plan.entry.added[0], 'zeta');
});

test('undo: um campo de cada vez', () => {
  const { draft } = run(start(), { op: 'rename', id: 'loja', name: 'Mercado' }, { op: 'status', id: 'loja', status: 'planned' }, { op: 'properties', id: 'loja', properties: { a: '1', b: '2' } });
  assert.deepEqual(run(draft, { op: 'undo', id: 'loja', field: 'name' }).draft.edits.loja, { status: 'planned', properties: { a: '1', b: '2' } });
  assert.deepEqual(run(draft, { op: 'undo', id: 'loja', field: 'properties.a' }).draft.edits.loja.properties, { b: '2' });
  assert.deepEqual(run(draft, { op: 'undo', id: 'loja' }).draft.edits, {});
  refuses(() => run(draft, { op: 'undo', id: 'loja', field: 'doc' }), /não mudou/);
  const made = run(start(), makeIt).draft;
  refuses(() => run(made, { op: 'undo', id: 'loja.fila', field: 'name' }), /criação/);
});

test('undo devolve ao chat a pergunta que a edição respondia', () => {
  const { draft } = run(start(chat([], { ops: [{ op: 'status', id: 'loja', status: 'retired' }] })), { op: 'status', id: 'loja', status: 'retired' });
  clean(draft);
  assert.equal(openQuestions(run(draft, { op: 'undo', id: 'loja', field: 'status' }).draft.plan).length, 1);
});

test('o chat quer excluir: editar ali é recusado; as edições de antes viram um conflito', () => {
  const wants = chat([], { ops: [{ op: 'remove', id: 'loja' }] });
  for (const edit of [{ op: 'rename', id: 'loja.api', name: 'X' }, { op: 'status', id: 'loja', status: 'planned' }, { op: 'remove', id: 'loja.api' }, { op: 'properties', id: 'loja.api', properties: { a: '1' } }, makeIt]) {
    refuses(() => run(start(wants), edit), /^responda em Mudanças: o chat quer excluir "Loja"/i);
  }
  const mine = run(start(), { op: 'rename', id: 'loja.api', name: 'Meu' }, makeIt).draft;
  const both = planJobs.replan(base, { draft: { ...mine, delta: wants } }).draft;
  assert.deepEqual(conflictsOf(both).map(c => [c.kind, c.touches.length]), [['removed-there', 2]]);
  const keep = run(both, { op: 'resolve', id: 'loja', field: 'remove-chat', choice: 'mine' }).draft;
  clean(keep);
  assert.deepEqual([keep.edits, keep.plan.entry.removed], [mine.edits, []]);
  clean(run(keep, { op: 'status', id: 'loja', status: 'planned' }).draft);
  const theirs = run(both, { op: 'resolve', id: 'loja', field: 'remove-chat', choice: 'theirs' }).draft;
  clean(theirs);
  assert.deepEqual([theirs.edits, theirs.plan.entry.removed.includes('loja.api')], [{}, true]);
});

test('editar o que a tela excluiu: pede para desfazer a exclusão', () => {
  const { draft } = run(start(), { op: 'remove', id: 'loja' });
  for (const edit of [{ op: 'rename', id: 'loja.api', name: 'X' }, { op: 'remove', id: 'loja.api' }, makeIt]) refuses(() => run(draft, edit), /desfaça a exclusão de "Loja"/);
  assert.deepEqual(run(draft, { op: 'remove', id: 'loja' }).draft.edits, draft.edits, 'excluir de novo não muda nada');
});

test('o nome do criado virou apelido na base: renomear resolve; usar o do outro desfaz', () => {
  const { draft } = run(start(), { op: 'create', names: ['Estorno'], type: 'business-process' });
  const now = structuredClone(raw); now.model.elements.at(-1).aliases.push('Estorno');
  const other = { ...base, version: 'w', model: modelOf(now), snapshot: { raw: now, notes: {}, version: 'w' } };
  const taken = planJobs.replan(other, { draft }).draft;
  assert.deepEqual(conflictsOf(taken).map(c => c.kind), ['taken']);
  const edit = e => planJobs.edit(other, { draft: taken, edit: e }).draft;
  // the id alone would still be read as the old name
  const renamed = edit({ op: 'rename', id: 'estorno', name: 'Reembolso' });
  clean(renamed);
  assert.deepEqual(renamed.plan.entry.added, ['reembolso']);
  assert.deepEqual(edit({ op: 'resolve', id: 'estorno', field: 'create', choice: 'theirs' }).edits, {});
  refuses(() => edit({ op: 'resolve', id: 'estorno', field: 'create', choice: 'mine' }), /outro nome/);
});

test('answer: responde e replaneja; recusa a chave e a resposta que não cabem', () => {
  const draft = start(chat([], { ops: [{ op: 'remove', id: 'crm' }] }));
  const [{ key }] = openQuestions(draft.plan);
  clean(run(draft, { op: 'answer', key, resolution: 'yes' }).draft);
  assert.deepEqual(run(draft, { op: 'answer', key, resolution: 'no' }).draft.plan.ops, []);
  refuses(() => run(draft, { op: 'answer', key, resolution: 'take' }), /não aceita/);
  refuses(() => run(draft, { op: 'answer', key: 'op:9', resolution: 'yes' }), /não está no plano/);
  refuses(() => run(draft, { op: 'answer' }), /não está no plano/);
});

test('a edição que o núcleo recusa não entra; num rascunho já bloqueado, a que não piora entra', () => {
  const retire = { op: 'status', id: 'canais', status: 'retired' };
  refuses(() => run(start(), retire), /visão|"unidades"/i, 'E_VIEW_GROUP');
  const blocked = start(chat([], { ops: [{ op: 'rename', id: 'nada', name: 'X' }] }));
  assert.ok(blocked.plan.errors.length);
  assert.deepEqual(run(blocked, { op: 'rename', id: 'crm', name: 'Outro' }).draft.edits, { crm: { name: 'Outro' } });
  assert.throws(() => run(blocked, retire), e => e.status === 400);
});

test('recusas: operação, elemento e identificador', () => {
  refuses(() => run(start(), { op: 'x', id: 'loja' }), /desconhecida/);
  for (const op of ['rename', 'status', 'remove']) refuses(() => run(start(), { op, id: 'nada', name: 'x', status: 'active' }), /não existe/, 'E_UNKNOWN_REF');
  refuses(() => run(start(), { op: 'remove' }), /inválida/);
  refuses(() => run(start(), { op: 'resolve', id: 'loja', field: 'name', choice: 'mine' }), /não há conflito/);
});

test('impact: um sistema, com o que o plano grava', () => {
  const impact = planJobs.impact(base, { id: 'loja', action: 'remove' });
  assert.deepEqual(impact.elements, [{ id: 'loja.web', name: 'Site', type: 'application-component' }, { id: 'loja.api', name: 'Serviços', type: 'application-component' }]);
  assert.deepEqual(impact.relationships.map(r => [r.id, r.fromName, r.toName]), [['r1', 'CRM', 'Serviços'], ['r2', 'Site', 'Serviços']]);
  assert.deepEqual([impact.members, impact.views, impact.refused], [[], [{ key: 'loja', title: 'A loja', action: 'remove' }], undefined]);
  const { ops } = run(start(), { op: 'remove', id: 'loja' }).draft.plan;
  const gone = op => ops.filter(o => o.op === op).map(o => o.id ?? o.key).sort();
  assert.deepEqual(gone('removeElement'), ['loja', ...impact.elements.map(e => e.id)].sort());
  assert.deepEqual(gone('removeRelationship'), impact.relationships.map(r => r.id).sort());
  assert.deepEqual(gone('removeView'), impact.views.map(v => v.key));
});

test('impact: unidade, aposentar, criado na tela e recusas; o rascunho recebido não muda', () => {
  const unit = planJobs.impact(base, { id: 'vendas', action: 'remove' });
  assert.deepEqual([unit.elements, unit.members], [[], [{ id: 'loja', name: 'Loja' }]]);
  assert.deepEqual(planJobs.impact(base, { id: 'crm', action: 'retired' }).views, [{ key: 'crm', title: 'Só o CRM', action: 'hide' }]);
  assert.match(planJobs.impact(base, { id: 'canais', action: 'retired' }).refused, /unidades|visão/i);
  assert.throws(() => planJobs.impact(base, { id: 'nada', action: 'remove' }), { code: 'E_UNKNOWN_REF' });
  const made = run(start(), makeIt, { op: 'create', names: ['Leitor'], type: 'application-component', parent: 'loja.fila' }).draft, delta = chat();
  delta.model.relationships = [{ from: 'crm', to: 'loja.fila', type: 'flow' }];
  const draft = planJobs.replan(base, { draft: { ...made, delta } }).draft, before = structuredClone(draft);
  const own = planJobs.impact(base, { draft, id: 'loja.fila', action: 'remove' });
  assert.deepEqual([own.elements.map(e => e.name), own.relationships.map(r => [r.fromName, r.toName])], [['Leitor'], [['CRM', 'Fila']]]);
  assert.deepEqual(draft, before);
  const all = planJobs.impact(base, { draft, id: 'loja', action: 'remove' });
  assert.deepEqual(all.elements.map(e => e.name).sort(), ['Fila', 'Leitor', 'Serviços', 'Site']);
  assert.equal(all.relationships.length, 3);
});

const withChat = (draft, delta, over = base) => planJobs.replan(over, { draft: { ...draft, delta } }).draft;
const FILA = { op: 'create', names: ['Fila'], type: 'application-component' };
const baseWith = fn => { const now = structuredClone(raw); fn(now.model.elements); return { ...base, version: 'w', model: modelOf(now), snapshot: { raw: now, notes: {}, version: 'w' } }; };
const touched = (d, id) => d.plan.ops.some(o => JSON.stringify(o).includes(`"${id}"`) && o.op !== 'appendHistory' && o.op !== 'putView');

test('usar o nome do chat num criado na tela fica com o nome dele, e o rascunho continua abrindo', () => {
  const d = withChat(run(start(), FILA).draft, chat([], { ops: [{ op: 'rename', id: 'fila', name: 'Fila de Pedidos' }] }));
  const { draft } = run(d, { op: 'resolve', id: 'fila', field: 'name', choice: 'theirs' });
  assert.equal(draft.edits.fila.name, 'Fila de Pedidos');
  clean(draft);
  clean(run(draft, { op: 'status', id: 'crm', status: 'active' }).draft);
});

test('desfazer a criação do que o chat citou não deixa referência solta', () => {
  const linked = chat([el('novo', 'Novo Zeta', undefined, { parent: 'fila' })]);
  linked.model.relationships = [{ from: 'crm', to: 'fila', type: 'flow' }];
  const cases = [linked, chat([], { ops: [{ op: 'status', id: 'fila', status: 'planned' }] }), chat([{ id: 'fila', description: 'x' }]),
    chat([], { views: [{ key: 'z', title: 'Z', notation: 'c4', level: 'container', scope: 'fila' }] })];
  for (const delta of cases) {
    for (const field of [undefined, 'create']) {
      const made = withChat(run(start(), FILA).draft, delta);
      const { draft } = run(made, { op: 'undo', id: 'fila', ...(field ? { field } : {}) });
      assert.deepEqual([draft.plan.errors, conflictsOf(draft)], [[], []], JSON.stringify(delta));
      assert.ok(!draft.plan.entry?.added.length, JSON.stringify(draft.plan.entry));
      assert.deepEqual(run(draft, { op: 'undo', id: 'fila' }).draft.plan.errors, []);
    }
  }
  const unit = withChat(run(start(), { op: 'create', names: ['Logística'], type: 'grouping' }).draft, chat([el('tms', 'TMS', undefined, { group: 'logistica' })]));
  const { draft } = run(unit, { op: 'undo', id: 'logistica' });
  assert.deepEqual([draft.plan.errors, draft.plan.entry.added], [[], ['tms']]);
});

test('o nome ou o identificador passou a ser de outro: nada do que o chat propôs para o novo vai para o outro', () => {
  const delta = chat([{ id: 'fila', description: 'da fila', properties: { x: '1' } }], { ops: [{ op: 'status', id: 'fila', status: 'planned' }], views: [{ key: 'z', title: 'Z', notation: 'c4', level: 'context', scope: 'fila' }] });
  delta.model.relationships = [{ from: 'loja', to: 'fila', type: 'flow' }];
  const made = withChat(run(start(), FILA).draft, delta);
  const alias = baseWith(els => { els.find(e => e.id === 'crm').aliases = ['Fila']; });
  const same = baseWith(els => els.push(el('fila', 'Outra Fila')));
  for (const [over, other] of [[alias, 'crm'], [same, 'fila']]) {
    const taken = withChat(made, delta, over);
    assert.deepEqual(conflictsOf(taken).map(c => c.kind), ['taken']);
    assert.ok(!touched(taken, other), `pendente: ${other}`);
    for (const e of [{ op: 'undo', id: 'fila' }, { op: 'remove', id: 'fila' }, { op: 'resolve', id: 'fila', field: 'create', choice: 'theirs' }]) {
      const { draft } = put(over, taken, e);
      assert.deepEqual([draft.plan.errors, conflictsOf(draft)], [[], []], e.op);
      assert.ok(!touched(draft, other), `${e.op}: ${other}`);
    }
  }
  const { draft } = put(alias, withChat(made, delta, alias), { op: 'rename', id: 'fila', name: 'Outra coisa' });
  clean(draft);
  assert.ok(!touched(draft, 'crm'));
  const novo = draft.plan.ops.find(o => o.op === 'upsertElement' && o.element.id === 'outra-coisa').element;
  assert.deepEqual([novo.description, novo.properties, novo.status], ['da fila', { x: '1' }, 'planned']);
  assert.ok(draft.plan.ops.some(o => o.op === 'upsertRelationship' && o.relationship.to === 'outra-coisa'));
  refuses(() => put(same, withChat(made, delta, same), { op: 'rename', id: 'fila', name: 'Outra coisa' }), /desfaça a criação/);
});

test('um ciclo de pais no rascunho é recusado, não derruba o cálculo', () => {
  const into = (name, parent) => ({ name, create: { type: 'application-component', parent } });
  const nova = { op: 'create', names: ['Nova'], type: 'application-component', parent: 'pa' };
  const safe = draft => { try { planJobs.edit(base, { draft, edit: nova }); } catch (e) { assert.match(String(e.code), /^E_/, e.message); } };
  safe({ ...newDraft(base), edits: { pa: into('PA', 'pb'), pb: into('PB', 'pa') } });
  safe({ ...newDraft(base), delta: chat([el('pa', 'PA', undefined, { parent: 'pb' }), el('pb', 'PB', undefined, { parent: 'pa' })]) });
});
