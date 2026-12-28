// What a command of the CLI is. A new one is a file in commands/, registered in commands/index.ts, with its line in help.ts.
import type { RawModel } from '../formats.ts';
import type { OpenedStore } from '../store/index.ts';
import type { Snapshot } from '../store/ops.ts';
import type { Args } from './args.ts';
import type { BuildPreview } from './preview.ts';

interface Common { args: Args; file: string | undefined }

/** `base`: how main opens the base before `run`, which gives back the exit code; an error is thrown (errors.ts). */
export type Command =
  /** The command opens what it needs. */
  | { name: string; base: 'none'; run(ctx: Common): Promise<number> }
  /** The base may not exist yet: it is not read here. */
  | { name: string; base: 'create'; run(ctx: Common & { store: OpenedStore }): Promise<number> }
  | { name: string; base: 'existing'; preview: false; run(ctx: Common & { store: OpenedStore; base: Snapshot }): Promise<number> }
  /** With --delta or --plan, `base` is null and `raw` is the model of the preview. */
  | { name: string; base: 'existing'; preview: true; run(ctx: Common & { store: OpenedStore; base: Snapshot | null; preview: BuildPreview | null; raw: RawModel }): Promise<number> };
