#!/usr/bin/env node
// collect.mjs <tree> <out.json> <job>: what one tree of archlens produces, as { item: text }: the pages of one base, or the commands. npm run
// same-output runs every job of JOBS once for each tree. The core comes from <tree>; the bases, the scenes and jsdom come from this one, so both trees get the same input.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withoutClient } from './compare.mjs';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
const [tree, out, job] = process.argv.slice(2);
const items = {};
const sha = text => createHash('sha1').update(text).digest('hex').slice(0, 16);
const core = name => import(pathToFileURL(join(tree, 'scripts/lib', name)).href);

/** Up to `n` of the list, spread over it. */
const some = (list, n) => (list.length <= n ? [...list] : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

/**
 * Opens the page and goes through its nodes, lines and groups, up to `reach` of each in a view (jsdom is slow at this): what the drawer, the card and
 * the matrix show, and what is highlighted.
 */
async function driveClient(name, html, reach) {
  const { openPage } = await import('../../tests/page.mjs');
  const page = openPage(html);
  const { window: w, document: doc, archlens } = page;
  const inner = sel => doc.querySelector(sel)?.innerHTML ?? '';
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
  const marks = svg => [svg, ...svg.querySelectorAll('.node, .edge, .line')].map(el => `${el.getAttribute('class')}|${el.getAttribute('marker-start')}|${el.getAttribute('marker-end')}`).join('\n');
  const errors = () => page.errors.map(e => String(e).replace(/\n\s+at .*/g, '')).join('\n'); // without the lines of the script
  const lines = [`erros: ${errors()}`, `atalhos: ${Object.keys(archlens)}`, doc.body.className];
  archlens.data.views.forEach((view, i) => {
    archlens.show(i);
    const section = doc.querySelectorAll('.view')[i], svg = section.querySelector('svg');
    lines.push(`# ${view.key} ${w.location.hash} ${marks(svg)}`);
    for (const node of some(svg.querySelectorAll('.node'), reach)) {
      const id = node.dataset.node;
      archlens.trace(id);
      lines.push(`trace ${id}`, inner('.drawer-body'), marks(svg));
      const doctab = doc.querySelector('.drawer-body [data-tab="doc"]');
      if (doctab) { click(doctab); lines.push(inner('.drawer-body')); }
      archlens.focusNode(id);
      lines.push(svg.getAttribute('viewBox'));
      doc.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      node.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }));
      lines.push(inner('.hovercard'), marks(svg));
      node.dispatchEvent(new w.FocusEvent('focusout', { bubbles: true }));
    }
    for (const edge of some(svg.querySelectorAll('.edge'), reach)) { click(edge); lines.push(`edge ${edge.dataset.edge}`, inner('.hovercard')); archlens.preview('edge', edge.dataset.edge); lines.push(marks(svg)); }
    for (const chip of svg.querySelectorAll('.f-chip')) { click(chip); lines.push('frame', inner('.drawer-body')); }
    for (const key of ['m', 'l', 'a', 'r', 'g', '?', 'e', 't', ' ']) {
      doc.body.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
      lines.push(`tecla ${key}`, inner('.sheet-body'), doc.body.className, doc.documentElement.dataset.theme, inner('.caption'), marks(svg));
    }
    archlens.stop();
    doc.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  lines.push(JSON.stringify(page.posts), errors());
  page.close();
  items[`client/${name}`] = lines.join('\n');
}

/**
 * Every view of a base, saved and suggested: laid out, as a page of its own and embedded; then all of them on one page. The script runs only in the
 * first `driven` views, up to `reach` nodes in each.
 */
async function base(name, raw, { docs, preview, driven = Infinity, reach = 6 } = {}) {
  const [{ normalizeModel }, { suggestViews }, { renderViews }, { renderHtml }] = await Promise.all(['model.ts', 'suggest.ts', 'build.ts', 'render.ts'].map(core));
  const model = normalizeModel(raw);
  const defined = preview?.views ?? model.views;
  const drawn = [];
  for (const [i, spec] of [...defined, ...suggestViews(model).filter(s => !defined.some(v => v.key === s.key))].entries()) {
    const id = `${name}/${i}-${spec.key}`;
    let res;
    try { res = await renderViews(raw, [spec], { docs, preview }); } catch (e) { items[`layout/${id}`] = `erro ${e.message}`; continue; }
    items[`layout/${id}`] = JSON.stringify(res.laid) + res.warnings.join('\n');
    await page(id, res.html, i < driven ? reach : 0);
    await page(`${id} (embutida)`, renderHtml({ title: name, views: res.laid, embed: true }), i < Math.min(driven, 6) ? 2 : 0);
    drawn.push(res);
  }
  await page(`${name}/todas`, renderHtml({ title: name, views: drawn.flatMap(r => r.laid), preview }), driven && 1);
}
const page = async (name, html, reach) => { items[`html/${name}`] = html; if (reach) await driveClient(name, html, reach); };

async function folder(rel) {
  const { openStore, resolveBase } = await core('store/index.ts');
  const store = openStore(resolveBase(join(HERE, rel)));
  return { store, saved: await store.read() };
}
const saved = (rel, opts) => async () => { const { saved: s } = await folder(rel); await base(rel, s.raw, { docs: s.docs, ...opts }); };
const file = (name, opts) => async () => base(name, (await core('canonical.ts')).toCanonical(JSON.parse(readFileSync(join(HERE, `tests/fixtures/${name}.json`), 'utf8'))).raw, opts);

