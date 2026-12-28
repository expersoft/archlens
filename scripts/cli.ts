#!/usr/bin/env node
// archlens CLI — model → knowledge base (ARCHITECTURE.md) → C4 / ArchiMate views → animated HTML.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync, rmSync, readdirSync, cpSync } from 'node:fs';
import { dirname, basename, extname, join, resolve, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeModel, c4KindOf } from './lib/model.ts';
import { validateModel } from './lib/validate.ts';
import { resolveView } from './lib/query.ts';
import { suggestViews } from './lib/suggest.ts';
import { renderViews, deliverHtml, buildDiagrams } from './lib/build.ts';
import { applyAndDocument, assertDocOwned as docOwned, writeDocument } from './lib/apply-flow.ts';
import { behindAfter, outputStates, readOutputs } from './lib/outputs.ts';
import type { OutputName, OutputState, SavedFile } from './lib/outputs.ts';
import { mergeError, canonicalJson, relationshipIds } from './lib/merge.ts';
import { plan as planOf, finalize, apply as applyPlanTo, answersOf, isFinal, preview as previewOf, show as showPlan, query as queryBase } from './lib/api.ts';
import { formatPlanReport } from './lib/merge-report.ts';
import { previewSummary, annotateView } from './lib/preview.ts';
import { resolveBase, openStore, MANIFEST, assertWritable as storeWritable } from './lib/store/index.ts';
import { diffRaw, contentVersion } from './lib/store/ops.ts';
import { migrateRaw, reportLines } from './lib/migrate.ts';
import { FORMAT, isCanonicalFormat } from './lib/canonical.ts';
import { saveFolder, loadFolder, storeKind } from './lib/store/folder.ts';
import { initBase, validateStore } from './lib/store/config.ts';
import { gbrainMcpConnector } from './lib/store/gbrain-mcp.ts';
import { convertFolder, convertToGbrain, pendingConvertToMcp, finishConvertToMcp } from './lib/store/convert.ts';
import { scanSource } from './lib/scan/index.ts';
import { summarize, formatSummary } from './lib/scan/summary.ts';
import { toDelta } from './lib/scan/to-delta.ts';
import type { FinalPlan } from './lib/api.ts';
import type { ApplyStep } from './lib/apply-flow.ts';
import type { BuildError, Delivery, DeliverOptions, RenderedViews, RenderOptions } from './lib/build.ts';
import type { CodedError } from './lib/coded-error.ts';
import type { CheckProgress } from './lib/deliver.ts';
import type { Notes } from './lib/doc.ts';
import type { Delta, RawChangelogEntry, RawModel, RawRelationship, ViewSpec } from './lib/formats.ts';
import type { Answers, Plan } from './lib/merge.ts';
import type { Model } from './lib/model.ts';
import type { Docs } from './lib/node-doc.ts';
import type { PlanPreview } from './lib/preview.ts';
import type { Inventory } from './lib/scan/index.ts';
import type { McpStore } from './lib/store/config.ts';
import type { Connector, Locator, ReadOptions } from './lib/store/contract.ts';
import type { Converted, ConvertRequested } from './lib/store/convert.ts';
import type { JsonBase } from './lib/store/folder.ts';
import type { ApplyProgress, Pulled, RemoteRequest, RemoteResponse, Session } from './lib/store/gbrain-mcp.ts';
import type { OpenedStore } from './lib/store/index.ts';
import type { MaybeEmpty, Snapshot } from './lib/store/ops.ts';
import type { Finding } from './lib/validate.ts';
import type { SpecInput } from './lib/view-ir.ts';
// Only the types: "serve" loads the server of the GUI when it runs, by import().
import type { GuiServer } from '../apps/gui/server/app.ts';
import type { GuiConfig } from '../apps/gui/server/config.ts';

/** The options some command reads. parseArgs keeps the others too, and nothing looks at them. */
type Option = 'answers' | 'apply' | 'as' | 'base' | 'branch' | 'config' | 'delta' | 'depth' | 'doc' | 'element' | 'endpoint' | 'env-file' | 'force'
  | 'format' | 'from' | 'full' | 'helm-render' | 'help' | 'host' | 'id' | 'ingest' | 'json' | 'llm' | 'mode' | 'model' | 'name' | 'open' | 'out'
  | 'out-dir' | 'plan' | 'port' | 'prefix' | 'read-check' | 'receipts' | 'ref' | 'remote' | 'repo' | 'resume' | 'server' | 'shots' | 'source-id'
  | 'spec' | 'store' | 'strict' | 'suggested' | 'system' | 'title' | 'to' | 'undo' | 'via' | 'view';
/** The command line: `_` has the command and its arguments; an option without a value is true. */
type Args = { _: string[] } & { [K in Option]?: string | true };
/** How the messages name the base and the plan of the command line. */
interface Names { base: string; plan: string }
type BuildPreview = PlanPreview & { label: string; name: string };
interface LlmArgs { provider?: string; model?: string; endpoint?: string }

