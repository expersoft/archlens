import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ShownPicker } from './ShownPicker';

it('diz o que a tela mostra e troca; busy marca aria-busy e não perde o foco', async () => {
  const onPick = vi.fn();
  const { rerender } = render(<ShownPicker shown="saved" busy={false} onPick={onPick} />);
  const group = screen.getByRole('group', { name: 'O que mostrar' });
  const buttons = () => screen.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  expect(buttons()).toEqual([['Gravado', 'true'], ['Com mudanças', 'false'], ['Lado a lado', 'false']]);
  expect(group.getAttribute('aria-busy')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Com mudanças' }));
  expect(onPick).toHaveBeenCalledWith('draft');
  rerender(<ShownPicker shown="saved" busy onPick={onPick} />);
  expect(group.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Com mudanças' }));
  rerender(<ShownPicker shown="side" busy={false} onPick={onPick} />);
  expect(buttons().map(([, on]) => on)).toEqual(['false', 'false', 'true']);
});
