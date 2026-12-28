// The texts around the drawing: legend, glossary and the questions about the view itself.
import { LAYER_LABELS } from '../registry.ts';
import { GLOSSARY } from '../explain.ts';
import { seedOf, sketchShape as handDrawn } from '../sketch.ts';
import { EDGE_STYLE } from './edges.ts';
import { INFERRED, esc } from './svg.ts';
import { GROUP_COLORS, LAYER_VAR } from './archimate.ts';
import type { LaidView } from '../layout.ts';
import type { EdgeType } from './edges.ts';

// A tiny inline SVG line drawn with the same markers/dashes as the diagram (markers from the global "lg" defs).
function relSample(type: EdgeType, { derived = false, accessType }: { derived?: boolean; accessType?: string } = {}): string {
  const st = EDGE_STYLE[type] ?? {};
  let start = st.start, end = st.end;
  if (type === 'access' && accessType === 'readwrite') start = 'open-s';
  const dash = derived ? '12 7' : st.dash;
  return `<svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><line x1="${start ? 20 : 4}" y1="10" x2="${end ? 44 : 60}" y2="10" stroke="var(--edge)" stroke-width="2.4"${dash ? ` stroke-dasharray="${dash}"` : ''}${derived ? ' opacity=".75"' : ''}${start ? ` marker-start="url(#lg-${start}-base)"` : ''}${end ? ` marker-end="url(#lg-${end}-base)"` : ''}/></svg>`;
}

export function legend(v: LaidView): string {
  const items: string[] = [];
  if (v.notation === 'c4') {
    const kinds = new Map<string | null | undefined, string | null | undefined>();
    for (const n of v.nodes) if (n.c4Label !== '') kinds.set(n.external ? 'external' : n.c4Kind, n.external ? 'Externo' : n.c4Label);
    for (const [k, l] of kinds) items.push(`<li><i class="sw c4-${k === 'softwareSystem' ? 'system' : k}"></i>${esc(l)}</li>`);
    if (v.nodes.some(n => n.queue)) items.push(`<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><path d="M8,2 h48 a6,8 0 0,1 0,16 h-48 a6,8 0 0,1 0,-16 z M56,2 a6,8 0 0,0 0,16" fill="var(--c4-container)" stroke="var(--edge)" stroke-width="1.4"/></svg><span><b>fila / tópico</b> — mensageria (publica → tópico ← consome)</span></li>`);
    items.push(v.summary
      ? '<li><i class="ln dash"></i><span><b>ligações</b> — entre as duas unidades, somados os dois sentidos</span></li>'
      : `<li>${relSample('uses')}<span><b>usa</b> — consumidor → provedor</span></li>`);
  } else {
    for (const l of v.layers!) items.push(`<li><i class="sw am-${LAYER_VAR[l]}"></i>${esc(LAYER_LABELS[l])}</li>`);
    for (const t of [...new Set(v.edges.map(e => e.type))]) {
      const g = GLOSSARY.types[t];
      items.push(`<li>${relSample(t)}<span><b>${esc(g?.label ?? t)}</b> — ${esc(g?.reading.split(':')[1]?.split('.')[0]?.trim() ?? '')}</span></li>`);
    }
    if (v.edges.some(e => e.derived)) items.push(`<li>${relSample('serving', { derived: true })}<span><b>derivada</b> — via elementos ocultos</span></li>`);
  }
  if (v.frames?.length) {
    items.push(`<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><g class="gframe gc-${seedOf(v.frames[0].id) % GROUP_COLORS}"><rect class="f-box" x="3" y="2" width="58" height="16" rx="5"/></g></svg><span><b>agrupamento</b> — moldura dos membros de uma plataforma ou grupo</span></li>`);
  }
  if (v.nodes.some(n => n.status === 'draft') || v.edges.some(e => e.status === 'draft')) {
    items.push(`<li><svg class="sample sketch-sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true">${handDrawn('<rect class="shape" x="4" y="3" width="56" height="14" rx="3"/>', 'legend', { w: 56, h: 14 })}</svg><span><b>rascunho</b> — em discussão (draft)</span></li>`);
  }
  const markSample = (cls: string, glyph: string) => `<svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><g class="mark ${cls}"><circle cx="32" cy="10" r="9"/><text x="32" y="11" font-size="13" font-weight="700" text-anchor="middle" dominant-baseline="middle">${glyph}</text></g></svg>`;
  if (v.nodes.some(n => n.status === 'planned')) {
    items.push('<li><svg class="sample" viewBox="0 0 64 20" width="64" height="20" aria-hidden="true"><rect x="4" y="3" width="56" height="14" rx="3" fill="none" stroke="var(--edge)" stroke-width="2" stroke-dasharray="9 4"/></svg><span><b>planejado</b> — ainda não existe</span></li>');
  }
  if (v.nodes.some(n => n.inferred)) items.push(`<li>${markSample('m-inferred', INFERRED)}<span><b>inferido</b> — deduzido, falta confirmar</span></li>`);
  if (v.pending?.length || [...v.nodes, ...v.edges].some(x => x.change || x.pending?.length)) {
    items.push('<li><b>mudanças da prévia</b></li>',
      `<li>${markSample('m-added', '+')}<span>novo neste delta (em esboço)</span></li>`,
      `<li>${markSample('m-changed', '~')}<span>alterado (contorno em esboço)</span></li>`,
      `<li>${markSample('m-removed', '−')}<span>removido ou desativado (riscado)</span></li>`,
      `<li>${markSample('m-pending', '?')}<span>decisão pendente no plano</span></li>`);
  }
  if (v.summary) return `<ul>${items.join('')}</ul>`;
  return `<ul>${items.join('')}</ul><button class="linkish" data-act="glossary">Como ler as relações?</button>`;
}