const HELP = `archlens — arquitetura como modelo, diagramas como consultas

Uso: archlens <comando> [base] [opções]

Base: a pasta architecture/ (fonte da verdade), o ARCHITECTURE.md gerado (aponta para ela) ou nada (procura a
partir do diretório atual). Bases 1.x (pasta, .md com bloco archlens-json ou modelo .json) são recusadas
(E_STORE_FORMAT): "archlens migrate <base>" converte para o formato 2.0.

Planejar (nunca grava a base)
  plan      <base> <delta.json> --out p.json  compara o delta com a base e grava o plano (aberto: com perguntas; final: pronto)
            [--answers antigo.json]         reaproveita as respostas de um plano anterior (sem delta, usa o delta dele)
  show      <base> p.json [--out f.md] [--json]   relatório do plano (aberto ou final): decisões, mudanças, relações e visões
  scan      <pasta|url> [--base b] [--out inv.json] [--json]   lê um repositório: inventário e papel sugerido
            <pasta|url> --as system|service [--system id] [--id id] --delta d.json [--from inv.json]   monta o delta

Aplicar (grava a base)
  init      <pasta> --store json|markdown|gbrain [--name N]   cria a base (archlens.json) com o repositório escolhido
            gbrain --mode git --repo R [--remote origin] [--branch main] [--prefix archlens]   R: clone do repositório do gbrain
            gbrain --mode mcp --server S [--source-id ID] [--prefix archlens]   S: nome do MCP configurado no Claude Code
  apply     <base> p.json                    grava um plano final (se a base mudou, refaça o plano com --answers) e registra o histórico;
            o documento e os diagramas só saem junto com "outputs": ["document", "diagrams"] no archlens.json
            base gbrain no modo mcp: grava o pedido de releitura; com --read-check resposta.json, o pedido de gravação
            <base> --receipts resposta.json…   confere os recibos do gbrain e atualiza o espelho
            <base> --resume [id] | --undo [id]   pede o que falta gravar, ou devolve as páginas ao que eram (.archlens/applies/)
  doc       <base> [--out f.md]            regenera o ARCHITECTURE.md (gerado; edite architecture/notes/*.md)
  build     <base> [--out-dir DIR]           ARCHITECTURE.md + HTML (padrão: architecture/diagrams/)
  migrate   <base 1.x> [--to DIR]           converte uma base 1.x (pasta, .md ou .json) para o formato 2.0
  remote    <base> pull [--out pedido.json]   base gbrain no modo mcp: grava o pedido de chamadas ao MCP (o agente executa)
            <base> pull --ingest resposta.json… [--out pedido.json]   lê as respostas; grava o próximo pedido ou atualiza o espelho local
            <base> check [--out pedido.json] | check --ingest resposta.json   confere a sessão do MCP (whoami) e se gravar está liberado
            <base local> check --server S [--prefix P] [--out pedido.json]   idem numa base local que vai para o gbrain (store convert --mode mcp)
  store convert <base> --to markdown|json [--force]   grava a base em outro conector (mesma pasta; versão inalterada)
            <base> --to gbrain --mode git --repo R [--remote origin] [--branch main] [--prefix archlens]   leva a base para o gbrain (e de volta com --to json|markdown)
            <base> --to gbrain --mode mcp --server S [--source-id ID] [--prefix archlens]   idem pelo MCP: grava o pedido; o agente cria as páginas; conclui com apply --receipts

Consultar (nunca grava a base)
  views     <base>                           lista as visões definidas e sugere novas
  query     <base> --view k | --spec J [--format md|json] [--out f]   responde em markdown (padrão) ou JSON: elementos por camada/nível, relações, matriz de impacto
  query     <base> --element id [--depth N] [--via t1,t2] [--format md|json]   cartão do elemento: pai, filhos, relações, fontes, rodadas; --depth N inclui "Em volta"
  query     <base> --element id --doc [--out f]   documentação do nó como está na página, para editar (só markdown e gbrain)
  resolve   <base> --view k | --spec J       imprime o view IR (nós/arestas) de uma visão
  render    <base> --out f.html [seleção]    gera o HTML animado
  deliver   <base> --out f.html [seleção]    render + screenshots 1920×1080/1280×720 + checagens
  validate  <base>                         valida schema, referências, hierarquia C4 e regras ArchiMate
  check     [base] [--json]               valida e compara os arquivos salvos com a base: falha pelos que "outputs" mantém em dia, avisa dos demais (CI / pre-commit)
  extract   <base> [--out m.json]          imprime o modelo canônico em JSON
  serve     <base> [--port N] [--host H] [--open] [--llm anthropic|openai [--model M] [--endpoint URL] [--env-file PATH] [--plan]]
            abre a GUI (navegador) sobre a base; padrão 127.0.0.1:5180; --llm liga a busca em texto (chave no ambiente ou .env); --plan liga o modo Planejar (exige --llm)
            --config archlens-gui.json [--port N] [--host H] [--open]   a GUI sobre várias bases

Atalhos
  merge     <base> <delta.json> --plan p.json  o mesmo que "plan"
  merge     <base> --apply p.json               fecha o plano respondido e o grava (o mesmo que responder e "apply")

Seleção de visões (render/deliver)
  --view k1,k2        visões do modelo pelo key (padrão: todas as definidas)
  --spec J            JSON inline, arquivo .json, ou lista, com view specs ad hoc
  --suggested         inclui as visões sugeridas por "views"

Prévia de um delta ainda não mergeado (render/deliver/build/resolve/views; nunca grava o ARCHITECTURE.md)
  --delta D           a base com o delta D aplicado (decisões pendentes no padrão do plano)
  --plan P            idem, a partir de um plano (usa as respostas já dadas)

Opções
  --json              saída em JSON (validate, views, resolve, plan, merge --plan)
  --answers P         plan, merge --plan: pré-preenche as respostas do plano P (gere de novo após responder "same")
  --title T           título da página
  --shots DIR         pasta dos screenshots (deliver; padrão: <out>.shots/)
  --full              render, deliver, build: desenha por inteiro também a visão grande demais, que sem isso vira mapa
                      resumido (pode levar minutos)
  --strict            deliver, build: não substitui a saída se alguma checagem ou visão falhar (código 3)
  --open              abre o HTML no navegador ao final
`;

