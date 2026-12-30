import { beforeEach, describe, expect, it } from 'vitest';
import type { DraftSession, DraftState, Done } from '../draft/session';
import type { Palette, ScreenEdit } from '../api';
import served from './palette.fixture.json';
import type { Offer } from './places';
import { createQueue, namesOf } from './queue';

const p = served as Palette;
const proc = p.types.find((t) => t.type === 'business-process')!, role = p.types.find((t) => t.type === 'business-role')!;
const offer: Offer = { types: [proc, role], place: { group: 'varejo' }, at: 'units/varejo/processes' };
type Op = Extract<ScreenEdit, { op: 'create' }>;
let asked: { op: Op; say(d: Done): Promise<void> }[];
let state: DraftState;
let heard: Set<() => void>;
let callOff: () => void;
const session = () => ({
  base: 'b', get: () => state, subscribe: (fn: () => void) => { heard.add(fn); return () => heard.delete(fn); },
  onCalledOff: (fn: () => void) => { callOff = fn; },
  edit: (op: Op) => new Promise<Done>((r) => { asked.push({ op, say: async (d) => { r(d); await tick(); } }); }),
}) as unknown as DraftSession;
const lock = (l: DraftState['lock']) => { state = { ...state, lock: l }; for (const fn of heard) fn(); };
const tick = () => new Promise<void>((r) => { setTimeout(r, 0); });
const names = () => asked.map((a) => a.op.names);
const made = (...ids: string[]): Done => ({ ok: true, created: ids, held: [], also: [] });
beforeEach(() => { asked = []; heard = new Set(); state = { draft: null, lock: false } as unknown as DraftState; });

it('uma linha por nome, sem marcador, só a primeira célula', () => {
  expect(namesOf('- Troca\n\n• Devolução\tfoo\n  Estorno  ')).toEqual(['Troca', 'Devolução', 'Estorno']);
  expect(namesOf('\tsó a segunda\r\n* Item\r\nE-commerce\n-5 graus')).toEqual(['só a segunda', 'Item', 'E-commerce', '-5 graus']);
  expect(namesOf('•\tTroca\n·\tEstorno\n  ▪ Frete\tx\n•\n-\t\n●\u00a0Folha')).toEqual(['Troca', 'Estorno', 'Frete', 'Folha']);
});

