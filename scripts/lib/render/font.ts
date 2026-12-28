// The font of the page, the same as the GUI's, in the page itself: it loads nothing from the network, and an exported drawing carries it.
// The files come from @fontsource (npm run vendor-font), latin only: any other character falls back to the font of the system.
import { readFileSync } from 'node:fs';

const face = (weight: number) => {
  const data = readFileSync(new URL(`./fonts/atkinson-hyperlegible-next-latin-${weight}-normal.woff2`, import.meta.url)).toString('base64');
  return `@font-face{font-family:"Atkinson Hyperlegible Next";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
};
export const FONT_CSS = [400, 700].map(face).join('\n');