function parseArgs(argv: string[]): Args {
  const args: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (k === '_') fail('opção desconhecida "--_"'); // args._ is the list of arguments
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[k as Option] = true; else { args[k as Option] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

const relPath = (p: string) => relative(process.cwd(), p) || '.';

/** The knowledge base named by `arg` (or found from the cwd); exits with the store's message on errors. */
function openBase(arg: string | undefined, { create = false }: { create?: boolean } = {}): OpenedStore {
  try { return openStore(resolveBase(arg, { create })); } catch (e) { fail((e as Error).message); }
}

async function loadBase(store: Pick<Connector, 'read'>, opts?: ReadOptions): Promise<MaybeEmpty> {
  try { return await store.read(opts) ?? { raw: null, notes: {} }; } catch (e) { fail((e as Error).message); }
}

async function requireRaw(store: OpenedStore): Promise<Snapshot> {
  const res = await loadBase(store);
  if (!res.raw) fail(`base não encontrada: ${store.describe()} (crie-a com "archlens plan <base> delta.json --out plano.json" e "archlens apply")`);
  return res as Snapshot;
}

async function assertWritable(store: Connector): Promise<void> {
  try { await storeWritable(store); } catch (e) { fail((e as Error).message); }
}

/** Exits with E_STORE_DOC_FOREIGN when `out` is a document this base does not own (see apply-flow). */
function assertDocOwned(store: Connector, out?: string, opts?: { replacing?: string }): void {
  try { docOwned(store, out, opts); } catch (e) { fail((e as Error).message); }
}

/** Regenerates ARCHITECTURE.md (or `out`) from a folder base; exits when the document is not this base's. */
function writeDoc(store: Connector, { raw, notes, docs }: MaybeEmpty, out?: string, { replacing }: { replacing?: string } = {}): string {
  try { return writeDocument(store, raw!, notes, { docs, out, replacing }); } catch (e) { fail((e as Error).message); }
}

function fail(msg: string, code = 1): never { console.error(`archlens: ${msg}`); process.exit(code); }

/** The JSON of a file, as someone wrote it. The casts give the shape it should have: the api checks plans, deltas and receipts, and readInventory the inventory. */
function readJson(path: string): unknown {
  if (!existsSync(path)) fail(`arquivo não encontrado: ${path}`);
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { fail(`${path}: JSON inválido: ${(e as Error).message}`); }
}

/** The inventory of an earlier "scan --out" (scan --from): the top is checked, not each fact. */
function readInventory(path: string): Inventory {
  const isObj = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const listOf = (v: unknown) => Array.isArray(v) && v.every(isObj);
  const inv = readJson(path) as Inventory | null;
  if (inv?.['archlens-inventory'] !== '1.0' || !isObj(inv.repo) || !isObj(inv.files) || !listOf(inv.facts) || !listOf(inv.skipped)) {
    throw new Error(`E_SCAN_INVENTORY: ${path} não é um inventário do archlens (gere com "archlens scan <pasta> --out ${path}")`);
  }
  return inv;
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

/** The revision a saved file came from, as the CLI says it. */
const revisionName = (f: SavedFile) => (f.revision === null ? 'revisão desconhecida' : `revisão ${f.revision}`);

/** The command that brings these saved outputs up to date. A document kept elsewhere is named itself: the folder alone would make another one. */
function updateCommand({ locator }: Connector, outputs: OutputName[]): string {
  const { path, docPath } = locator;
  const elsewhere = docPath && resolve(docPath) !== resolve(dirname(path), 'ARCHITECTURE.md');
  return `archlens ${outputs.every(o => o === 'document') ? 'doc' : 'build'} ${relPath(elsewhere ? docPath : path)}`;
}

const printCheck = ({ done, total, key, viewport }: CheckProgress) => console.log(`  visão ${done} de ${total}: ${key} ${viewport}`);

function printIssues(list: Finding[], label: string): void {
  for (const i of list) console.log(`  ${label} ${i.code}  ${i.message}\n      em ${i.path} — ${i.hint}`);
}

function loadSpecs(arg: string | true | undefined): SpecInput[] {
  if (!arg || arg === true) return [];
  const text = existsSync(arg) ? readFileSync(arg, 'utf8') : arg;
  let v: SpecInput | SpecInput[]; // resolveView checks what it uses
  try { v = JSON.parse(text); } catch (e) { fail(`--spec inválido: ${(e as Error).message}`); }
  return Array.isArray(v) ? v : [v];
}

/** In a preview, `defined` is the preview's view list (base views stay selectable even if the delta drops them). */
function selectSpecs(model: Model, args: Args, defined: ViewSpec[] = model.views): SpecInput[] {
  let specs: SpecInput[] = [];
  if (args.view && args.view !== true) {
    for (const k of String(args.view).split(',')) {
      const v = defined.find(x => x.key === k) ?? suggestViews(model).find(x => x.key === k);
      if (!v) fail(`visão "${k}" não existe (veja "archlens views")`);
      specs.push(v);
    }
  }
  specs.push(...loadSpecs(args.spec));
  if (args.suggested) specs.push(...suggestViews(model).filter(s => !defined.some(v => v.key === s.key)));
  if (!specs.length) specs = defined.length ? defined : suggestViews(model);
  if (!specs.length) fail('nenhuma visão definida nem sugerida');
  return specs;
}

/** The rendering lines: the layout of each view on stdout, the warnings on stderr. */
function printWarnings(lines: string[]): void {
  for (const l of lines) (l.startsWith('  aviso:') ? console.warn : console.log)(l);
}

/** Awaits a rendering of build.ts; on its refusals, prints what came before and exits with code 2. */
async function rendered<T>(promise: Promise<T>): Promise<T> {
  try { return await promise; } catch (e) {
    if (!(e as CodedError).code?.startsWith('E_BUILD_')) throw e;
    printWarnings((e as BuildError).warnings ?? []);
    if ((e as BuildError).errors) printIssues((e as BuildError).errors!, 'ERRO');
    fail((e as Error).message, 2);
  }
}

async function buildHtml(raw: RawModel, specs: SpecInput[], opts: RenderOptions): Promise<RenderedViews> {
  const res = await rendered(renderViews(raw, specs, opts));
  printWarnings(res.warnings);
  return res;
}

function openFile(path: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : (existsSync('/proc/sys/fs/binfmt_misc/WSLInterop') ? 'wslview' : 'xdg-open');
  const a = process.platform === 'win32' ? ['/c', 'start', '', path] : [path];
  try { spawn(cmd, a, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* ignore */ }
}

/** The options of deliverHtml / buildDiagrams from the command line (--title, --shots, --strict, --full). */
const deliverOpts = (args: Args, preview: BuildPreview | null, docs?: Docs) => ({ title: typeof args.title === 'string' ? args.title : undefined, preview, docs: preview ? undefined : docs, shots: args.shots && args.shots !== true ? args.shots : true, strict: !!args.strict, full: !!args.full });

/** Prints a delivery (rendering lines, quality table, result) and returns the exit code: 1 when a view was left out, 3 with quality
 *  problems; exits 3 when --strict refused it. */
async function deliver(delivery: Promise<Delivery>, args: Args): Promise<number> {
  const res = await rendered(delivery);
  reportDelivery(res);
  if (args.open) openFile(res.out);
  return res.failed.length ? 1 : res.problems ? 3 : 0;
}

/** The lines of a delivery; exits 3 when --strict refused it. */
function reportDelivery(res: Delivery): void {
  printWarnings(res.warnings);
  if (!res.available) {
    console.warn(`  aviso: checagem visual pulada: ${res.reason}`);
  } else {
    console.log('  visão                          viewport    largura  fonte');
    for (const r of res.results) {
      const status = r.issues.length ? '✗' : '✓';
      console.log(`  ${status} ${r.key.padEnd(30)} ${r.viewport.padEnd(10)} ${r.fill === null ? '   —' : `${(r.fill * 100).toFixed(0).padStart(3)}%`}   ${r.minFontPx ?? '—'}px`);
      for (const i of r.issues) console.log(`      ${i}`);
    }
    console.log(`  screenshots em ${res.shots}/`);
  }
  if (res.rejected) {
    const why = [res.problems && `${res.problems} checagem(ns) falharam`, res.failed.length && `${res.failed.length} visão(ões) fora da página`].filter(Boolean);
    fail(`${why.join(' e ')}; saída anterior mantida (--strict)`, 3);
  }
  console.log(`✓ ${res.out}${res.problems ? ` (com ${res.problems} alerta(s) de qualidade)` : ''}`);
}

/** Preview mode (--delta / --plan): the model with the delta applied, never written; exits on bad input. */
async function loadPreview(store: OpenedStore, args: Args): Promise<BuildPreview> {
  if (args.delta && args.plan) fail('use --delta ou --plan, não os dois');
  const input = (args.delta ?? args.plan)!; // main only gets here with one of the two
  if (input === true) fail('informe o arquivo: --delta <delta.json> ou --plan <plano.json>');
  await loadBase(store);
  const doc = readJson(input);
  let p: BuildPreview;
  try {
    const res = await previewOf(store, args.delta ? { delta: doc as Delta } : { plan: doc as Plan });
    if (res.warning) console.warn(`  aviso: ${res.warning}`);
    p = res.preview as BuildPreview; // label and name come below
  } catch (e) {
    if ((e as Refusal).errors) printIssues((e as Refusal).errors!.map(x => ({ path: '$', hint: '', ...x })), 'ERRO');
    fail((e as Error).message, 2);
  }
  p.label = `${basename(input)} · ${previewSummary(p)}`;
  p.name = `${basename(input).replace(/\.json$/i, '')}-preview`;
  return p;
}

/** key → resolution of the answered items of an earlier plan (for plan --answers). */
function answersFrom(old: Plan, delta?: Delta): { answers: Answers; delta: Delta; otherDelta: boolean } {
  let res: ReturnType<typeof answersOf>;
  try { res = answersOf(old, delta); } catch (e) {
    if ((e as CodedError).code !== 'E_PLAN_SCHEMA') throw e;
    throw mergeError('E_PLAN_SCHEMA', '--answers precisa de um plano do archlens (gerado por "archlens plan")');
  }
  if (res.otherDelta) console.warn('  aviso: o plano de --answers foi gerado com outro delta; confira as respostas pré-preenchidas');
  return res;
}

/** The api's messages name their arguments as <base>, <plano> and <novo>; say the real ones. */
function withArgs(msg: string, { base, plan }: Names): string {
  const novo = plan.replace(/\.json$/i, '') + '-2.json';
  return msg.replaceAll('<base>', base).replaceAll('<plano>', plan).replaceAll('<novo>', novo);
}

/** A refusal that lists errors: of the model or of the delta. */
type Refusal = CodedError & { errors?: (Pick<Finding, 'code' | 'message'> & Partial<Finding>)[] };
/** Exits with the api's refusal (code 2), its model errors listed first. */
function failApi(e: unknown, names: Names): never {
  if ((e as Refusal).errors) printIssues((e as Refusal).errors!.map(x => ({ path: '$', hint: '', ...x })), 'ERRO');
  fail(withArgs((e as Error).message, names), 2);
}

/**
 * plan / merge --plan: the plan of a delta (or, with --answers and no delta, of the delta of the earlier plan) against the
 * base, written to `out`. Returns the plan; exits 2 when it is blocked.
 */
async function planCommand(store: OpenedStore, deltaPath: string | undefined, args: Args, out: string, names?: Names): Promise<Plan | null> {
  await loadBase(store); // a base that cannot be read is reported before the arguments
  let planned: Plan;
  try {
    const old = args.answers && args.answers !== true ? readJson(args.answers) as Plan : null;
    const delta = deltaPath ? readJson(deltaPath) as Delta : undefined;
    const given = old ? answersFrom(old, delta) : null;
    if (!given && !delta) return null;
    planned = (await planOf(store, given?.delta ?? delta!, { answers: given?.answers })).plan;
  } catch (e) { fail((e as Error).message, 2); }
  atomicWrite(out, JSON.stringify(planned, null, 2) + '\n');
  if (args.json) console.log(JSON.stringify(planned, null, 2));
  else console.log(`${formatPlanReport(planned)}\n\n✓ plano em ${out}`);
  process.exitCode = planned.blocked ? 2 : 0;
  return planned;
}

/** The saved files that are behind the base, and the command that updates them; nothing when there are none. */
function printBehind(store: Connector, files: SavedFile[]): void {
  if (!files.length) return;
  console.log(`  ficaram para trás: ${files.map(f => `${relPath(f.path)} (${revisionName(f)})`).join(', ')}`);
  console.log(`  para atualizar: ${updateCommand(store, files.map(f => f.output))}`);
}

/** The option of what the base keeps up to date, checked before a write; exits when it is invalid or the document is not this base's. */
function outputsToKeep(store: Connector): OutputName[] {
  let outputs: OutputName[];
  try { outputs = readOutputs(store.locator.path); } catch (e) { fail((e as Error).message); }
  if (outputs.includes('document')) assertDocOwned(store);
  return outputs;
}

/**
 * The outputs a base just written keeps up to date, generated again: which were (`fresh`), and what to say of the ones that
 * failed, since the write stands. `doc`/`docError`: what the write already made of the document.
 */
async function refreshKept(store: OpenedStore, saved: MaybeEmpty, res: { outputs?: OutputName[]; doc?: string | null; docError?: unknown } = {}): Promise<{ fresh: OutputName[]; failed: string[] }> {
  const fresh: OutputName[] = [];
  const failed: string[] = [];
  const attempt = async (output: OutputName, what: string, make: () => unknown) => {
    try { await make(); fresh.push(output); } catch (err) {
      printWarnings((err as BuildError).warnings ?? []);
      failed.push(`a base foi gravada, mas ${what}: ${(err as Error).message}; rode "${updateCommand(store, [output])}"`);
    }
  };
  let kept: OutputName[] = [];
  try { kept = res.outputs ?? readOutputs(store.locator.path); } catch (err) { failed.push(`a base foi gravada, mas nenhum arquivo foi gerado: ${(err as Error).message}`); }
  if (kept.includes('document')) {
    await attempt('document', 'o ARCHITECTURE.md não foi gerado', () => {
      if (res.docError) throw res.docError;
      const doc = res.doc ?? writeDocument(store, saved.raw!, saved.notes, { docs: saved.docs });
      console.log(`✓ ${relPath(doc)}`);
    });
  }
  if (kept.includes('diagrams')) {
    await attempt('diagrams', 'os diagramas não foram gerados', async () => {
      console.log('… Regerando as visões salvas');
      reportDelivery(await buildDiagrams(store, { raw: saved.raw!, docs: saved.docs }, { onCheck: printCheck }));
    });
  }
  return { fresh, failed };
}

/**
 * What follows a write by apply / merge --apply: the revision, the preserved texts, the outputs the base keeps up to date, the
 * saved files left behind and the suggested commit. An output that fails is told apart from the write, which stands (exit 1).
 */
async function afterApply(store: OpenedStore, res: { entry: RawChangelogEntry; preserved: string[]; outputs?: OutputName[]; doc?: string | null; docError?: unknown }): Promise<void> {
  const saved = await loadBase(store); // what is on disk (a split model regroups items by file)
  const e = res.entry;
  const st = Object.keys(e.status ?? {}).length; // a plan edited by hand may have lost its lists
  const count = (list?: string[]) => list?.length ?? 0;
  console.log(`✓ ${store.describe()} (revisão ${saved.raw!.changelog!.length}, rodada ${e.id}): +${count(e.added)} ~${count(e.changed)} −${count(e.removed)}${e.docs?.length ? ` doc ${e.docs.length}` : ''}${st ? `, ${st} mudança(s) de status` : ''}`);
  for (const rel of res.preserved) console.log(`  texto da página removida guardado em ${relPath(join(store.locator.path, rel))}`);
  const { fresh, failed } = await refreshKept(store, saved, res);
  printBehind(store, behindAfter(store, fresh));
  const files = [relPath(store.locator.path), ...(fresh.includes('document') ? [relPath(store.locator.docPath!)] : [])];
  console.log(`  commit sugerido: git add ${files.join(' ')} && git commit -m ${JSON.stringify(`docs(arquitetura): ${e.summary}`)}`);
  if (failed.length) fail(failed.join('\narchlens: '));
}

/** Writes a final plan through the connector and reports it; the kept outputs are only touched when something changed. */
async function applyCommand(store: OpenedStore, plan: Plan, names: Names): Promise<void> {
  if (store.remote) fail(`E_STORE_UNSUPPORTED: ${store.describe()} é uma base gbrain no modo mcp; grave com "archlens apply ${names.base} ${names.plan}"`, 2); // the writes go by requests
  await loadBase(store);
  await assertWritable(store);
  if (isFinal(plan) && plan.ops?.length) outputsToKeep(store); // before anything is written
  let res: Awaited<ReturnType<typeof applyAndDocument>>;
  // the lines come out when a step finishes; the core's check against the base runs inside applyPlan, before the write
  const onStep = ({ step, state, detail }: ApplyStep) => {
    if (state !== 'done') return;
    if (step === 'write') {
      console.log('✓ Conferindo o plano com a base atual');
      console.log(`✓ Gravando a base${detail ? ` (${detail})` : ''}`);
    } else if (step === 'doc') console.log('✓ Gerando o ARCHITECTURE.md');
  };
  try { res = await applyAndDocument(store, plan, { onStep }); } catch (e) { if ((e as CodedError).code === 'E_STORE_DOC_FOREIGN') fail((e as Error).message); failApi(e, names); }
  if (!res.entry) { console.log('= nada mudou; a base não foi regravada'); return; }
  await afterApply(store, res);
}

/** Writes a request for the agent (to --out, or under .archlens/remote/) and says what to do with its response. */
function handOver(store: OpenedStore, request: RemoteRequest, args: Args, next: string): void {
  const out = typeof args.out === 'string' ? args.out : store.remote!.requestPath(request);
  atomicWrite(out, JSON.stringify(request, null, 2) + '\n');
  console.log(`✓ pedido "${request.step}" em ${relPath(out)}: ${request.calls.length} chamada(s) ao MCP do gbrain`);
  console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${request.id}", "results": [...] }; `
    + `depois rode "${next}"`);
}

type RemoteFlow = 'receipts' | 'resume' | 'undo';
/** apply --receipts | --resume | --undo on a gbrain MCP base: the receipts into the mirror, or the next request. */
async function remoteApply(store: OpenedStore, flow: RemoteFlow, args: Args, names: Names, { committed, convert }: { committed?: (res: ApplyProgress) => Promise<void>; convert?: boolean } = {}): Promise<void> {
  if (flow === 'resume' && !convert) outputsToKeep(store);
  const receiptsNext = `archlens apply ${names.base} --receipts <resposta.json>`;
  const id = typeof args[flow] === 'string' && flow !== 'receipts' ? args[flow] : undefined;
  let res: ApplyProgress; // of resume and undo, only the request
  try {
    if (flow === 'resume') res = store.remote!.resume(id) as ApplyProgress;
    else if (flow === 'undo') res = store.remote!.undo(id) as ApplyProgress;
    // --receipts without a value was refused by the caller
    else res = store.remote!.receipts([args.receipts as string, ...args._.slice(2)].map(readJson) as RemoteResponse[]);
  } catch (e) { fail((e as Error).message, 2); }
  if (flow !== 'receipts') {
    handOver(store, res.request!, args, receiptsNext);
    return;
  }
  const list = (slugs: string[]) => slugs.join(', ');
  if (res.state === 'committed') {
    if (committed) await committed(res); else await afterApply(store, { entry: res.entry!, preserved: [] });
    return;
  }
  if (res.state === 'undone') {
    if (convert) { // the base of a convert is still the local one, untouched
      console.log(`✓ conversão ${res.id} desfeita: ${res.committed.length} página(s) do gbrain de volta ao que eram; a pasta local continua como estava`);
      return;
    }
    const saved = await loadBase(store);
    console.log(`✓ apply ${res.id} desfeito: ${res.committed.length} página(s) do gbrain de volta ao que eram`);
    if (!saved.raw) return;
    const { fresh, failed } = await refreshKept(store, saved);
    printBehind(store, behindAfter(store, fresh));
    if (failed.length) fail(failed.join('\narchlens: '));
    return;
  }
  const undoing = res.state === 'undo-partial';
  console.log(`✗ ${undoing ? 'undo' : 'apply'} ${res.id} parcial: ${res.committed.length} página(s) gravada(s)`
    + `${res.conflicts.length ? `; ${convert ? 'já existiam no gbrain' : 'em conflito (mudaram no gbrain)'}: ${list(res.conflicts)}` : ''}${res.pending.length ? `; sem gravar ainda: ${list(res.pending)}` : ''}`);
  if (res.duplicates?.length) {
    console.log(`  o gbrain não gravou ${res.duplicates.map(d => `${d.slug} (cópia de ${d.of})`).join(', ')}: na mesma fonte, ele guarda uma página só por id e conteúdo; `
      + 'use uma fonte do gbrain por base (--source-id) ou remova a outra página');
  }
  if (res.request) {
    handOver(store, res.request, args, receiptsNext);
    return;
  }
  // A page gbrain filed as a duplicate would be filed so again: --resume cannot finish it.
  const dup = res.duplicates?.length > 0;
  if (convert) console.log(`  a pasta local continua como estava; ${res.conflicts.length ? 'a criação não sobrescreve páginas que já existem: use outro --prefix (desfaça este com --undo) ou ' : ''}${dup ? 'desfaça com --undo' : 'retome com --resume ou desfaça com --undo'}`);
  if (undoing) console.log(`  próximo: archlens apply ${names.base} --undo ${res.id} (pede o que falta desfazer)`);
  else {
    if (!dup && (!res.conflicts.length || res.conflicts.every(s => s.endsWith('/changelog')))) console.log(`  para completar: archlens apply ${names.base} --resume ${res.id}`);
    console.log(`  para desfazer o que foi gravado: archlens apply ${names.base} --undo ${res.id}`);
  }
}

/** After a convert changed the folder's connector: the result, with the document rewritten when the base keeps it (a vault's element order differs from model.json). */
async function afterConvert(loc: Locator, res: Converted): Promise<void> {
  const converted = openStore(resolveBase(loc.path));
  const back = await loadBase(converted);
  const doc = readOutputs(loc.path).includes('document') ? writeDoc(converted, back, loc.docPath) : null;
  console.log(`✓ ${relPath(loc.path)}/ agora usa o conector ${res.to} (era ${res.from}); a versão da base não mudou${doc ? `; ${relPath(doc)} regenerado` : ''}`);
  if (res.to === 'gbrain' && res.commit) console.log(`  ${res.pages} página(s) gravadas no commit ${res.commit.slice(0, 12)} (push feito); rode o sync do gbrain para indexá-las`);
  if (res.to === 'gbrain' && !res.commit) console.log(`  ${res.pages} página(s) criadas no gbrain pelo MCP; o espelho local está em ${relPath(join(loc.path, '.archlens', 'mirror'))}`);
  if (res.dropped.length) console.warn(`  aviso: --force descartou o texto das pessoas de ${res.dropped.length} página(s): ${res.dropped.join(', ')}`);
  if (res.leftover) console.warn(`  aviso: não consegui apagar ${relPath(res.leftover)}; remova-o à mão`);
  if (res.to === 'markdown') console.log(`  abra ${relPath(loc.path)}/ como vault no Obsidian; para o gbrain: gbrain schema use com ${relPath(join(loc.path, 'gbrain-pack.yaml'))}`);
  if (res.mirror) console.log('  a base veio do espelho local: se o gbrain mudou depois do último pull, essas mudanças não vieram (rode "archlens remote <base> pull" antes de converter)');
  printBehind(converted, outputStates(converted, back as Snapshot).filter(s => !s.current && !s.missing)); // converting may change nothing the files show
  console.log(`  commit sugerido: git add -A ${relPath(loc.path)} && git commit -m "chore(archlens): base no conector ${res.to}"`);
}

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
      try { config = gui.loadConfig({ file: str(args.config), base: str(file), port, host: str(args.host), llm, envFile: str(args['env-file']), plan: args.plan === true || args.plan === 'true' }); } catch (e) { fail((e as Error).message); }
      if (!config.bases.length) fail('uso: archlens serve <base> [--port N] [--host H] [--open] [--llm anthropic|openai [--model M] [--endpoint URL] [--env-file PATH] [--plan]]\n      archlens serve --config archlens-gui.json [--port N]');
      const registry = createBaseRegistry(config);
      let srv: GuiServer;
      try { srv = await gui.startServer({ config, staticDir: dist, registry }); } catch (e) { fail((e as Error).message); }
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
      } catch (e) { fail((e as Error).message); }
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
      } catch (e) { fail((e as Error).message, 1); }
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
      try { loc = resolveBase(file); } catch (e) { fail((e as Error).message); }
      if (loc.kind === 'folder' && !loc.exists) fail(`base não encontrada: ${file}`);
      let loaded: MaybeEmpty & Partial<JsonBase>, kind: string | null;
      try {
        // In place a json folder is converted below the contract (origins and layout travel to the copy); a vault is
        // read by its connector, only to say it needs no migration.
        kind = loc.kind === 'folder' ? storeKind(readJson(join(loc.path, MANIFEST)) as { store?: unknown }, join(loc.path, MANIFEST)) : null;
        loaded = kind === 'json' ? loadFolder(loc.path, { anyFormat: true }) : (await openStore(loc).read({ anyFormat: true }))!;
      } catch (e) { fail((e as Error).message); }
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
        try { dest = openStore({ ...loc, exists: true }); } catch (e) { fail((e as Error).message); }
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
          fail((e as Error).message);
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
        try { dest = openStore({ ...target, docPath }); } catch (e) { fail((e as Error).message); }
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
          fail((e as Error).message);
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
        if (val('base') || (e as CodedError).code === 'E_STORE_FORMAT') fail((e as Error).message);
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
      try { inv = val('from') ? readInventory(val('from')!) : scanSource(file!, { ref: val('ref'), helmRender: !!args['helm-render'] }); } catch (e) { fail((e as Error).message); }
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
      if (args.json || planned.blocked) break;
      const next = planned.state === 'final'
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
            try { done = await finishConvertToMcp(store!.locator); } catch (e) { fail((e as Error).message, 2); }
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
      } catch (e) { fail((e as Error).message, 2); }
      if (args.out && args.out !== true) { atomicWrite(args.out, text); console.log(`✓ ${args.out}`); } else process.stdout.write(text);
      break;
    }
    case 'merge': {
      const usage = 'uso: archlens merge <base> <delta.json> --plan <plano.json> [--answers <plano-anterior.json>]  |  archlens merge <base> --apply <plano.json>\n'
        + '  <base>: a pasta architecture/ ou o ARCHITECTURE.md (se não existir, a base é criada em architecture/)';
      if (args.plan && args.plan !== true) {
        if (!args._[2] || !await planCommand(store!, args._[2], args, args.plan)) fail(usage);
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
      try { path = initBase(dir, { name, store, warn: w => console.warn(`  aviso: ${w}`) }); } catch (e) { fail((e as Error).message); }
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
      } catch (e) { fail((e as Error).message); }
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
      try { loc = resolveBase(target); } catch (e) { fail((e as Error).message); }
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
      } catch (e) { fail((e as Error).message); }
      await afterConvert(loc, res);
      break;
    }
    default:
      fail(`comando desconhecido "${cmd}"\n\n${HELP}`);
  }
}

main().catch((e: Error) => fail(e.stack || e.message));
