import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { PlanDialog } from './PlanDialog';

function Host() {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)}>Ver o plano</button>{open && <PlanDialog text={'# Plano\n\n**Um** passo'} onClose={() => setOpen(false)} />}</>;
}
beforeEach(() => localStorage.clear());

it('mostra o plano formatado ou em texto, prende o Tab, lembra a escolha e devolve o foco', async () => {
  const { unmount } = render(<Host />);
  await userEvent.click(screen.getByRole('button', { name: 'Ver o plano' }));
  const dialog = screen.getByRole('dialog', { name: 'Plano' });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(screen.getByText('Um').tagName).toBe('STRONG');
  await userEvent.click(screen.getByRole('button', { name: 'Texto' }));
  expect(dialog.querySelector('pre')!.textContent).toBe('# Plano\n\n**Um** passo');
  for (let i = 0; i < 5; i++) { await userEvent.tab(); expect(dialog.contains(document.activeElement)).toBe(true); }
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ver o plano' }));
  unmount();
  render(<Host />);
  await userEvent.click(screen.getByRole('button', { name: 'Ver o plano' }));
  expect(screen.getByRole('dialog').querySelector('pre')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
