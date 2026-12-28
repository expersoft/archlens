// Font sizes, what a screen can show, and how much room a text takes.
import type { LaidEdge } from './types.ts';

export const FONT = { title: 20, meta: 15, desc: 15, edge: 15, band: 16, amName: 17 };
export const MIN_FONT = 15;            // smallest text that carries meaning (meta, descriptions, edge labels)
export const MIN_SCREEN_PX = 14;       // legibility target on screen
export const DEFAULT_RATIO = 16 / 9;
const CHAR = 0.56;                     // average glyph width / font size for system sans

export function wrap(text: string | null | undefined, fontSize: number, maxWidth: number, maxLines = 99): string[] {
  if (!text) return [];
  // "\n" forces a line break (e.g. business name + code name underneath)
  if (String(text).includes('\n')) {
    const lines = String(text).split('\n').flatMap(p => wrap(p, fontSize, maxWidth));
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,1}$/, '…'); }
    return lines;
  }
  const maxChars = Math.max(6, Math.floor(maxWidth / (fontSize * CHAR)));
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let w of words) {
    while (w.length > maxChars) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, maxChars - 1) + '-'); w = w.slice(maxChars - 1); }
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,1}$/, '…'); }
  return lines;
}
const textWidth = (lines: string[], size: number) => Math.max(0, ...lines.map(l => l.length * size * CHAR));
interface EdgeText { lines: string[]; w: number; h: number }

export function edgeLabel(e: Pick<LaidEdge, 'label' | 'technology' | 'step'>): EdgeText {
  const lines = [...wrap(e.step ? `${e.step}. ${e.label || ''}`.trim() : e.label, FONT.edge, 230, 3)];
  if (e.technology) lines.push(...wrap(`[${e.technology}]`, FONT.edge - 1, 230, 2));
  return { lines, w: Math.ceil(textWidth(lines, FONT.edge)) + 12, h: lines.length * 19 + 6 };
}