describe('fila', () => {
  it('cinco seguidos com a primeira resposta lenta: dois pedidos, os cinco em ordem', async () => {
    const q = createQueue(session());
    for (const n of ['1', '2', '3', '4', '5']) { q.add([n], offer, proc); await tick(); }
    expect(names()).toEqual([['1']]);
    expect(q.get().waiting.flatMap((w) => w.names)).toEqual(['1', '2', '3', '4', '5']);
    await asked[0].say(made('um'));
    expect(names()).toEqual([['1'], ['2', '3', '4', '5']]);
    expect(asked[1].op).toEqual({ op: 'create', names: ['2', '3', '4', '5'], type: 'business-process', group: 'varejo' });
    await asked[1].say(made('dois', 'tres', 'quatro', 'cinco'));
    expect(q.get().waiting).toEqual([]);
    expect(q.get().created.map((x) => [x.id, x.name, x.at])).toEqual([['um', '1', offer.at], ['dois', '2', offer.at], ['tres', '3', offer.at], ['quatro', '4', offer.at], ['cinco', '5', offer.at]]);
  });
  it('outro tipo ou lugar vai noutro pedido; nunca mais de 50 num só', async () => {
    const q = createQueue(session());
    q.add(['a'], offer, proc); q.add(['b'], offer, role); q.add(['c'], { ...offer, place: {} }, role);
    q.add(Array.from({ length: 40 }, (_, i) => `x${i}`), offer, proc); q.add(Array.from({ length: 40 }, (_, i) => `y${i}`), offer, proc);
    for (let i = 0; i < 5; i++) { await tick(); await asked[i].say(made()); }
    expect(names().map((n) => n.length)).toEqual([1, 1, 1, 40, 40]);
  });
  it('trava do chat: nada é pedido até ela cair', async () => {
    lock('chat');
    const q = createQueue(session());
    q.add(['a'], offer, proc);
    await tick();
    expect(asked).toEqual([]);
    lock(false);
    await tick();
    expect(names()).toEqual([['a']]);
  });
  it('o recusado não para os seguintes; insistir manda distinct só daquele', async () => {
    const q = createQueue(session());
    q.add(['a', 'b', 'c'], offer, proc); q.add(['d'], offer, role);
    await tick();
    const of = { id: 'x', name: 'B', type: 'business-process' };
    await asked[0].say({ ok: true, created: ['a', 'c'], held: [{ name: 'b', why: 'alike', same: true, of }], also: [] });
    expect(names()[1]).toEqual(['d']);
    expect(q.get().created.map((x) => x.name)).toEqual(['a', 'c']);
    expect(q.get().held).toMatchObject([{ name: 'b', of }]);
    q.insist(q.get().held[0].key);
    expect(q.get().held).toEqual([]);
    await asked[1].say(made('d'));
    expect(asked[2].op).toMatchObject({ names: ['b'], type: 'business-process', distinct: true });
  });
  it('repetido na mesma lista: o primeiro entra com o nome certo', async () => {
    const q = createQueue(session());
    q.add(['a', 'a', 'b'], offer, proc);
    await tick();
    await asked[0].say({ ok: true, created: ['a', 'b'], held: [{ name: 'a', why: 'alike', same: true, of: { id: 'a', name: 'a', type: 't' } }] });
    expect(q.get().created.map((x) => [x.id, x.name])).toEqual([['a', 'a'], ['b', 'b']]);
    q.dismiss(q.get().held[0].key);
    expect(q.get().held).toEqual([]);
  });
  it('o erro guarda os nomes, os da fila também; tentar de novo os manda, na ordem', async () => {
    const q = createQueue(session());
    q.add(['a'], offer, proc); q.add(['b'], offer, proc);
    await tick();
    await asked[0].say({ ok: false, error: 'fora do ar' });
    expect(q.get()).toMatchObject({ waiting: [], error: { text: 'fora do ar', names: ['a', 'b'] } });
    expect(asked).toHaveLength(1);
    q.retry();
    await tick();
    expect(q.get().error).toBeNull();
    expect(names()[1]).toEqual(['a', 'b']);
  });
  it('fechada: nada mais é pedido, e o que falta volta em error', async () => {
    const q = createQueue(session());
    q.add(['a'], offer, proc);
    await tick();
    q.add(['b', 'c'], offer, proc);
    q.close();
    expect(q.get().error?.names).toEqual(['b', 'c']);
    await asked[0].say(made('a'));
    lock(false);
    await tick();
    expect(asked).toHaveLength(1);
    expect(heard.size).toBe(0);
  });
  it('51 nomes: aviso, e nenhum pedido', async () => {
    const q = createQueue(session());
    expect(q.add(Array.from({ length: 51 }, (_, i) => `n${i}`), offer, proc)).toBe(false);
    await tick();
    expect(q.get().error).toEqual({ text: 'No máximo 50 por vez; há 51.', names: [] });
    expect(asked).toEqual([]);
    expect(q.add(['a'], offer, proc)).toBe(true);
    expect(q.get().error).toBeNull();
  });
  it('o rascunho descartado: o que ainda não entrou não entra no próximo sem a pessoa pedir', async () => {
    lock('chat');
    const q = createQueue(session());
    q.add(['a'], offer, proc);
    callOff();
    lock(false);
    await tick();
    expect(asked).toEqual([]);
    expect(q.get().error).toEqual({ text: 'O rascunho foi descartado.', names: ['a'] });
  });
  it('o mesmo nome recusado em dois lugares: cada linha age sobre a sua', async () => {
    const q = createQueue(session()), other: Offer = { ...offer, place: { group: 'atacado' } };
    const no: Done = { ok: true, created: [], held: [{ name: 'Redis', why: 'alike', same: true, of: { id: 'x', name: 'Redis', type: 't' } }], also: [] };
    q.add(['Redis'], offer, proc); q.add(['Redis'], other, proc);
    await tick(); await asked[0].say(no); await asked[1].say(no);
    const [a, b] = q.get().held;
    q.insist(b.key);
    await tick();
    expect(asked[2].op).toMatchObject({ names: ['Redis'], group: 'atacado', distinct: true });
    expect(q.get().held).toEqual([a]);
    q.dismiss(a.key);
    expect(q.get().held).toEqual([]);
  });
});
