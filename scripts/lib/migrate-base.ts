// The in-place conversion of a json folder to the 2.0 format: the model comes converted (migrate.ts), here the folders change.
import { cpSync, existsSync, renameSync, rmSync } from 'node:fs';
import { canonicalJson, relationshipIds } from './merge.ts';
import { loadFolder, saveFolder } from './store/folder.ts';
import type { RawModel } from './formats.ts';
import type { JsonBase } from './store/folder.ts';
import type { MaybeEmpty } from './store/ops.ts';

/**
 * Turns the folder `path`, read as `from`, into the 2.0 model `to`. On any error the folder stays as it was and the error is
 * thrown. `leftover`: the old folder, when it could not be removed. `rename` is there for the tests of the swap.
 */
export function migrateInPlace(path: string, from: MaybeEmpty & Partial<JsonBase>, to: RawModel, { rename = renameSync }: { rename?: typeof renameSync } = {}): { leftover: string | null } {
  // Copy the folder, save the 2.0 base over the copy (files of the user and split files that end up
  // empty stay), read it back, then swap; the old folder is removed only after the swap.
  const tmp = `${path}.migrate-${process.pid}`;
  const old = `${path}.old-${process.pid}`;
  // Relationship ids change (uses → serving); toCanonical keeps order and count, so origins follow the index.
  const oldIds = relationshipIds(from.raw), newIds = relationshipIds(to);
  const relOrigins = new Map<string, string>();
  (from.raw!.model?.relationships ?? []).forEach((r, i) => {
    const file = from.origins?.relationships.get(oldIds.get(r)!);
    if (file) relOrigins.set(newIds.get(to.model.relationships![i])!, file);
  });
  const origins = { elements: from.origins?.elements ?? new Map<string, string>(), relationships: relOrigins };
  try {
    cpSync(path, tmp, { recursive: true });
    saveFolder(tmp, to, { notes: from.notes, origins, layout: from.layout });
    const back = loadFolder(tmp);
    if (canonicalJson(back.raw) !== canonicalJson(to)) throw new Error('E_STORE_MIGRATE: a pasta gravada não reproduz o modelo convertido; nada foi trocado');
    rename(path, old);
    rename(tmp, path);
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    if (existsSync(old) && !existsSync(path)) rename(old, path);
    throw e;
  }
  // Past the swap the base is migrated: a leftover old folder (EBUSY/EPERM on Windows) is only a warning.
  try { rmSync(old, { recursive: true, force: true }); } catch { return { leftover: old }; }
  return { leftover: null };
}
