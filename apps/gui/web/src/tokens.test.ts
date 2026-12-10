import { describe, expect, it } from 'vitest';
// @ts-expect-error o pacote não traz @types/node
import { readFileSync } from 'node:fs';

const dir = (import.meta as unknown as { dirname: string }).dirname;
const css = readFileSync(`${dir}/styles.css`, 'utf8');

const LIGHT = {
  bg: '#F3F4F2', panel: '#FFFFFF', line: '#DDE0E3', muted: '#5F6670', ink: '#22262B', sel: '#E8A33D',
  'sel-soft': '#FBF1DF', 'sel-ink': '#5C3D06', seg: '#E9EBEC', 'line-strong': '#80878F', 'sel-line': '#B26F00',
};
const DARK = {
  bg: '#16191D', panel: '#1E2227', line: '#353B42', muted: '#9AA1AB', ink: '#E8EAED', sel: '#E8A33D',
  'sel-soft': '#33270F', 'sel-ink': '#F2D49A', seg: '#2A2F35', 'line-strong': '#737A83', 'sel-line': '#E8A33D',
};

/** Valores dos tokens do bloco que começa em `start` (até a chave que fecha). */
function tokens(start: string) {
  const at = css.indexOf(start);
  expect(at).toBeGreaterThanOrEqual(0);
  const block = css.slice(at, css.indexOf('}', at));
  return Object.fromEntries(
    Object.keys(LIGHT).map((n) => [n, new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})(?![0-9a-fA-F])`).exec(block)?.[1]?.toUpperCase()]),
  );
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('tokens da identidade', () => {
  it('tokens do tema claro', () => {
    expect(tokens(':root{--bg')).toEqual(LIGHT);
  });
  it('tokens do tema escuro', () => {
    expect(tokens(':root[data-theme="dark"]{--bg')).toEqual(DARK);
  });
  it('contraste', () => {
    for (const t of [LIGHT, DARK]) {
      for (const fg of [t.ink, t.muted]) for (const bg of [t.panel, t.bg]) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t['sel-ink'], t['sel-soft'])).toBeGreaterThanOrEqual(4.5);
      for (const bg of [t.panel, t.bg, t.seg]) expect(contrast(t['line-strong'], bg)).toBeGreaterThanOrEqual(3);
      for (const bg of [t.panel, t.bg, t['sel-soft']]) expect(contrast(t['sel-line'], bg)).toBeGreaterThanOrEqual(3);
    }
  });
  it('indicadores de estado em traço usam --sel-line (o --sel, 2:1, fica para preenchimentos)', () => {
    const thin = [...css.matchAll(/(?:border[a-z-]*|box-shadow|outline[a-z-]*)\s*:[^;}]*var\(--(?:sel|accent)\)/g)].map((m) => m[0]);
    expect(thin).toEqual([]);
  });
  it('item ativo em lista: fundo --sel-soft e barra de 3 px em --sel-line', () => {
    const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    for (const sel of ['.explorer .views button.on', '.history button.on', '.tree>li>div.sel']) {
      expect(rule(sel), sel).toContain('background:var(--sel-soft)');
      expect(rule(sel), sel).toContain('box-shadow:inset 3px 0 0 var(--sel-line)');
    }
    expect(rule('.screen-conflict')).toContain('var(--sel-line)');
    expect(rule('.plan-chat .turn .acts button.on')).toMatch(/var\(--line-strong\)/);
  });
  it('sem enfeite âmbar no hover', () => {
    expect(css).not.toMatch(/:hover[^{]*\{[^}]*var\(--(?:sel|accent)\)/);
  });
  it('sem regras mortas', () => {
    for (const dead of ['.top .nest', '.dp .kind', '.ph{']) expect(css).not.toContain(dead);
  });
  it('sem caixa alta', () => {
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
  });
  it('foco visível', () => {
    expect(css).toContain(':focus-visible{outline:2px solid var(--sel-line);outline-offset:2px}');
    expect(css).not.toMatch(/outline:\s*(0|none)/);
  });
  it('a licença OFL das duas famílias acompanha as fontes no build', () => {
    const ofl = readFileSync(`${dir}/../public/fonts/OFL.txt`, 'utf8');
    expect(ofl).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(ofl).toContain('Atkinson Hyperlegible Next Project Authors');
    expect(ofl).toContain('Atkinson Hyperlegible Mono Project Authors');
  });
  it('fonte', () => {
    const body = /(?:^|\n)body\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(body).toMatch(/font:[^;]*'Atkinson Hyperlegible Next'/);
    expect(body.indexOf("'Atkinson Hyperlegible Next'")).toBeLessThan(body.indexOf('system-ui'));
  });
});
