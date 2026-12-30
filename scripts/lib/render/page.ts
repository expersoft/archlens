// The page: every view drawn, the data and the script in one self-contained HTML, with the policy that lets only that script run.
import { createHash } from 'node:crypto';
import { MIN_SCREEN_PX } from '../layout.ts';
import { summaryNote } from '../view-summary.ts';
import { amNode, band, groupFrame } from './archimate.ts';
import { c4Boundary, c4Node } from './c4.ts';
import { edge } from './edges.ts';
import { esc, markerDefs } from './svg.ts';
import { viewData } from './view-data.ts';
import { glossaryHtml, legend, viewPending } from './legend.ts';
import { CSS, EMBED_CSS, FAILED_CSS, PENDING_CSS, SUMMARY_CSS } from './styles.ts';
import { FONT_CSS } from './font.ts';
import { CLIENT } from './client.gen.ts';
import type { LaidNode, LaidView } from '../layout.ts';
import type { C4Shape } from './c4.ts';
import type { AmShape } from './archimate.ts';

function viewSvg(v: LaidView, idx: number): string {
  const prefix = `v${idx}`;
  const W = Math.ceil(v.width), H = Math.ceil(v.height);
  const showLabels = v.edgeLabels ?? v.notation === 'c4';
  const parts: string[] = [];
  const frames = (v.frames ?? []).map(fr => groupFrame(fr, v.notation === 'archimate'));
  if (v.notation === 'c4') parts.push(...frames, ...v.boundaries.map(c4Boundary));
  else parts.push(...v.bands.map(b => band(b, v.layers!)), ...frames);
  const edges = v.edges.map(e => edge(e, prefix, showLabels)).join('');
  // nesting boxes before their descendants, so children are drawn on top
  const depthOf = new Map<string, number>();
  const byId = new Map(v.nodes.map(n => [n.id, n]));
  const depth = (n: LaidNode): number => (depthOf.has(n.id) ? depthOf.get(n.id)! : (depthOf.set(n.id, n.nestedIn && byId.has(n.nestedIn) ? depth(byId.get(n.nestedIn)!) + 1 : 0), depthOf.get(n.id)!));
  const ordered = [...v.nodes].sort((a, b) => depth(a) - depth(b));
  // nesting boxes go under the edges (an edge inside a box is not covered by its fill); one --i sequence for both groups
  // the layout of each notation fills in what its shapes read
  const draw = (n: LaidNode, i: number) => v.notation === 'c4' ? c4Node(n as C4Shape, i, prefix) : amNode(n as AmShape, i, prefix);
  const parents = ordered.map((n, i) => n.isParent ? draw(n, i) : '').join('');
  const nodes = ordered.map((n, i) => n.isParent ? '' : draw(n, i)).join('');
  return `<svg class="diagram n-${v.notation}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" data-w="${W}" data-h="${H}" role="img" aria-label="${esc(v.title)}" xmlns="http://www.w3.org/2000/svg">`
    + markerDefs(prefix)
    + `<rect class="bgrect" x="0" y="0" width="${W}" height="${H}"/>`
    + `<g class="content">${parts.join('')}${parents ? `<g class="nodes parents">${parents}</g>` : ''}<g class="edges">${edges}</g><g class="nodes">${nodes}</g></g></svg>`;
}

/** The saved base a page came from: its revision and date (shown), and the hash of what the page depends on (see outputs.ts). */
export interface PageSource { revision: number; updated?: string; version: string }

