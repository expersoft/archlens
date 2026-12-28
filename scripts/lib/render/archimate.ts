// The shapes of the ArchiMate notation, and the frame of a grouping, which both notations draw.
import { seedOf, sketchOutline, sketchShape as handDrawn } from '../sketch.ts';
import { frameChipWidth } from '../layout.ts';
import { ELEMENT_TYPES } from '../registry.ts';
import { ICONS } from '../icons.ts';
import { MARK, changeClass, decorations, esc, f, rowMarks, sketchy, statusClass, textLines } from './svg.ts';
import type { Band, LaidFrame, LaidNode } from '../layout.ts';
import type { ElementType, Layer } from '../registry.ts';

export type AmShape = LaidNode & { type: ElementType; layer: Layer };
export const LAYER_VAR: Record<Layer, string> = { business: 'biz', application: 'app', technology: 'tech', physical: 'tech', motivation: 'mot', strategy: 'str', implementation: 'impl', other: 'oth' };

export const GROUP_COLORS = 8;

/** A grouping frame: tinted box, chip with the name (C4 also says "AGRUPAMENTO"), preview mark on the chip. */
export function groupFrame(fr: LaidFrame, compact: boolean): string {
  const c = seedOf(fr.id) % GROUP_COLORS;
  const sketchy = fr.status === 'draft' || fr.change === 'added';
  const cls = `gframe gc-${c}${sketchy ? ' sketchy' : ''}${fr.change ? ` ch-${fr.change}` : ''}`;
  const chipH = compact ? 36 : 56;
  const chipW = frameChipWidth(fr.name, compact, !!fr.change);
  const cx = fr.x + 14, cy = fr.y + 12;
  const mark = fr.change
    ? `<g class="mark m-${fr.change}"><circle cx="${f(cx + chipW - 18)}" cy="${f(cy + 18)}" r="11"/><text x="${f(cx + chipW - 18)}" y="${f(cy + 19)}" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle">${MARK[fr.change]}</text></g>`
    : '';
  return `<g class="${cls}" data-frame="${esc(fr.id)}">`
    + `<rect class="f-box" x="${f(fr.x)}" y="${f(fr.y)}" width="${f(fr.w)}" height="${f(fr.h)}" rx="18"/>`
    + (sketchy ? sketchOutline(fr.x, fr.y, fr.w, fr.h, 18, `frame:${fr.key ?? fr.id}`) : '')
    + `<g class="f-chip" tabindex="0" role="button" aria-label="Agrupamento ${esc(fr.name)}">`
    + `<rect x="${f(cx)}" y="${f(cy)}" width="${f(chipW)}" height="${chipH}" rx="10"/>`
    + `<circle class="f-dot" cx="${f(cx + 18)}" cy="${f(cy + 18)}" r="6"/>`
    + `<text class="f-name" x="${f(cx + 32)}" y="${f(cy + 19)}" font-size="17" dominant-baseline="middle">${esc(fr.name)}</text>`
    + (compact ? '' : `<text class="f-kind" x="${f(cx + 16)}" y="${f(cy + 42)}" font-size="15" dominant-baseline="middle">AGRUPAMENTO</text>`)
    + `${mark}</g></g>`;
}

export function amNode(n: AmShape, i: number, prefix: string): string {
  const { x, y, w, h } = n;
  const spec = ELEMENT_TYPES[n.type];
  const lv = LAYER_VAR[n.layer];
  const rx = spec.icon === 'service' ? h / 2 : spec.aspect === 'behavior' ? 14 : spec.icon === 'value-stream' ? 4 : 3;
  const cls = `node am${n.isParent ? ' parent' : ''} l-${lv}${n.whereFrame ? ' where-frame' : ''}${n.isAnchor ? ' anchor' : ''}${n.role ? ` r-${n.role}` : ''}${n.inferred ? ' inferred' : ''}${statusClass(n)}${sketchy(n) ? ' sketchy' : ''}${changeClass(n)}`;
  const icon = ICONS[spec.icon] ?? '';
  const nameTop = y + (h - n.lines.title.length * 22) / 2;
  const tip = `${n.name} — ${spec.label}${n.technology ? ` [${n.technology}]` : ''}${n.description ? `\n${n.description}` : ''}${n.nestTip ? `\n${n.nestTip}` : ''}`;
  let shape = `<rect class="shape" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(rx)}"/>`;
  if (sketchy(n)) shape = handDrawn(shape, n.id, { w, h });
  if (n.isParent) {
    // A nesting box: the element's own shape (lighter), name at the top left, icon at the top right; children on top.
    const shift = 26 * rowMarks(n);
    return `<g class="${cls}" data-node="${esc(n.id)}" data-distance="${n.distance ?? ''}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">`
      + shape
      + (icon ? `<g class="icon" transform="translate(${f(x + w - 36)},${f(y + 8)})">${icon}</g>` : '')
      + `<text class="title" x="${f(x + 14 + shift)}" y="${f(y + 28)}" font-size="17" font-weight="650">${esc(n.name)}</text>`
      + decorations(n, prefix, 'left') + '</g>';
  }
  return `<g class="${cls}" data-node="${esc(n.id)}" data-distance="${n.distance ?? ''}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">`
    + shape
    + (icon ? `<g class="icon" transform="translate(${f(x + w - 36)},${f(y + 8)})">${icon}</g>` : '')
    + textLines(n.lines.title, x + w / 2 - 6, nameTop, 17, 22, 'title', 650)
    + (n.distance !== null && n.distance !== undefined && !n.isAnchor ? `<text class="dist" x="${f(x + 10)}" y="${f(y + h - 8)}" font-size="15">${n.role === 'dependent' ? '↑' : n.role === 'supporter' ? '↓' : '↕'}${n.distance}</text>` : '')
    + decorations(n, prefix, 'left') + '</g>';
}

export function band(b: Band, layers: Layer[]): string {
  const lv = LAYER_VAR[b.layer];
  const cy = b.y + b.height / 2;
  return `<g class="band b-${lv}" data-layer="${b.layer}" style="--b:${layers.indexOf(b.layer)}"><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.width)}" height="${f(b.height)}"/>`
    + (b.vertical ? `<text x="${f(b.x + b.width / 2)}" y="28" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle">${esc(b.label.toUpperCase())}</text></g>` : `<text x="28" y="${f(cy)}" font-size="16" font-weight="700" text-anchor="middle" dominant-baseline="middle" transform="rotate(-90 28 ${f(cy)})">${esc(b.label.toUpperCase())}</text></g>`);
}
