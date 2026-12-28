// What is at half strength in the lens must still be read: its contrast, from the colors of the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CSS } from '../scripts/lib/render/styles.ts';

const tokens = block => Object.fromEntries([...block.matchAll(/--([\w-]+):(#[0-9a-f]{6})\b/gi)].map(m => [m[1], m[2]]));
const [light, dark] = [...CSS.matchAll(/:root[^{]*\{([\s\S]*?)\n\}/g)].map(m => tokens(m[1]));
const THEMES = { claro: light, escuro: { ...light, ...dark } };
const FILLS = [
  ...['person', 'system', 'container', 'component', 'external'].map(k => [`c4-${k}`, 'bg']),
  ...['biz', 'app', 'tech', 'mot', 'str', 'impl', 'oth'].map(k => [k, `band-${k}`]),
];
const rgb = c => [1, 3, 5].map(i => Number.parseInt(c.slice(i, i + 2), 16));
const mix = (over, under, alpha) => rgb(over).map((c, i) => alpha * c + (1 - alpha) * rgb(under)[i]);
const luminance = c => {
  const [r, g, b] = c.map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('o texto em meia força passa de 4,5:1 em todo tipo C4 e toda camada, nos dois temas', () => {
  const half = Number(/\.dimming \.node\.far \.shape[^{]*\{opacity:([\d.]+)\}/.exec(CSS)?.[1]);
  assert.equal(half, 0.45);
  assert.match(CSS, /\.dimming \.node\.far>text\{fill:var\(--ink\);opacity:1\}/);
  for (const [name, t] of Object.entries(THEMES)) for (const [fill, under] of FILLS) {
    const got = contrast(rgb(t.ink), mix(t[fill], t[under], half));
    assert.ok(got >= 4.5, `${name} ${fill}: ${got.toFixed(2)}`);
  }
});
