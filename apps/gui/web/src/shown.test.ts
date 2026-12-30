import { expect, it } from 'vitest';
import { INITIAL_SHOWN, shownReducer, type ShownEvent, type ShownState } from './shown';

const at = (shown: ShownState['shown'], changes = true, rev = 1): ShownState => ({ shown, rev, changes });
const ROWS: [string, ShownState, ShownEvent, ShownState][] = [
  ['mudança nova em Gravado', at('saved'), { type: 'draft', rev: 2, changes: true }, at('draft', true, 2)],
  ['mudança nova em Com mudanças', at('draft'), { type: 'draft', rev: 2, changes: true }, at('draft', true, 2)],
  ['mudança nova em Lado a lado', at('side'), { type: 'draft', rev: 2, changes: true }, at('side', true, 2)],
  ['o mesmo rascunho de novo', at('saved'), { type: 'draft', rev: 1, changes: true }, at('saved')],
  ['o rascunho ficou sem mudanças', at('side'), { type: 'draft', rev: 2, changes: false }, at('saved', false, 2)],
  ['escolher com mudanças', at('saved'), { type: 'pick', shown: 'side' }, at('side')],
  ['escolher sem mudanças', at('saved', false), { type: 'pick', shown: 'draft' }, at('saved', false)],
  ['editar em Gravado', at('saved'), { type: 'edit' }, at('draft')],
  ['editar em Lado a lado', at('side'), { type: 'edit' }, at('side')],
  ['editar sem mudanças', at('saved', false), { type: 'edit' }, at('saved', false)],
  ['trocar de base', at('side', true, 9), { type: 'base' }, INITIAL_SHOWN],
];
it.each(ROWS)('%s', (_name, from, event, to) => { expect(shownReducer(from, event)).toEqual(to); });

it('escolher Gravado vale até a próxima mudança', () => {
  const picked = shownReducer(at('draft'), { type: 'pick', shown: 'saved' });
  const same = shownReducer(picked, { type: 'draft', rev: 1, changes: true });
  expect(same.shown).toBe('saved');
  expect(shownReducer(same, { type: 'draft', rev: 2, changes: true }).shown).toBe('draft');
});
