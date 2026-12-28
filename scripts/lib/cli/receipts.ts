// A gbrain base in MCP mode: the requests the agent runs, and their receipts.
import { behindAfter, outputStates, readOutputs } from '../outputs.ts';
import { openStore, resolveBase } from '../store/index.ts';
import { atomicWrite, readJson, relPath } from './files.ts';
import { loadBase, outputsToKeep, writeDoc } from './base.ts';
import { afterApply, refreshKept } from './apply-flow.ts';
import { printBehind } from './report.ts';
import { fail, failFrom } from './errors.ts';
import { join } from 'node:path';
import type { OpenedStore } from '../store/index.ts';
import type { ApplyProgress, RemoteRequest, RemoteResponse } from '../store/gbrain-mcp.ts';
import type { Locator } from '../store/contract.ts';
import type { Converted } from '../store/convert.ts';
import type { Snapshot } from '../store/ops.ts';
import type { Args } from './args.ts';
import type { Names } from './plan-flow.ts';

/** Writes a request for the agent (to --out, or under .archlens/remote/) and says what to do with its response. */
export function handOver(store: OpenedStore, request: RemoteRequest, args: Args, next: string): void {
  const out = typeof args.out === 'string' ? args.out : store.remote!.requestPath(request);
  atomicWrite(out, JSON.stringify(request, null, 2) + '\n');
  console.log(`✓ pedido "${request.step}" em ${relPath(out)}: ${request.calls.length} chamada(s) ao MCP do gbrain`);
  console.log(`  próximo: faça as chamadas na ordem e grave o resultado bruto de cada uma em { "archlens-remote": "1.0", "request": "${request.id}", "results": [...] }; `
    + `depois rode "${next}"`);
}

type RemoteFlow = 'receipts' | 'resume' | 'undo';
/** apply --receipts | --resume | --undo on a gbrain MCP base: the receipts into the mirror, or the next request. */
export async function remoteApply(store: OpenedStore, flow: RemoteFlow, args: Args, names: Names, { committed, convert }: { committed?: (res: ApplyProgress) => Promise<void>; convert?: boolean } = {}): Promise<void> {
  if (flow === 'resume' && !convert) outputsToKeep(store);
  const receiptsNext = `archlens apply ${names.base} --receipts <resposta.json>`;
  const id = typeof args[flow] === 'string' && flow !== 'receipts' ? args[flow] : undefined;
  let res: ApplyProgress; // of resume and undo, only the request
  try {
    if (flow === 'resume') res = store.remote!.resume(id) as ApplyProgress;
    else if (flow === 'undo') res = store.remote!.undo(id) as ApplyProgress;
    // --receipts without a value was refused by the caller
    else res = store.remote!.receipts([args.receipts as string, ...args._.slice(2)].map(readJson) as RemoteResponse[]);
  } catch (e) { failFrom(e, 2); }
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
export async function afterConvert(loc: Locator, res: Converted): Promise<void> {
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
