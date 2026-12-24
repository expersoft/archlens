// Só para os testes: a base abre na página inicial, e quem depende de uma visão aberta passa por aqui.
import { fireEvent, screen } from '@testing-library/react';

/** Clica em "Panorama da empresa" e espera a visão. */
export async function openPanorama() {
  fireEvent.click(await screen.findByRole('button', { name: 'Panorama da empresa' }));
  await screen.findByRole('navigation', { name: 'Trilha' });
}