export function glossaryHtml(types: Set<EdgeType>): string {
  const order: EdgeType[] = ['uses', 'serving', 'realization', 'assignment', 'access', 'composition', 'aggregation', 'triggering', 'flow', 'influence', 'specialization', 'association'];
  const shown = order.filter(t => types.has(t));
  const rest = order.filter(t => !types.has(t));
  const entry = (t: EdgeType) => {
    const g = GLOSSARY.types[t];
    return `<article id="gl-${t}" class="gl-entry"><header>${relSample(t, { accessType: t === 'access' ? 'readwrite' : undefined })}<h4>${esc(g.label)}</h4></header>`
      + `<p>${esc(g.meaning)}</p><p class="gl-read">${esc(g.reading)}</p><p class="gl-ex">Ex.: ${esc(g.example)}</p><p class="gl-not">${esc(g.notation)}</p></article>`;
  };
  return `<section id="glossary"><h3>Como ler as relações</h3>`
    + `<div class="gl-grid">${shown.map(entry).join('')}</div>`
    + (rest.length ? `<details><summary>Outras relações ArchiMate</summary><div class="gl-grid">${rest.map(entry).join('')}</div></details>` : '')
    + `<article class="gl-entry gl-derived"><header>${relSample('serving', { derived: true })}<h4>relação derivada</h4></header><p>${esc(GLOSSARY.derived)}</p></article>`
    + `<h3>Confusões comuns</h3><dl class="gl-faq">${GLOSSARY.confusions.map(c => `<dt>${esc(c.q)}</dt><dd>${esc(c.a)}</dd>`).join('')}</dl></section>`;
}

/** The questions about the view itself (they have no box to sit on): a label in the corner that opens the list. */
export function viewPending(v: LaidView): string {
  if (!v.pending?.length) return '';
  const n = v.pending.length;
  return `<div class="view-pending"><details><summary><i aria-hidden="true">?</i>${n === 1 ? '1 decisão pendente nesta visão' : `${n} decisões pendentes nesta visão`}</summary></details>`
    + `<ul>${v.pending.map(q => `<li>${esc(q.question)}</li>`).join('')}</ul></div>`;
}
