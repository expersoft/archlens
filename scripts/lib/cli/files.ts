// The files the command line names: what the commands read and write besides the base.
import { dirname, relative, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fail } from './errors.ts';
import { spawn } from 'node:child_process';
import type { Inventory } from '../scan/index.ts';
import type { SpecInput } from '../view-ir.ts';

export const relPath = (p: string) => relative(process.cwd(), p) || '.';

/** The JSON of a file, as someone wrote it. The casts give the shape it should have: the api checks plans, deltas and receipts, and readInventory the inventory. */
export function readJson(path: string): unknown {
  if (!existsSync(path)) fail(`arquivo não encontrado: ${path}`);
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { fail(`${path}: JSON inválido: ${(e as Error).message}`); }
}

/** The inventory of an earlier "scan --out" (scan --from): the top is checked, not each fact. */
export function readInventory(path: string): Inventory {
  const isObj = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const listOf = (v: unknown) => Array.isArray(v) && v.every(isObj);
  const inv = readJson(path) as Inventory | null;
  if (inv?.['archlens-inventory'] !== '1.0' || !isObj(inv.repo) || !isObj(inv.files) || !listOf(inv.facts) || !listOf(inv.skipped)) {
    throw new Error(`E_SCAN_INVENTORY: ${path} não é um inventário do archlens (gere com "archlens scan <pasta> --out ${path}")`);
  }
  return inv;
}

export function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function loadSpecs(arg: string | true | undefined): SpecInput[] {
  if (!arg || arg === true) return [];
  const text = existsSync(arg) ? readFileSync(arg, 'utf8') : arg;
  let v: SpecInput | SpecInput[]; // resolveView checks what it uses
  try { v = JSON.parse(text); } catch (e) { fail(`--spec inválido: ${(e as Error).message}`); }
  return Array.isArray(v) ? v : [v];
}

export function openFile(path: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : (existsSync('/proc/sys/fs/binfmt_misc/WSLInterop') ? 'wslview' : 'xdg-open');
  const a = process.platform === 'win32' ? ['/c', 'start', '', path] : [path];
  try { spawn(cmd, a, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* ignore */ }
}
