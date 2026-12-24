/** A base abre na página inicial: vai à GUI e abre o panorama, para os testes que partem do diagrama. */
export async function abrirPanorama(page, url) {
  if (url) await page.goto(url);
  await page.getByRole('button', { name: 'Panorama da empresa' }).click();
}
