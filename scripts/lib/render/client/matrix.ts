// The matrix of an impact view: every element that depends on the anchor or supports it, including the ones not drawn.
import { $, around, escH } from './dom.ts';
import { view } from './state.ts';
import { trace } from './trace.ts';
import { focusNode } from './zoom.ts';
import type { ViewData } from '../../render.ts';

export function matrixHtml(v: ViewData): string {
  const role = (r: string) => (({ dependent: 'depende', supporter: 'sustenta', both: 'ambos' } as Record<string, string>)[r] || r);
  // a "where" filter may leave the anchor out of the drawing; the summary map has no such node and brings its name
  const anchor = v.nodes[v.anchor!] || (v.summary?.anchor ? { name: v.summary.anchor } : null);
  let h = '<p style="color:var(--muted)">' + (anchor ? 'Âncora: <b>' + escH(anchor.name) + '</b>. ' : '') + '"Depende": impactado se a âncora falhar. "Sustenta": a âncora precisa dele.</p><table><thead><tr><th>Elemento</th><th>Tipo</th><th>Camada</th><th>Relação</th><th>Dist.</th><th>Caminho</th></tr></thead><tbody>';
  for (const r of v.matrix!) h += '<tr data-id="' + escH(r.id) + '"><td><b>' + escH(r.name) + '</b>' + (r.shown ? '' : ' <span class="chip">oculto na visão</span>') + '</td><td>' + escH(r.typeLabel) + '</td><td>' + escH(r.layerLabel) + '</td><td class="tag-' + r.role + '">' + role(r.role) + '</td><td>' + r.distance + '</td><td>' + r.path.map(p => escH(p.via) + ' → ' + escH(p.name)).join(' · ') + '</td></tr>';
  return h + '</tbody></table>';
}

export function renderMatrix(): void { if (view().matrix) $('.sheet-body').innerHTML = matrixHtml(view()); }

export function toggleMatrix(): void { if (!view().matrix) return; const s = $('.sheet'); s.hidden = !s.hidden; if (!s.hidden) renderMatrix(); }

export function initMatrix(): void {
  $('.sheet').addEventListener('click', e => { const tr = around<HTMLElement>(e, 'tr[data-id]'); if (tr && view().nodes[tr.dataset.id!]) { trace(tr.dataset.id!); focusNode(tr.dataset.id!); } });
}
