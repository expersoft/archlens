#!/usr/bin/env node
// archlens CLI — model → knowledge base (ARCHITECTURE.md) → C4 / ArchiMate views → animated HTML.
import { parseArgs } from './lib/cli/args.ts';
import { HELP } from './lib/cli/help.ts';
import { assertDocOwned, assertWritable, loadBase, openBase, outputsToKeep, requireRaw, writeDoc } from './lib/cli/base.ts';
import { loadPreview, selectSpecs } from './lib/cli/preview.ts';
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { atomicWrite, loadSpecs, openFile, readInventory, readJson, relPath } from './lib/cli/files.ts';
import { validateModel } from './lib/validate.ts';
import { printCheck, printIssues, revisionName, updateCommand } from './lib/cli/report.ts';
import { c4KindOf, normalizeModel } from './lib/model.ts';
import { suggestViews } from './lib/suggest.ts';
import { resolveView } from './lib/query.ts';
import { annotateView } from './lib/preview.ts';
import { apply as applyPlanTo, finalize, isFinal, query as queryBase, show as showPlan } from './lib/api.ts';
import { buildHtml, deliver, deliverOpts } from './lib/cli/delivery.ts';
import { buildDiagrams, deliverHtml } from './lib/build.ts';
import { MANIFEST, openStore, resolveBase } from './lib/store/index.ts';
import { loadFolder, saveFolder, storeKind } from './lib/store/folder.ts';
import { FORMAT, isCanonicalFormat } from './lib/canonical.ts';
import { migrateRaw, reportLines } from './lib/migrate.ts';
import { canonicalJson, relationshipIds } from './lib/merge.ts';
import { contentVersion, diffRaw } from './lib/store/ops.ts';
import { scanSource } from './lib/scan/index.ts';
import { formatSummary, summarize } from './lib/scan/summary.ts';
import { toDelta } from './lib/scan/to-delta.ts';
import { outputStates } from './lib/outputs.ts';
import { failApi, planCommand, withArgs } from './lib/cli/plan-flow.ts';
import { convertFolder, convertToGbrain, finishConvertToMcp, pendingConvertToMcp } from './lib/store/convert.ts';
import { afterConvert, handOver, remoteApply } from './lib/cli/receipts.ts';
import { afterApply, applyCommand } from './lib/cli/apply-flow.ts';
import { initBase, validateStore } from './lib/store/config.ts';
import { gbrainMcpConnector } from './lib/store/gbrain-mcp.ts';
import { CliError, fail, failFrom } from './lib/cli/errors.ts';
import type { GuiConfig } from '../apps/gui/server/config.ts';
import type { GuiServer } from '../apps/gui/server/app.ts';
import type { Model } from './lib/model.ts';
import type { RawChangelogEntry, RawRelationship } from './lib/formats.ts';
import type { MaybeEmpty, Snapshot } from './lib/store/ops.ts';
import type { JsonBase } from './lib/store/folder.ts';
import type { OpenedStore } from './lib/store/index.ts';
import type { CodedError } from './lib/coded-error.ts';
import type { Option } from './lib/cli/args.ts';
import type { Inventory } from './lib/scan/index.ts';
import type { OutputState } from './lib/outputs.ts';
import type { ConvertRequested, Converted } from './lib/store/convert.ts';
import type { Plan } from './lib/merge.ts';
import type { Pulled, RemoteRequest, RemoteResponse, Session } from './lib/store/gbrain-mcp.ts';
import type { FinalPlan } from './lib/api.ts';
import type { McpStore } from './lib/store/config.ts';

