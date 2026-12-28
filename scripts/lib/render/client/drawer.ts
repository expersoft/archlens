// The drawer: everything the page knows of a node, or of a group, and the documentation of the node.
import { post } from './bridge.ts';
import { $, $$, around, escH, tb } from './dom.ts';
import { embedded, view } from './state.ts';
import { trace } from './trace.ts';
import type { PendingQuestion } from '../../preview.ts';
import type { ViewData, ViewDataEdge } from '../../render.ts';

const STATUS: Record<string, string> = { draft: 'Rascunho: em discussão.', planned: 'Planejado: ainda não existe.', deprecated: 'Em desativação.', retired: 'Desativado.' };
const chip = (html: string) => ' <span class="chip">' + html + '</span>';

export const questionsHtml = (list: PendingQuestion[]): string => '<ul>' + list.map(q => '<li>[' + escH(q.n) + '] ' + escH(q.question) + (q.assumed ? chip('a prévia assume: ' + escH(q.assumed)) : '') + (q.options?.length ? ' · opções: ' + escH(q.options.join(' | ')) : '') + '</li>').join('') + '</ul>';

export function frameHtml(v: ViewData, id: string): string {
  const g = v.frames![id];
  let h = '<h2>' + escH(g.name) + '</h2><div class="kind">Agrupamento</div>';
  if (g.status && g.status !== 'active') h += '<p class="warn">' + escH(STATUS[g.status] || g.status) + '</p>';
  if (g.change) h += '<p class="warn">' + escH({ added: 'Novo neste delta.', changed: 'Alterado por este delta.', removed: 'Removido por este delta.', retired: 'Desativado por este delta.' }[g.change]) + '</p>';
  if (g.description) h += '<p>' + escH(g.description) + '</p>';
  return h + '<h3>Membros nesta visão</h3><ul>' + g.members.map(m => '<li data-go="' + escH(m) + '">' + escH(v.nodes[m].name) + '</li>').join('') + '</ul>';
}

export function openFrame(id: string): void {
  const v = view(); if (!v.frames?.[id]) return;
  if (embedded()) { post({ type: 'select', id }); return; }
  $('.drawer-body').innerHTML = frameHtml(v, id);
  $('.drawer').classList.add('open');
}

/** The documentation block, parsed once, on the first drawer that needs it: id → HTML, already made safe by docToHtml. */
let docsRead: Record<string, string> | undefined;
function pageDocs(): Record<string, string> | undefined {
  if (!docsRead) { const block = $('#archlens-docs'); if (block) docsRead = JSON.parse(block.textContent!); }
  return docsRead;
}

