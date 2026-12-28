// migrate: a 1.x base (folder, .md or .json) in the 2.0 format.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { FORMAT, isCanonicalFormat } from '../../canonical.ts';
import { migrateInPlace } from '../../migrate-base.ts';
import { migrateRaw, reportLines } from '../../migrate.ts';
import { loadFolder, storeKind } from '../../store/folder.ts';
import { MANIFEST, openStore, resolveBase } from '../../store/index.ts';
import { contentVersion, diffRaw } from '../../store/ops.ts';
import { validateModel } from '../../validate.ts';
import { assertDocOwned, loadBase, writeDoc } from '../base.ts';
import { fail, failFrom } from '../errors.ts';
import { readJson, relPath } from '../files.ts';
import { printIssues } from '../report.ts';
import type { CodedError } from '../../coded-error.ts';
import type { JsonBase } from '../../store/folder.ts';
import type { OpenedStore } from '../../store/index.ts';
import type { MaybeEmpty } from '../../store/ops.ts';
import type { Command } from '../command.ts';

export const command: Command = {
  name: 'migrate', base: 'none',
  async run({ args, file }) {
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
      let leftover: string | null;
      try { ({ leftover } = migrateInPlace(loc.path, loaded, res.raw!)); } catch (e) { failFrom(e); }
      if (leftover) console.warn(`  aviso: não consegui apagar ${relPath(leftover)}; remova-o à mão`);
    } else {
      const to = resolve(args.to && args.to !== true ? args.to : join(dirname(loc.path), 'architecture'));
      let target: ReturnType<typeof resolveBase>;
      try { target = resolveBase(to, { create: true }); } catch (e) {
        const hint = (e as CodedError).code === 'E_STORE_NOT_BASE' && !(args.to && args.to !== true) ? '; use --to <pasta> para escolher outro destino' : '';
        failFrom(hint ? new Error(`${(e as Error).message}${hint}`) : e);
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
    return 0;
  },
};
