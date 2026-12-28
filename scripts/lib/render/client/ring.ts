// The ring around a node: amber with a halo on the selected one ('lens'), plain on the anchor or the focus of the view ('anchor').
// It is a thick copy of the shape behind it, cut by a mask to what is outside: a nesting box lets what is behind it through.
import { $, $$ } from './dom.ts';
import { state, svgOf } from './state.ts';

type Kind = 'lens' | 'anchor';
/** Room for the halo around the drawing, which may start at its very edge. */
const MARGIN = 40;

function add(parent: Element, name: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  parent.append(el);
  return el;
}

export function drawRing(node: SVGElement, kind: Kind): void {
  if ($(`.ring.${kind}`, node)) return;
  const svg = node.closest('svg')!, view = svg.closest<HTMLElement>('.view')!.dataset.index;
  const shapes = $$('.shape', node);
  const copies = (parent: Element, attrs: Record<string, string | number>) => {
    for (const shape of shapes) {
      const copy = shape.cloneNode() as SVGElement;
      copy.removeAttribute('class');
      for (const [k, v] of Object.entries(attrs)) copy.setAttribute(k, String(v));
      parent.append(copy);
    }
  };
  const ring = add(node, 'g', { class: `ring ${kind}`, 'data-of': node.dataset.node!, 'aria-hidden': 'true' });
  if (kind === 'lens' && !node.classList.contains('parent')) {
    // under the lines, or it covers the tips of the ones that arrive; a nesting box already is. Out of the node, it is as weak as the node by itself
    $('.edges', svg).before(ring);
    if (node.matches('.st-deprecated,.ch-removed,.ch-retired,.where-frame')) ring.classList.add('weak');
  } else node.prepend(ring);
  const id = `v${view}-ring-${kind}-${$$('.node', svg).indexOf(node)}`;
  // in the units of the drawing: a percentage would be of what the zoom shows
  const area = { x: -MARGIN, y: -MARGIN, width: +svg.dataset.w! + 2 * MARGIN, height: +svg.dataset.h! + 2 * MARGIN };
  const mask = add(ring, 'mask', { id, maskUnits: 'userSpaceOnUse', ...area });
  add(mask, 'rect', { ...area, fill: '#fff' });
  copies(mask, { fill: '#000', stroke: '#000', 'stroke-width': 2 }); // the shape and the outer half of its border
  const seen = add(ring, 'g', { mask: `url(#${id})` });
  if (kind === 'lens') copies(seen, { class: 'ring-halo' });
  copies(seen, { class: 'ring-line' });
}

/** Takes the amber ring away; the plain ones stay with the drawing. */
export function clearRing(svg: SVGElement): void { $$('.ring.lens', svg).forEach(r => r.remove()); }

export function initRings(): void {
  for (const section of state.sections) $$('.node.anchor, .node.focus', svgOf(section)).forEach(n => drawRing(n, 'anchor'));
}