async function preview() {
  const { store } = await folder('examples/telemedicina/architecture');
  const { preview: p } = await (await core('api.ts')).preview(store, { delta: JSON.parse(readFileSync(join(HERE, 'examples/telemedicina/delta-02.json'), 'utf8')) });
  p.label = 'delta-02'; // the CLI puts it in
  await base('previa', p.raw, { preview: p, driven: 5, reach: 8 });
}

/** The summary map: views of a synthetic base that are too large to draw whole. */
async function maps() {
  const [{ normalizeModel }, { buildView }] = await Promise.all(['model.ts', 'view-build.ts'].map(core));
  const { gerarModelo } = await import('../../bench/gerar.mjs');
  const { elementos, relacoes } = gerarModelo('media');
  const model = normalizeModel({ archlens: '2.0', name: 'Média', model: { elements: elementos, relationships: relacoes }, views: [] });
  for (const spec of [{ key: 'panorama', title: 'Panorama', notation: 'c4', level: 'landscape' }, { key: 'camadas', title: 'Camadas', notation: 'archimate', viewpoint: 'layered' }]) {
    const built = await buildView(model, spec);
    items[`layout/mapa/${spec.key}`] = JSON.stringify({ ...built, html: undefined }).replace(/"ms":\{[^}]*\}/g, ''); // `ms`: how long it took
    if (built.html) await page(`mapa/${spec.key}`, built.html, 3);
  }
}

const today = () => new Date().toISOString().slice(0, 10);

/** The scene of the CLI with this name. */
async function commands(name) {
  const { SCENES } = await import('./cli-scenes.mjs');
  const work = mkdtempSync(join(tmpdir(), 'same-output-cli-'));
  // what changes from one run to the next, or from one tree to the other
  const clean = (text, dir) => text.replaceAll(dir, '<pasta>').replaceAll(work, '<trabalho>').replaceAll(tree.replace(/[\\/]$/, ''), '<archlens>').replace(/\.(tmp|convert|migrate|old)-\d+/g, '.$1-N')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'UUID').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'AGORA').replaceAll(today(), 'HOJE').replace(/^\s+at .*\n?/gm, '');
  /** One line for each file: its path and the hash of its text; of a page, the hash without the script of the diagram, and the whole. */
  const snapshot = dir => new Set(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile() && !e.name.endsWith('.png'))
    .map(e => join(e.parentPath, e.name)).map(f => {
      const text = clean(readFileSync(f, 'utf8'), dir), page = withoutClient(text);
      return `${clean(f, dir).split(sep).join('/')} ${sha(page)}${page === text ? '' : ` script ${sha(text)}`}`;
    }));
  const built = join(work, 'dist'); // the GUI may not be built in one of the trees
  mkdirSync(built);
  writeFileSync(join(built, 'index.html'), '');
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(work, 'nenhum'), NO_COLOR: '1', ARCHLENS_GUI_DIST: built };
  const run = (args, cwd) => new Promise((ok, no) => {
    const child = spawn(process.execPath, [join(tree, 'scripts/archlens.mjs'), ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', t => { stdout += t; });
    child.stderr.setEncoding('utf8').on('data', t => { stderr += t; });
    child.on('error', no).on('close', status => ok({ status, stdout, stderr }));
  });
  const { prepare, steps } = SCENES.find(s => s.name === name);
  try {
    const dir = join(work, 'pasta');
    mkdirSync(dir);
    prepare(dir);
    let before = snapshot(dir);
    const state = {};
    for (const [i, step] of steps.entries()) {
      if (typeof step === 'function') { step(dir, state); before = snapshot(dir); continue; }
      const { status, stdout, stderr } = await run(step, dir);
      const after = snapshot(dir);
      const files = [...[...after].filter(f => !before.has(f)), ...[...before].filter(f => !after.has(f)).map(f => `era ${f}`)].sort();
      items[`cli/${name}/${i} ${step.join(' ')}`] = [`→ ${status}`, clean(stdout, dir), '--erro--', clean(stderr, dir), '--arquivos--', ...files].join('\n');
      before = after;
    }
  } finally { rmSync(work, { recursive: true, force: true }); }
}

// loja-online is the same base three times: its script runs in one of them
const JOBS = {
  'loja-online': saved('examples/loja-online/architecture', { driven: 7 }), 'loja-online-vault': saved('examples/loja-online-vault/architecture', { driven: 0 }),
  'fixture-loja-online': saved('tests/fixtures/loja-online/architecture', { driven: 0 }), telemedicina: saved('examples/telemedicina/architecture', { driven: 5 }),
  previa: preview, repos: saved('examples/repos/architecture', { driven: 4 }), platforms: file('platforms', { driven: 4 }), shop: file('shop'), mapa: maps,
};
const t0 = performance.now();
if (job.startsWith('cli:')) await commands(job.slice(4)); else await JOBS[job]();
if (process.env.SAME_OUTPUT_TIMES) console.log(job, Math.round(performance.now() - t0), Object.keys(items).length, Object.keys(items).filter(k => items[k].startsWith('erro ')));
writeFileSync(out, JSON.stringify(items));