// `docs`: id -> safe HTML (node-doc.docToHtml). Kept once per node, in a block of its own after the page script (the browser
// reaches it with the diagram already up) that is parsed only when a drawer opens, and only for nodes in some view; the
// embed has no drawer, so it never carries them.
// `failed` ({ title, reason }): the views left out of the page, listed in a fixed notice.
// `source`: shown and stamped only on a page of a saved base, never on an embed or a preview.
export function renderHtml({ title, subtitle = '', views, preview, embed = false, docs, failed = [], source }: {
  title: string; subtitle?: string; views: LaidView[]; preview?: { label: string }; embed?: boolean; docs?: Record<string, string>; failed?: { title: string; reason: string }[];
  source?: PageSource;
}): string {
  const from = embed || preview ? undefined : source;
  const about = [subtitle, ...(from ? [`revisão ${from.revision}`, from.updated] : [])].filter(Boolean).join(' · ');
  const data = views.map(viewData);
  const inViews = new Set(views.flatMap(v => v.nodes.map(n => n.id)));
  const pageDocs = embed ? {} : Object.fromEntries(Object.entries(docs ?? {}).filter(([id, h]) => inViews.has(id) && h));
  const json = JSON.stringify({ title, minScreenPx: MIN_SCREEN_PX, views: data, ...(embed ? { embed: true } : {}) }).replace(/</g, '\\u003c');
  const docsBlock = Object.keys(pageDocs).length ? `<script id="archlens-docs" type="application/json">${JSON.stringify(pageDocs).replace(/</g, '\\u003c')}</script>` : '';
  const sections = views.map((v, i) => `<section class="view" data-view="${esc(v.key)}" data-index="${i}"${i ? ' hidden' : ''}>${viewSvg(v, i)}<div class="legend" hidden>${legend(v)}</div>${v.summary && !embed ? `<div class="summary-note" role="note">${esc(summaryNote(v.summary))}</div>` : ''}${viewPending(v)}</section>`).join('');
  const options = views.map((v, i) => `<option value="${esc(v.key)}"${i ? '' : ' selected'}>${i + 1}. ${esc(v.title)}</option>`).join('');
  // Embed: the bar is gone, so its height is zero.
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${DIAGRAM_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">${from ? `\n<meta name="archlens-source" content="revision=${from.revision} version=${esc(from.version)}">` : ''}
<title>${esc(title)}</title>
<style>${CSS}</style>${embed ? `\n<style>${EMBED_CSS}</style>` : ''}${views.some(v => v.summary) ? `\n<style>${SUMMARY_CSS}</style>` : ''}${views.some(v => v.pending?.length) ? `\n<style>${PENDING_CSS}</style>` : ''}${failed.length ? `\n<style>${FAILED_CSS}</style>` : ''}
<style>${FONT_CSS}</style>
</head>
<body${preview ? ' class="preview"' : ''}>
${embed ? '' : `<header class="bar">
  <div class="brand"><strong>${esc(title)}</strong>${about ? `<span>${esc(about)}</span>` : ''}</div>
  <nav class="views">
    <button data-act="prev" title="Visão anterior (←)">‹</button>
    <select id="viewSelect" aria-label="Visão">${options}</select>
    <button data-act="next" title="Próxima visão (→)">›</button>
  </nav>
  <div class="tools">
    <button data-act="play" title="Animar (espaço)">▶ Animar</button>
    <button data-act="flow" title="Partículas de fluxo (A)">Fluxo</button>
    <button data-act="labels" title="Rótulos das relações (R)">Rótulos</button>
    <button data-act="matrix" title="Matriz de impacto (M)" hidden>Matriz</button>
    <button data-act="legend" title="Legenda (L)">Legenda</button>
    <button data-act="fit" title="Ajustar à largura (0)">Ajustar</button>
    <button data-act="theme" title="Tema claro/escuro (T)">Tema</button>
    <button data-act="export" title="Exportar SVG / PNG (E)">Exportar</button>
    <button data-act="present" class="primary" title="Modo apresentação (P)">Apresentar</button>
  </div>
</header>
`}${preview ? `<div class="preview-banner" role="status">PRÉVIA · não é a base oficial — ${esc(preview.label)}</div>` : ''}
<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">${markerDefs('lg')}</svg>
<main class="stage">${sections}</main>
${failed.length ? failedNotice(failed) : ''}<div class="hovercard" role="tooltip" hidden></div>
<div class="caption" hidden></div>
${embed ? '' : `<div class="legibility" hidden></div>
<aside class="drawer" aria-hidden="true"><button class="close" data-act="close" aria-label="Fechar">×</button><div class="drawer-body"></div></aside>
`}<div class="sheet" hidden><div class="sheet-head"><strong>Matriz de dependência</strong><button data-act="matrix">Fechar</button></div><div class="sheet-body"></div></div>
<div class="export-menu" hidden><button data-act="svg">Baixar SVG</button><button data-act="png">Baixar PNG (2×)</button></div>
<div class="help" hidden>
  <button class="close" data-act="help" aria-label="Fechar">×</button>
  <section><h3>Atalhos</h3>
  <ul><li><kbd>←</kbd>/<kbd>→</kbd> visão anterior/próxima</li><li><kbd>P</kbd> apresentação (tela cheia)</li><li><kbd>0</kbd> ajustar à largura</li><li><kbd>F</kbd> focar o nó selecionado</li><li>roda do mouse / arrastar: zoom e pan</li><li>passar o mouse: prévia das ligações e explicação da relação</li><li>clique numa relação: fixa a explicação</li><li><kbd>Espaço</kbd> animar · <kbd>A</kbd> fluxo · <kbd>R</kbd> rótulos</li><li><kbd>M</kbd> matriz · <kbd>L</kbd> legenda · <kbd>G</kbd> glossário · <kbd>T</kbd> tema · <kbd>E</kbd> exportar</li><li><kbd>Esc</kbd> limpar seleção</li></ul></section>
  ${glossaryHtml(new Set(views.flatMap(v => v.edges.map(e => e.type))))}
</div>
<script id="archlens-data" type="application/json">${json}</script>
<script>${CLIENT}</script>${docsBlock}
</body>
</html>
`;
}

const failedNotice = (failed: { title: string; reason: string }[]) => `<details class="failed-views" open><summary>${failed.length === 1 ? '1 visão ficou' : `${failed.length} visões ficaram`} fora desta página</summary>`
  + `<ul>${failed.map(f => `<li><b>${esc(f.title)}</b>: ${esc(f.reason)}</li>`).join('')}</ul></details>\n`;

// Second barrier behind the escaping: only the script of the diagram (client/) runs (by hash, it is the same in every
// page of a version) and the page loads nothing from the network, except https images: a node's documentation (markdown
// people write) may show them. The font is in the page (data:). The GUI server puts the same hash in its own policy,
// because the embedded page (iframe srcdoc) inherits the policy of the page that embeds it.
export const CLIENT_SCRIPT_HASH = `sha256-${createHash('sha256').update(CLIENT).digest('base64')}`;
export const DIAGRAM_CSP = `default-src 'none'; script-src '${CLIENT_SCRIPT_HASH}'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data:; base-uri 'none'; form-action 'none'`;
