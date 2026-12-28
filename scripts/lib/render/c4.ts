// The shapes of the C4 notation.
import { sketchShape as handDrawn } from '../sketch.ts';
import { changeClass, decorations, esc, f, sketchy, statusClass, textLines } from './svg.ts';
import type { LaidBoundary, LaidNode } from '../layout.ts';

export type C4Shape = LaidNode & { lines: Required<LaidNode['lines']>; headH: number; topH: number };

export function c4Node(n: C4Shape, i: number, prefix: string): string {
  const { x, y, w, h } = n;
  const kind = n.external ? 'external' : n.c4Kind === 'softwareSystem' ? 'system' : n.c4Kind;
  const cls = `node c4 k-${kind}${n.isFocus ? ' focus' : ''}${n.isScope ? ' scope' : ''}${n.inferred ? ' inferred' : ''}${statusClass(n)}${sketchy(n) ? ' sketchy' : ''}${changeClass(n)}`;
  let shape: string;
  if (n.c4Kind === 'person') {
    shape = `<circle class="shape" cx="${f(x + w / 2)}" cy="${f(y + 30)}" r="28"/><rect class="shape" x="${f(x)}" y="${f(y + 50)}" width="${f(w)}" height="${f(h - 50)}" rx="34"/>`;
  } else if (n.queue) {
    // Message queue/topic: horizontal cylinder (C4-PlantUML ContainerQueue).
    const rx = 16, ry = h / 2;
    shape = `<path class="shape" d="M${f(x + rx)},${f(y)} h${f(w - 2 * rx)} a${rx},${f(ry)} 0 0,1 0,${f(h)} h${f(-(w - 2 * rx))} a${rx},${f(ry)} 0 0,1 0,${f(-h)} z"/>`
      + `<path class="rim" d="M${f(x + w - rx)},${f(y)} a${rx},${f(ry)} 0 0,0 0,${f(h)}"/>`;
  } else if (n.database) {
    const ry = 13;
    shape = `<path class="shape" d="M${f(x)},${f(y + ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0 a${f(w / 2)},${ry} 0 0,0 ${f(-w)},0 v${f(h - 2 * ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0 v${f(-(h - 2 * ry))}"/>`
      + `<path class="rim" d="M${f(x)},${f(y + ry)} a${f(w / 2)},${ry} 0 0,0 ${f(w)},0"/>`;
  } else {
    shape = `<rect class="shape" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="12"/>`;
  }
  if (sketchy(n)) shape = handDrawn(shape, n.id, { w, h });
  const L = n.lines;
  const content = L.title.length * 25 + 6 + L.meta.length * 19 + (L.desc.length ? 10 + L.desc.length * 19 : 0);
  const top = y + n.headH + n.topH + (h - n.headH - n.topH - content) / 2 + (n.c4Kind === 'person' ? 4 : 0);
  const cx = x + w / 2;
  let t = textLines(L.title, cx, top, 20, 25, 'title', 700);
  t += textLines(L.meta, cx, top + L.title.length * 25 + 6, 15, 19, 'meta');
  if (L.desc.length) t += textLines(L.desc, cx, top + L.title.length * 25 + 6 + L.meta.length * 19 + 10, 15, 19, 'desc');
  const tip = `${n.name}${n.c4Label === '' ? '' : ` [${n.c4Label}${n.technology ? `: ${n.technology}` : ''}]`}${n.description ? `\n${n.description}` : ''}`;
  return `<g class="${cls}" data-node="${esc(n.id)}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(tip)}">${shape}${t}${decorations(n, prefix)}</g>`;
}

export function c4Boundary(b: LaidBoundary): string {
  return `<g class="boundary" data-boundary="${esc(b.id)}"><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx="16"/>`
    + `<text class="b-title" x="${f(b.x + 22)}" y="${f(b.y + 16)}" font-size="20" font-weight="700" dominant-baseline="hanging">${esc(b.name)}</text>`
    + `<text class="b-meta" x="${f(b.x + 22)}" y="${f(b.y + 40)}" font-size="15" dominant-baseline="hanging">[${esc(b.c4Label)}]</text></g>`;
}
