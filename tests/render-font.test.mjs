// The font of the page: in the page itself, once, with nothing asked of the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeModel } from '../scripts/lib/model.ts';
import { resolveView } from '../scripts/lib/query.ts';
import { layoutView } from '../scripts/lib/layout.ts';
import { renderHtml } from '../scripts/lib/render.ts';
import { asBase } from './helpers.mjs';

const FONTS = new URL('../scripts/lib/render/fonts/', import.meta.url);

test('a página leva a Atkinson 400 e 700 em data:, uma vez só, e a usa em tudo', async () => {
  const m = normalizeModel(asBase(JSON.parse(readFileSync(new URL('./fixtures/shop.json', import.meta.url), 'utf8'))));
  const views = [await layoutView(resolveView(m, { key: 'k', notation: 'c4', level: 'container', scope: 'loja' })), await layoutView(resolveView(m, { key: 'l', notation: 'c4', level: 'landscape' }))];
  for (const embed of [false, true]) {
    const html = renderHtml({ title: 't', views, embed });
    const faces = [...html.matchAll(/@font-face\{font-family:"Atkinson Hyperlegible Next";font-weight:(\d+);src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\("woff2"\)\}/g)];
    assert.deepEqual(faces.map(f => f[1]), ['400', '700']);
    for (const [, weight, data] of faces) assert.ok(Buffer.from(data, 'base64').equals(readFileSync(new URL(`atkinson-hyperlegible-next-latin-${weight}-normal.woff2`, FONTS))), weight);
    assert.equal(html.replace(/<script[\s\S]*?<\/script>/g, '').split('@font-face').length - 1, 2, 'uma vez por página, não por visão');
    assert.match(html, /html,body\{[^}]*font:15px\/1\.4 "Atkinson Hyperlegible Next",system-ui/);
  }
});

test('a licença acompanha a fonte', () => {
  const ofl = readFileSync(new URL('OFL.txt', FONTS), 'utf8');
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(ofl, /Atkinson Hyperlegible Next Project Authors/);
});