export function nodeHtml(v: ViewData, id: string): string {
  const n = v.nodes[id];
  const fmt = (x: unknown) => (x === undefined || x === null ? '—' : typeof x === 'string' ? x : JSON.stringify(x));
  const rels = v.edges.filter(e => e.from === id || e.to === id);
  const rel = (e: ViewDataEdge) => escH(e.help.sentence) + (e.derived ? chip('derivada') : '') + (e.technology ? chip(escH(e.technology)) : '')
    + (e.change ? chip({ removed: 'sai', retired: 'sai', added: 'nova', changed: 'alterada' }[e.change]) : '')
    + (e.pending?.length ? questionsHtml(e.pending) : '');
  let h = '<h2>' + escH(n.name) + '</h2><div class="kind">' + escH(n.c4Label || n.typeLabel) + (n.c4Label && n.typeLabel ? ' · ArchiMate ' + escH(n.typeLabel) : '') + '</div>';
  if (n.inferred) h += '<p class="warn">⚠︎ Inferido a partir de texto livre: confirme.</p>';
  if (n.status && n.status !== 'active') h += '<p class="warn">' + escH(STATUS[n.status] || n.status) + '</p>';
  if (n.statusReason) h += '<p style="color:var(--muted)">Motivo: ' + escH(n.statusReason) + '</p>';
  if (n.change) h += '<p class="warn">' + escH({ added: 'Novo neste delta.', changed: 'Alterado por este delta.', removed: 'Removido por este delta: sai da base junto com o que o plano lista.', retired: 'Desativado por este delta.' }[n.change]) + '</p>';
  if (n.changeFields?.length) h += '<h3>Mudanças</h3><ul>' + n.changeFields.map(c => '<li><b>' + escH(c.field) + '</b>: ' + escH(fmt(c.before)) + ' → ' + escH(fmt(c.after)) + '</li>').join('') + '</ul>';
  if (n.pending?.length) h += '<h3>Decisões pendentes</h3>' + questionsHtml(n.pending);
  if (n.description) h += '<p>' + escH(n.description) + '</p>';
  h += '<dl>';
  if (n.technology) h += '<dt>Tecnologia</dt><dd>' + escH(n.technology) + '</dd>';
  if (n.layer) h += '<dt>Camada</dt><dd>' + escH(n.layer) + '</dd>';
  if (n.role) h += '<dt>Papel</dt><dd>' + escH(({ supporter: 'sustenta a âncora', dependent: 'depende da âncora', both: 'sustenta e depende', anchor: 'âncora' } as Record<string, string>)[n.role] || n.role) + (n.distance ? ' · distância ' + n.distance : '') + '</dd>';
  for (const [k, val] of Object.entries(n.properties || {})) h += '<dt>' + escH(k) + '</dt><dd>' + escH(val) + '</dd>';
  h += '</dl>';
  if (n.tags?.length) h += n.tags.map(t => '<span class="chip">' + escH(t) + '</span>').join('');
  if (rels.length) h += '<h3>Relações</h3><ul>' + rels.map(e => '<li data-go="' + escH(e.from === id ? e.to : e.from) + '">' + rel(e) + '</li>').join('') + '</ul>' + (v.summary ? '' : '<button class="linkish" data-act="glossary">Como ler as relações?</button>');
  h += '<p style="color:var(--muted);font-size:13px;margin-top:18px">' + (v.summary ? 'Em destaque: as ligações diretas, nos dois sentidos.' : v.notation === 'c4' ? 'Laranja: o que ele usa (downstream) · Azul: quem o usa (upstream).' : 'Laranja: o que o sustenta · Azul: o que depende dele.') + ' <kbd>F</kbd> foca, <kbd>Esc</kbd> limpa.</p>';
  return h;
}

/** The details of a node beside its documentation, whose text is not there yet. */
export const withDocTabs = (details: string, id: string): string => '<div class="dtabs" role="tablist"><button role="tab" class="on" data-tab="details" aria-selected="true">Detalhes</button><button role="tab" data-tab="doc" aria-selected="false">Documentação</button></div><div class="dpane" data-pane="details">' + details + '</div><div class="dpane doc" data-pane="doc" data-id="' + escH(id) + '" hidden></div>';

export function openDrawer(id: string): void {
  const v = view(); if (!v.nodes[id]) return;
  if (embedded()) { post({ type: 'select', id }); return; }
  const h = nodeHtml(v, id);
  const docs = pageDocs(), doc = docs?.[id];
  $('.drawer-body').innerHTML = doc ? withDocTabs(h, id) : h;
  $('.drawer').classList.add('open');
}

export function initDrawer(): void {
  tb('.drawer').addEventListener('click', e => {
    const t = around<HTMLElement>(e, '[data-tab]');
    if (!t) return;
    const body = $('.drawer-body'), doc = $('[data-pane="doc"]', body);
    // the text of the documentation enters the DOM on the first click on its tab
    if (t.dataset.tab === 'doc' && !doc.firstChild) doc.innerHTML = pageDocs()![doc.dataset.id!];
    $$<HTMLElement>('[data-tab]', body).forEach(b => { const on = b === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    $$<HTMLElement>('[data-pane]', body).forEach(p => { p.hidden = p.dataset.pane !== t.dataset.tab; });
  });
  tb('.drawer').addEventListener('click', e => { const li = around<HTMLElement>(e, '[data-go]'); if (li) trace(li.dataset.go!); });
}