interface LlmArgs { provider?: string; model?: string; endpoint?: string }

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, file] = args._;
  if (!cmd || args.help || cmd === 'help') { console.log(HELP); return; }
  const previewing = ['render', 'deliver', 'build', 'resolve', 'views'].includes(cmd) && (args.delta || args.plan);
  // "" (an empty --plan) counts as false
  const create = (['merge', 'plan', 'apply', 'show'].includes(cmd) || (previewing && file != null)) as boolean | undefined;
  const BASE_CMDS = ['validate', 'doc', 'extract', 'views', 'resolve', 'query', 'render', 'deliver', 'build', 'merge', 'plan', 'apply', 'show', 'check'];
  const store = BASE_CMDS.includes(cmd) ? openBase(file, { create }) : null; // migrate opens its own; unknown → default
  const preview = previewing ? await loadPreview(store!, args) : null;
  if (preview && cmd !== 'resolve' && !args.json) console.log(`prévia de ${preview.label}`);
  if (preview?.droppedViews.length) {
    const say = cmd === 'resolve' || args.json ? console.warn : console.log;
    say(`  visões afetadas pelo delta (somem ou mudam no apply): ${preview.droppedViews.join(', ')}`);
  }
  const specsOf = (model: Model) => selectSpecs(model, args, preview ? preview.views : model.views);
  const base = store && !preview && !['merge', 'plan', 'apply', 'show'].includes(cmd) ? await requireRaw(store) : null;
  // store and base are null only for the commands that open their own, or do not read the base here
  const load = () => (preview ? preview.raw : base!.raw);

  switch (cmd) {
    case 'serve': {
      // import() takes a URL; its type only takes a string
      const gui = await import(new URL('../apps/gui/server/index.ts', import.meta.url) as unknown as string) as typeof import('../apps/gui/server/index.ts');
      const { createBaseRegistry } = await import(new URL('../apps/gui/server/bases.ts', import.meta.url) as unknown as string) as typeof import('../apps/gui/server/bases.ts');
      const dist = process.env.ARCHLENS_GUI_DIST ?? gui.DIST_DIR;
      if (!existsSync(join(dist, 'index.html'))) fail('a GUI não está construída; rode "npm run gui:build" na raiz do archlens');
      const str = (v: string | true | undefined) => (v && v !== true ? v : undefined);
      let port: number | undefined;
      if (args.port !== undefined) {
        port = Number(args.port);
        if (args.port === true || !Number.isInteger(port) || port < 0 || port > 65535) fail('--port aceita um número de 0 a 65535');
      }
      let llm: LlmArgs | undefined;
      if (args.llm !== undefined) {
        llm = { provider: str(args.llm) };
        if (str(args.model)) llm.model = args.model as string;
        if (str(args.endpoint)) llm.endpoint = args.endpoint as string;
      }
      let config: GuiConfig;
      try { config = gui.loadConfig({ file: str(args.config), base: str(file), port, host: str(args.host), llm, envFile: str(args['env-file']), plan: args.plan === true || args.plan === 'true' }); } catch (e) { failFrom(e); }
      if (!config.bases.length) fail('uso: archlens serve <base> [--port N] [--host H] [--open] [--llm anthropic|openai [--model M] [--endpoint URL] [--env-file PATH] [--plan]]\n      archlens serve --config archlens-gui.json [--port N]');
      const registry = createBaseRegistry(config);
      let srv: GuiServer;
      try { srv = await gui.startServer({ config, staticDir: dist, registry }); } catch (e) { failFrom(e); }
      console.log(`archlens GUI: ${srv.url}`);
      if (srv.askOff) console.warn(`aviso: busca em texto desligada: ${srv.askOff}`);
      if (srv.provider && config.llm) {
        const keyVar = config.llm.apiKeyEnv ?? (config.llm.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
        const from = process.env[keyVar] ? 'ambiente' : config.envFile;
        console.log(`busca em texto: ${srv.provider.name} ${srv.provider.model}${config.llm.auth === 'none' ? '' : ` (chave de ${keyVar}, ${from})`}`);
        const warn = config.envFile && gui.envFileWarning(config.envFile);
        if (warn) console.warn(`aviso: ${warn}`);
      }
      if (srv.planOff) console.warn(`aviso: modo Planejar desligado: ${srv.planOff}`);
      else if (config.plan && !['localhost', '127.0.0.1', '::1'].includes(config.host ?? 'localhost')) {
        console.warn(`aviso: o modo Planejar grava na base e o servidor escuta em ${config.host}; qualquer um que alcance a porta pode aplicar`);
      }
      if (args.open) openFile(srv.url);
      let stopping = false;
      const stop = (signal: NodeJS.Signals) => {
        if (stopping) {
          // process.exit() waits for the workers, and one may be held by a git that never ends; the signal itself does not
          process.removeAllListeners(signal);
          process.kill(process.pid, signal);
          return;
        }
        stopping = true;
        setTimeout(() => console.warn('esperando o que está em curso numa base terminar; Ctrl+C de novo sai sem esperar'), 1000).unref();
        void Promise.all([registry.close(), srv.close()]).finally(() => process.exit(0));
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      // The address is out already: a base that cannot be opened ends the server only now.
      await srv.ready;
      if (stopping) break;
      const bases = registry.list();
      const bad = args.config ? (bases.some(b => b.ok) ? null : bases[0]) : bases.find(b => !b.ok);
      if (bad) fail(bad.error ?? 'nenhuma base válida');
      break;
    }
    case 'validate': {
      const { errors, warnings } = validateModel(base!.raw);
      if (args.json) { console.log(JSON.stringify({ ok: !errors.length, errors, warnings }, null, 2)); }
      else {
        printIssues(errors, 'ERRO');
        printIssues(warnings, 'aviso');
        console.log(errors.length ? `✗ ${errors.length} erro(s), ${warnings.length} aviso(s)` : `✓ modelo válido (${warnings.length} aviso(s))`);
      }
      process.exitCode = errors.length ? 2 : 0;
      break;
    }
    case 'doc': {
      await assertWritable(store!);
      const { errors } = validateModel(base!.raw);
      if (errors.length) { printIssues(errors, 'ERRO'); fail('corrija os erros antes de gerar o documento', 2); }
      const out = writeDoc(store!, base!, args.out && args.out !== true ? args.out : undefined);
      console.log(`✓ ${relPath(out)}`);
      break;
    }
    case 'extract': {
      const text = JSON.stringify(base!.raw, null, 2) + '\n';
      if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
      break;
    }
    case 'views': {
      const model = normalizeModel(load());
      const defined = preview ? preview.views : model.views;
      const suggested = suggestViews(model).filter(s => !defined.some(v => v.key === s.key));
      if (args.json) { console.log(JSON.stringify({ defined, suggested }, null, 2)); break; }
      console.log('Visões definidas:');
      for (const v of defined) console.log(`  ${v.key.padEnd(34)} ${v.notation.padEnd(9)} ${v.level ?? v.viewpoint ?? ''} ${v.scope ?? v.anchor ?? ''}`);
      if (!defined.length) console.log('  (nenhuma)');
      console.log('\nSugestões (use --view <key> em render/deliver, ou copie para "views"):');
      for (const s of suggested) console.log(`  ${s.key.padEnd(34)} ${s.notation.padEnd(9)} ${s.why}`);
      break;
    }
    case 'resolve': {
      const model = normalizeModel(load());
      const specs = specsOf(model);
      let out: ReturnType<typeof resolveView>[];
      try {
        out = specs.map(s => { const v = resolveView(model, s, preview ? { keep: preview.keep } : {}); return preview ? annotateView(v, preview) : v; });
      } catch (e) { failFrom(e); }
      console.log(JSON.stringify(out.length === 1 ? out[0] : out, null, 2));
      break;
    }
    case 'query': {
      const format = args.format === 'json' ? 'json' : args.format && args.format !== 'md' ? fail('--format aceita md ou json') : 'md';
      if (args.doc && typeof args.element !== 'string') fail('--doc lê a documentação de um nó: use com --element <id>');
      if (args.doc && args.format) fail('--doc imprime o texto como está na página: não use com --format');
      let text: string;
      try {
        const spec = loadSpecs(args.spec);
        const depth = args.depth === undefined ? 1 : Number(args.depth);
        if (!Number.isInteger(depth) || depth < 1) fail('--depth aceita um número inteiro (1 ou mais)');
        const via = typeof args.via === 'string' ? args.via.split(',').map(t => t.trim()).filter(Boolean) as RawRelationship['type'][] : undefined; // not checked: an unknown type matches no relationship
        const res = await queryBase(store!, { view: args.view === true ? undefined : args.view, spec: spec.length ? spec : undefined,
          element: typeof args.element === 'string' ? args.element : undefined, depth, via, format, doc: !!args.doc });
        text = format === 'json' ? JSON.stringify(res, null, 2) + '\n' : args.doc && res ? `${res}\n` : res as string;
      } catch (e) { failFrom(e); }
      if (args.doc && !text) { console.warn(`  "${args.element}" não tem documentação`); break; }
      if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
      break;
    }
    case 'render': {
      const raw = load();
      const model = normalizeModel(raw);
      if (!args.out || args.out === true) fail('informe --out arquivo.html');
      const { html, failed } = await buildHtml(raw, specsOf(model), { title: typeof args.title === 'string' ? args.title : undefined, preview, docs: preview ? undefined : base!.docs, full: !!args.full });
      atomicWrite(args.out, html);
      console.log(`✓ ${args.out}`);
      if (args.open) openFile(args.out);
      process.exitCode = failed.length ? 1 : 0;
      break;
    }
    case 'deliver': {
      const raw = load();
      const model = normalizeModel(raw);
      if (!args.out || args.out === true) fail('informe --out arquivo.html');
      process.exitCode = await deliver(deliverHtml(raw, specsOf(model), args.out, deliverOpts(args, preview, base?.docs)), args);
      break;
    }
    case 'build': {
      const raw = load();
      const model = normalizeModel(raw);
      if (!preview) {
        await assertWritable(store!);
        const { errors } = validateModel(raw);
        if (errors.length) { printIssues(errors, 'ERRO'); fail('corrija os erros do modelo', 2); }
        console.log(`✓ ${relPath(writeDoc(store!, { raw, notes: base?.notes, docs: base?.docs }))}`);
      }
      if (!preview) console.log('… Regerando as visões salvas');
      process.exitCode = await deliver(buildDiagrams(store!, { raw, docs: base?.docs }, { onCheck: printCheck, dir: args['out-dir'] && args['out-dir'] !== true ? args['out-dir'] : undefined,
        name: args.name && args.name !== true ? args.name : undefined, specs: specsOf(model), ...deliverOpts(args, preview) }), args);
      break;
    }
    case 'migrate': {
      if (!file) fail('uso: archlens migrate <architecture/ | ARCHITECTURE.md | modelo.json> [--to <pasta>]');
      let loc: ReturnType<typeof resolveBase>;
      try { loc = resolveBase(file); } catch (e) { failFrom(e); }
      if (loc.kind === 'folder' && !loc.exists) fail(`base não encontrada: ${file}`);
      let loaded: MaybeEmpty & Partial<JsonBase>, kind: string | null;
      try {
        // In place a json folder is converted below the contract (origins and layout travel to the copy); a vault is
        // read by its connector, only to say it needs no migration.
        kind = loc.kind === 'folder' ? storeKind(readJson(join(loc.path, MANIFEST)) as { store?: unknown }, join(loc.path, MANIFEST)) : null;
        loaded = kind === 'json' ? loadFolder(loc.path, { anyFormat: true }) : (await openStore(loc).read({ anyFormat: true }))!;
      } catch (e) { failFrom(e); }
      const { raw, notes } = loaded;
      // A 2.0 base still in the old single-file container only changes container.
      const already = isCanonicalFormat(raw?.archlens);
      if (already && loc.kind === 'folder') fail(`${file} já está no formato ${FORMAT}`);
      if (kind === 'markdown') fail(`${file}: "archlens migrate" converte só bases json; esta base usa o conector markdown`);
      const res = already ? { raw, report: null, errors: validateModel(raw).errors, diffs: [] } : migrateRaw(raw!);
      if (res.errors.length) { printIssues(res.errors, 'ERRO'); fail('corrija os erros do modelo antes de migrar; nada foi gravado', 2); }
      if (res.diffs.length) {
        for (const d of res.diffs) console.log(`  diferença: ${d}`);
        fail(`E_MIGRATE_EQUIV: a tradução para ${FORMAT} não reproduz o modelo (${res.diffs.length} diferença(s)); nada foi gravado`, 2);
      }
      let dest: OpenedStore, docPath: string, replacing: string | undefined;
      if (loc.kind === 'folder') {
        try { dest = openStore({ ...loc, exists: true }); } catch (e) { failFrom(e); }
        docPath = loc.docPath;
        assertDocOwned(dest, docPath); // before anything is written: a foreign document would stop us after the swap
        // In place: copy the folder, save the 2.0 base over the copy (files of the user and split files that end up
        // empty stay), read it back, then swap; the old folder is removed only after the swap.
        const tmp = `${loc.path}.migrate-${process.pid}`;
        const old = `${loc.path}.old-${process.pid}`;
        // Relationship ids change (uses → serving); toCanonical keeps order and count, so origins follow the index.
        const oldIds = relationshipIds(raw), newIds = relationshipIds(res.raw);
        const relOrigins = new Map<string, string>();
        (raw!.model?.relationships ?? []).forEach((r, i) => {
          const from = loaded.origins?.relationships.get(oldIds.get(r)!);
          if (from) relOrigins.set(newIds.get(res.raw!.model.relationships![i])!, from);
        });
        const origins = { elements: loaded.origins?.elements ?? new Map<string, string>(), relationships: relOrigins };
        try {
          cpSync(loc.path, tmp, { recursive: true });
          saveFolder(tmp, res.raw!, { notes, origins, layout: loaded.layout });
          const back = loadFolder(tmp);
          if (canonicalJson(back.raw) !== canonicalJson(res.raw)) throw new Error('E_STORE_MIGRATE: a pasta gravada não reproduz o modelo convertido; nada foi trocado');
          renameSync(loc.path, old);
          renameSync(tmp, loc.path);
        } catch (e) {
          rmSync(tmp, { recursive: true, force: true });
          if (existsSync(old) && !existsSync(loc.path)) renameSync(old, loc.path);
          failFrom(e);
        }
        // Past the swap the base is migrated: a leftover old folder (EBUSY/EPERM on Windows) is only a warning.
        try { rmSync(old, { recursive: true, force: true }); } catch {
          console.warn(`  aviso: não consegui apagar ${relPath(old)}; remova-o à mão`);
        }
      } else {
        const to = resolve(args.to && args.to !== true ? args.to : join(dirname(loc.path), 'architecture'));
        let target: ReturnType<typeof resolveBase>;
        try { target = resolveBase(to, { create: true }); } catch (e) {
          fail((e as CodedError).code === 'E_STORE_NOT_BASE' && !(args.to && args.to !== true) ? `${(e as Error).message}; use --to <pasta> para escolher outro destino` : (e as Error).message);
        }
        if (target.exists) fail(`E_STORE_EXISTS: ${relPath(to)} já tem uma base (${MANIFEST}); escolha outra pasta com --to`);
        docPath = extname(loc.path).toLowerCase() === '.md' ? loc.path : join(dirname(loc.path), 'ARCHITECTURE.md');
        try { dest = openStore({ ...target, docPath }); } catch (e) { failFrom(e); }
        replacing = docPath === loc.path ? loc.path : undefined; // the old .md is replaced by the generated one
        assertDocOwned(dest, docPath, { replacing });
        const existed = existsSync(to); // resolveBase only lets an empty folder through, so everything inside is ours
        try {
          // Not writeBase: a refusal must still reach the cleanup below.
          await dest.apply(diffRaw(null, { raw: res.raw!, notes }), { baseVersion: null });
          if ((await dest.read())?.version !== contentVersion({ raw: res.raw!, notes })) throw new Error('E_STORE_MIGRATE: a pasta gravada não reproduz o modelo convertido; nada foi trocado');
        } catch (e) {
          if (existed) for (const n of readdirSync(to)) rmSync(join(to, n), { recursive: true, force: true });
          else rmSync(to, { recursive: true, force: true });
          failFrom(e);
        }
      }
      const back = await loadBase(dest);
      if (back.notes!.assumptions != null && res.raw!.assumptions?.length) {
        console.warn(`  aviso: notes/assumptions.md substitui a lista de premissas do manifesto no documento`);
      }
      const doc = writeDoc(dest, back, docPath, { replacing });
      console.log(`✓ ${dest.describe()} no formato ${FORMAT}; ${relPath(doc)} regenerado`);
      if (res.report) {
        for (const l of reportLines(res.report)) console.log(`  ${l}`);
        console.log('  aviso: planos gerados antes da migração não se aplicam mais (a base mudou); gere-os de novo');
      }
      console.log(`  commit sugerido: git add ${relPath(dest.locator.path)} ${relPath(doc)} && git commit -m "chore(archlens): base migrada para o formato ${FORMAT}"`);
      break;
    }
    case 'scan': {
      const usage = 'uso: archlens scan <pasta|url-git> [--ref r] [--base b] [--out inventario.json] [--json] [--helm-render]\n'
        + '      archlens scan <pasta|url-git> --as system|service [--system <id>] [--id <id>] --delta d.json [--from inventario.json]';
      const val = (k: Option) => (args[k] && args[k] !== true ? args[k] : undefined);
      if (!file && !val('from')) fail(usage);
      let base: Model | null = null;
      const newBase = (at?: string | null) => console.warn(at
        ? `  aviso: nenhuma base encontrada; o delta será para uma base nova: a base será criada em ${relPath(at)} pelo primeiro "apply".`
        : '  aviso: nenhuma base encontrada; o delta será para uma base nova. Use --base para apontar a base existente.');
      try {
        // --base may name a base the first merge will create (missing or empty folder); scan only reads it
        const st = openStore(resolveBase(val('base'), { create: !!val('base') }));
        const loaded = await st.read() ?? { raw: null };
        base = loaded.raw ? normalizeModel(loaded.raw) : null;
        if (!base) newBase(val('base') ? st.locator.path : null);
      } catch (e) {
        if (e instanceof CliError) throw e;
        if (val('base') || (e as CodedError).code === 'E_STORE_FORMAT') failFrom(e);
        newBase();
      }
      if (args.delta) {
        const role = val('as');
        if (!['system', 'service'].includes(role!)) fail('E_SCAN_ROLE: informe o papel do repositório com --as system|service (rode sem --delta para ver a sugestão)');
        if (role === 'service' && !val('system')) fail('E_SCAN_ROLE: com --as service, informe o sistema com --system <id>');
        const kindOf = (x: string) => (base?.elements.get(x) ? c4KindOf(base, base.elements.get(x)!) : null);
        if (base && role === 'service' && !base.elements.has(val('system')!)) console.warn(`  nota: o sistema ${val('system')} não existe na base e será criado pelo delta`);
        if (base && val('system') && base.elements.has(val('system')!) && kindOf(val('system')!) !== 'softwareSystem') fail(`E_SCAN_TARGET: "${val('system')}" não é um software system`);
        if (base && val('id') && base.elements.has(val('id')!) && kindOf(val('id')!) !== (role === 'system' ? 'softwareSystem' : 'container')) {
          fail(`E_SCAN_TARGET: "${val('id')}" na base não é um ${role === 'system' ? 'software system' : 'container'}`);
        }
      }
      let inv: Inventory;
      try { inv = val('from') ? readInventory(val('from')!) : scanSource(file!, { ref: val('ref'), helmRender: !!args['helm-render'] }); } catch (e) { failFrom(e); }
      if (val('out')) atomicWrite(val('out')!, JSON.stringify(inv, null, 2) + '\n');
      if (!args.delta) {
        const s = summarize(inv, base);
        console.log(args.json ? JSON.stringify(s, null, 2) : formatSummary(s));
        break;
      }
      if (args.delta === true) fail(usage);
      const delta = toDelta(inv, { role: val('as') as 'system' | 'service', system: val('system'), id: val('id'), base });
      atomicWrite(args.delta, JSON.stringify(delta, null, 2) + '\n');
      console.log(`✓ delta em ${args.delta}: ${delta.model!.elements!.length} elemento(s), ${delta.model!.relationships!.length} relação(ões)${delta.ops ? `, ${delta.ops.length} sugestão(ões) de retired para confirmar` : ''}`);
      console.log(`  próximo passo: archlens plan <base> ${args.delta} --out plano.json`);
      break;
    }
    case 'check': {
      await assertWritable(store!);
      const { errors } = validateModel(base!.raw);
      let states: OutputState[] = [];
      try { if (!errors.length) states = outputStates(store!, base as Snapshot); } catch (e) {
        if ((e as CodedError).code !== 'E_STORE_CONFIG') throw e;
        errors.push({ code: 'E_STORE_CONFIG', path: MANIFEST, message: (e as Error).message, hint: 'corrija a opção ou tire-a' });
      }
      const behind = states.filter(s => !s.current);
      const stale = behind.some(s => s.kept);
      if (args.json) {
        console.log(JSON.stringify({ ok: !errors.length && !stale, errors, stale,
          behind: behind.map(({ output, path, revision, kept, missing }) => ({ output, path: relPath(path), revision, kept, missing })) }, null, 2));
      } else {
        printIssues(errors, 'ERRO');
        for (const s of behind) {
          const run = `rode "${updateCommand(store!, [s.output])}"`;
          const what = s.missing ? `${relPath(s.path)} não existe: ${run}` : `${relPath(s.path)} desatualizado (${revisionName(s)}): ${run} (a base mudou depois dele, ou ${s.output === 'document' ? 'ele foi editado à mão' : 'ele não tem todas as visões salvas'})`;
          console.log(s.kept ? `✗ ${what}` : `  aviso: ${what}; a base não o mantém em dia ("outputs" em ${MANIFEST})`);
        }
        for (const s of states) if (s.current) console.log(`✓ ${relPath(s.path)} em dia com ${store!.describe()}`);
        if (!errors.length && !states.length) console.log(`✓ ${store!.describe()} válida; nenhum arquivo salvo`);
      }
      process.exitCode = errors.length || stale ? 1 : 0;
      break;
    }
    case 'plan': {
      const usage = 'uso: archlens plan <base> <delta.json> --out <plano.json> [--answers <plano-anterior.json>] [--json]\n'
        + '  sem <delta.json>, --answers reaproveita o delta do plano anterior';
      if (!args.out || args.out === true) fail(usage);
      const names = { base: file ?? relPath(store!.locator.path), plan: args.out };
      const planned = await planCommand(store!, args._[2], args, args.out, names);
      if (!planned) fail(usage);
      process.exitCode = planned.exitCode;
      if (args.json || planned.plan.blocked) break;
      const next = planned.plan.state === 'final'
        ? `archlens apply ${names.base} ${args.out}`
        : `responda os itens pendentes em ${args.out} (campo "resolution") e rode: archlens plan ${names.base} --answers ${args.out} --out ${withArgs('<novo>', names)}`;
      console.log(`  próximo passo: ${next}`);
      break;
    }
    case 'apply': {
      const usage = 'uso: archlens apply <base> <plano.json> [--read-check resposta.json…]   (o plano precisa estar final: archlens plan)\n'
        + '  base gbrain no modo mcp: archlens apply <base> --receipts resposta.json… | --resume [id] | --undo [id]';
      const names = { base: file ?? relPath(store!.locator.path), plan: args._[2] ?? '<plano>' };
      const flow = (['receipts', 'resume', 'undo'] as const).find(k => args[k] !== undefined);
      // A convert to the MCP gbrain in flight: its receipts, resume and undo run on the connector it asked for.
      const pend = flow && !store!.remote ? pendingConvertToMcp(store!.locator) : null;
      if (flow || args['read-check'] !== undefined) {
        if (!store!.remote && !pend) fail(`E_STORE_UNSUPPORTED: ${store!.describe()} não é uma base gbrain no modo mcp; --read-check, --receipts, --resume e --undo só valem para ela`);
        if (args.out === true || ((flow === 'receipts' || !flow) && args[flow ?? 'read-check'] === true)) fail(usage);
      }
      await loadBase(store!);
      if (pend) {
        // Not a whole store, only what the requests use; with `convert`, remoteApply never reads the base.
        await remoteApply({ remote: pend.connector.remote, describe: pend.connector.describe, locator: store!.locator } as OpenedStore, flow!, args, names, {
          convert: true,
          committed: async () => {
            let done: Converted;
            try { done = await finishConvertToMcp(store!.locator); } catch (e) { failFrom(e, 2); }
            await afterConvert(store!.locator, done);
          },
        });
        break;
      }
      if (flow) { await remoteApply(store!, flow, args, names); break; }
      if (!args._[2]) fail(usage);
      const plan = readJson(args._[2]) as Plan;
      if (!store!.remote) { await applyCommand(store!, plan, names); break; }
      await assertWritable(store!);
      if (isFinal(plan) && plan.ops?.length) outputsToKeep(store!);
      // an option without a value was refused above
      const readCheck = args['read-check'] ? [args['read-check'] as string, ...args._.slice(3)].map(readJson) as RemoteResponse[] : undefined;
      let res: Awaited<ReturnType<typeof applyPlanTo>>;
      try { res = await applyPlanTo(store!, plan, { readCheck }); } catch (e) { failApi(e, names); }
      if (!res.request) { if (!res.entry) console.log('= nada mudou; a base não foi regravada'); else await afterApply(store!, res as typeof res & { entry: RawChangelogEntry }); break; }
      handOver(store!, res.request, args, res.request.step === 'read-check'
        ? `archlens apply ${names.base} ${names.plan} --read-check <resposta.json>` : `archlens apply ${names.base} --receipts <resposta.json>`);
      if (res.apply) console.log(`  registro do apply: ${relPath(join(store!.locator.path, '.archlens', 'applies', `${res.apply}.json`))} (rodada ${res.entry?.id ?? '-'})`);
      break;
    }
    case 'show': {
      if (!args._[2]) fail('uso: archlens show <base> <plano.json> [--out f.md] [--json]');
      await loadBase(store!);
      let text: string;
      try {
        const data = await showPlan(store!, readJson(args._[2]) as Plan, { format: args.json ? 'json' : 'md' });
        text = args.json ? JSON.stringify(data, null, 2) + '\n' : data as string;
      } catch (e) { failFrom(e, 2); }
      if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
      break;
    }
    case 'merge': {
      const usage = 'uso: archlens merge <base> <delta.json> --plan <plano.json> [--answers <plano-anterior.json>]  |  archlens merge <base> --apply <plano.json>\n'
        + '  <base>: a pasta architecture/ ou o ARCHITECTURE.md (se não existir, a base é criada em architecture/)';
      if (args.plan && args.plan !== true) {
        const planned = args._[2] ? await planCommand(store!, args._[2], args, args.plan) : null;
        if (!planned) fail(usage);
        process.exitCode = planned.exitCode;
      } else if (args.apply && args.apply !== true) {
        const names = { base: file ?? relPath(store!.locator.path), plan: args.apply };
        // On the MCP gbrain the agent makes the writes, request by request: only "archlens apply" carries them.
        if (store!.remote) {
          fail(`E_STORE_UNSUPPORTED: ${store!.describe()} é uma base gbrain no modo mcp: "merge --apply" não grava por pedidos ao agente; nada foi gravado. `
            + `Rode "archlens remote ${names.base} pull", feche o plano com "archlens plan ${names.base} --answers ${names.plan} --out ${withArgs('<novo>', names)}" se ele estiver aberto, `
            + `e grave com "archlens apply ${names.base} ${names.plan}" (ou o plano novo)`, 2);
        }
        await loadBase(store!);
        await assertWritable(store!);
        const plan = readJson(args.apply) as Plan;
        let final: FinalPlan;
        try {
          const before = await store!.version(); // a plan without storeVersion is pinned to the version it was closed against
          ({ plan: final } = await finalize(store!, plan));
          if (!('storeVersion' in final)) final = { ...final, storeVersion: before };
        } catch (e) { failApi(e, names); }
        await applyCommand(store!, final, names);
      } else fail(usage);
      break;
    }
    case 'init': {
      const usage = 'uso: archlens init <pasta> --store json|markdown|gbrain [--name N] [--mode git|mcp] [--repo R] [--remote origin] [--branch main] [--server S] [--source-id ID] [--prefix archlens]';
      if (!file || !args.store || args.store === true) fail(usage);
      const dir = resolve(file);
      const opt = (k: Option) => (typeof args[k] === 'string' ? args[k] : undefined);
      const fields = { mode: opt('mode'), remote: opt('remote'), branch: opt('branch'), server: opt('server'), sourceId: opt('source-id'), prefix: opt('prefix') };
      // The manifest keeps `repo` relative to the base folder, so the base and the clone move together.
      const repo = opt('repo') && relative(dir, resolve(opt('repo')!));
      const store = Object.fromEntries(Object.entries({ kind: args.store, ...fields, repo }).filter(([, v]) => v !== undefined));
      const name = opt('name') ?? (basename(dirname(dir)) || 'Arquitetura');
      let path: string;
      try { path = initBase(dir, { name, store, warn: w => console.warn(`  aviso: ${w}`) }); } catch (e) { failFrom(e); }
      console.log(`✓ ${relPath(path)} criado (conector ${args.store}${store.mode ? `, modo ${store.mode}` : ''})`);
      console.log(`  próximo: planeje o conteúdo com a skill archlens-plan e grave com archlens-apply`);
      break;
    }
    case 'remote': {
      const usage = 'uso: archlens remote <base> pull [--out pedido.json] | pull --ingest <resposta.json…> [--out pedido.json] | check [--out pedido.json] | check --ingest <resposta.json…>\n'
        + '  base local que vai para o gbrain (store convert --mode mcp): archlens remote <base> check --server S [--prefix P] [--out pedido.json] | check --server S [--prefix P] --ingest <resposta.json…>';
      const action = args._[2];
      if (!file || !['pull', 'check'].includes(action) || args.ingest === true || args.out === true) fail(usage);
      let store = openBase(file);
      // The session check also works on a local base about to be converted: --server names the MCP server.
      if (!store.remote && action === 'check' && typeof args.server === 'string' && store.kind !== 'gbrain') {
        store = gbrainMcpConnector(store.locator, validateStore({ kind: 'gbrain', mode: 'mcp', server: args.server, ...(typeof args.prefix === 'string' ? { prefix: args.prefix } : {}) }) as McpStore);
      }
      if (!store.remote) fail(`E_STORE_UNSUPPORTED: ${store.describe()} não é uma base gbrain no modo mcp; "archlens remote" só vale para ela`);
      const responses = args.ingest ? [args.ingest, ...args._.slice(3)].map(readJson) as RemoteResponse[] : null;
      let res: { request?: RemoteRequest; done?: Pulled; session?: Session };
      try {
        if (action === 'pull') res = responses ? store.remote.pullIngest(responses) : { request: store.remote.pull() };
        else res = responses ? { session: store.remote.checkIngest(responses) } : { request: store.remote.check() };
      } catch (e) { failFrom(e); }
      if (res.request) {
        const out = typeof args.out === 'string' ? args.out : store.remote.requestPath(res.request);
        atomicWrite(out, JSON.stringify(res.request, null, 2) + '\n');
        console.log(`✓ pedido "${res.request.step}" em ${relPath(out)}: ${res.request.calls.length} chamada(s) ao MCP do gbrain`);
        console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${res.request.id}", "results": [...] }; `
          + `depois rode "archlens remote ${file} ${action} --ingest <resposta.json>"`);
      } else if (res.done) {
        console.log(`✓ espelho de ${store.describe()} em dia: ${res.done.fetched.length} página(s) lidas, ${res.done.removed.length} removida(s)`);
      } else {
        const s = res.session!;
        console.log(`✓ sessão do MCP conferida (${s.identity.transport}); gravar pelo MCP ${s.write ? 'liberado (conjunto completo de ferramentas)'
          : `não liberado (${s.reason}): pull, plan, show e query funcionam; para gravar, o servidor precisa permitir o conjunto completo, ou use o modo git`}`);
      }
      break;
    }
    case 'store': {
      const usage = 'uso: archlens store convert <base> --to markdown|json [--force] | --to gbrain --mode git --repo R [--remote origin] [--branch main] [--prefix archlens]\n'
        + '  | --to gbrain --mode mcp --server S [--source-id ID] [--prefix archlens]   (o agente faz as gravações; veja "archlens remote <base> check --server S")';
      if (file !== 'convert' || !args.to || args.to === true) fail(usage);
      const target = args._[2];
      let loc: ReturnType<typeof resolveBase>;
      try { loc = resolveBase(target); } catch (e) { failFrom(e); }
      if (loc.kind !== 'folder' || !loc.exists) fail(`E_STORE_CONVERT: ${target ?? '.'} não é uma pasta de base (migre bases antigas com "archlens migrate")`);
      outputsToKeep(openStore(loc)); // before anything is written
      let res: Converted & Partial<Pick<ConvertRequested, 'request' | 'apply' | 'connector'>>;
      try {
        if (args.to === 'gbrain') {
          const opt = (k: Option) => (typeof args[k] === 'string' ? args[k] : undefined);
          // The manifest keeps `repo` relative to the base folder, so the base and the clone move together.
          const repo = opt('repo') && relative(loc.path, resolve(opt('repo')!));
          const store = Object.fromEntries(Object.entries({ kind: 'gbrain', mode: opt('mode'), remote: opt('remote'), branch: opt('branch'), prefix: opt('prefix'), repo, server: opt('server'), sourceId: opt('source-id') }).filter(([, v]) => v !== undefined));
          res = await convertToGbrain(loc, store) as typeof res; // with `request` there is nothing of Converted beyond the pages
          if (res.request) {
            // MCP mode: the agent makes the writes; the folder changes with the last receipt.
            const out = typeof args.out === 'string' ? args.out : res.connector!.remote.requestPath(res.request);
            atomicWrite(out, JSON.stringify(res.request, null, 2) + '\n');
            console.log(`✓ pedido "apply" em ${relPath(out)}: ${res.request.calls.length} chamada(s) ao MCP do gbrain, ${res.pages} página(s) (só criação; o prefixo precisa estar vazio)`);
            console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${res.request.id}", "results": [...] }; `
              + `depois rode "archlens apply ${target ?? '.'} --receipts <resposta.json>" (a pasta local só muda com o último recibo)`);
            console.log(`  registro: ${relPath(join(loc.path, '.archlens', 'applies', `${res.apply}.json`))}`);
            break;
          }
          for (const w of res.warnings!) console.warn(`  aviso: ${w}`);
        } else res = await convertFolder(loc, String(args.to), { force: args.force === true });
      } catch (e) { failFrom(e); }
      await afterConvert(loc, res);
      break;
    }
    default:
      fail(`comando desconhecido "${cmd}"\n\n${HELP}`);
  }
}

main().catch((e: Error) => {
  console.error(`archlens: ${e instanceof CliError ? e.message : e.stack || e.message}`);
  process.exit(e instanceof CliError ? e.exitCode : 1);
});
