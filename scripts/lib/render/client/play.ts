// The animations: story (C4 dynamic), impact (anchored ArchiMate), layers, reveal.
import { $, $$, edgeIn, nodeIn, tb } from './dom.ts';
import { state, svg, view } from './state.ts';
import { clearTrace } from './trace.ts';

function caption(text: string | null): void { const c = $('.caption'); c.hidden = !text; c.textContent = text || ''; }

export function stop(): void {
  clearTimeout(state.timer); state.timer = undefined; caption('');
  const s = svg(); if (!s) return;
  $$('.hidden-step', s).forEach(x => x.classList.remove('hidden-step'));
  s.classList.remove('dimming');
  $$('.lit', s).forEach(x => x.classList.remove('lit'));
  $$('.pulse', s).forEach(x => x.classList.remove('pulse'));
  tb('[data-act=play]').textContent = '▶ Animar';
}

export function play(): void {
  if (state.timer) { stop(); return; }
  clearTrace();
  const v = view(), s = svg();
  tb('[data-act=play]').textContent = '■ Parar';
  const steps: (() => void)[] = [];
  const pulse = (id: string) => { const n = nodeIn(s, id); n.classList.add('lit', 'pulse'); setTimeout(() => n.classList.remove('pulse'), 900); };
  const hide = (x: SVGElement) => x.classList.add('hidden-step');
  if (v.edges.some(e => e.step)) {
    const edges = v.edges.filter(e => e.step).sort((a, b) => a.step! - b.step!);
    s.classList.add('dimming');
    edges.forEach(e => steps.push(() => {
      [e.from, e.to].forEach(pulse);
      edgeIn(s, e.id).classList.add('lit');
      caption(e.step + '. ' + v.nodes[e.from].name + ' → ' + v.nodes[e.to].name + (e.label ? ': ' + e.label : ''));
    }));
  } else if (v.anchor) {
    const byDist: Record<number, string[]> = {};
    for (const [id, n] of Object.entries(v.nodes)) { const d = n.isAnchor ? 0 : (n.distance ?? 99); (byDist[d] = byDist[d] || []).push(id); }
    s.classList.add('dimming');
    const lit = new Set<string>();
    Object.keys(byDist).map(Number).sort((a, b) => a - b).forEach(d => steps.push(() => {
      byDist[d].forEach(id => { lit.add(id); pulse(id); });
      $$('.edge', s).forEach(e => { if (lit.has(e.dataset.from!) && lit.has(e.dataset.to!)) e.classList.add('lit'); });
      caption(d === 0 ? 'Âncora: ' + v.nodes[v.anchor!].name : 'Distância ' + d + ': ' + byDist[d].map(id => v.nodes[id].name).join(', '));
    }));
  } else if (v.notation === 'archimate') {
    const bands = $$('.band', s).map(b => b.dataset.layer!);
    [...$$('.band', s), ...$$('.node', s), ...$$('.edge', s)].forEach(hide);
    const shown = new Set<string>();
    bands.forEach(layer => steps.push(() => {
      $(`.band[data-layer="${layer}"]`, s).classList.remove('hidden-step');
      Object.entries(v.nodes).filter(([, n]) => n.band === layer).forEach(([id]) => { shown.add(id); nodeIn(s, id).classList.remove('hidden-step'); });
      $$('.edge', s).forEach(e => { if (shown.has(e.dataset.from!) && shown.has(e.dataset.to!)) e.classList.remove('hidden-step'); });
      caption($(`.band[data-layer="${layer}"] text`, s).textContent);
    }));
  } else {
    const nodes = $$('.node', s), edges = $$('.edge', s);
    [...nodes, ...edges].forEach(hide);
    const shown = new Set<string>();
    nodes.forEach(n => steps.push(() => {
      n.classList.remove('hidden-step'); shown.add(n.dataset.node!);
      edges.forEach(e => { if (shown.has(e.dataset.from!) && shown.has(e.dataset.to!)) e.classList.remove('hidden-step'); });
      caption(v.nodes[n.dataset.node!].name);
    }));
  }
  let k = 0;
  const tick = () => { if (k < steps.length) { steps[k++](); state.timer = setTimeout(tick, v.edges.some(e => e.step) ? 1900 : 1300); } else { state.timer = setTimeout(() => { stop(); }, 2200); } };
  tick();
}
