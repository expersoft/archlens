#!/usr/bin/env node
// The entry of the CLI, which is scripts/cli.ts: a Node that cannot run TypeScript must get the message, not a syntax
// error, and the compile cache must be on before the CLI is loaded. Hence the dynamic import.
import * as nodeModule from 'node:module';
import { supported, unsupportedMessage } from './node-version.mjs';

if (!supported(process.versions.node)) {
  console.error(unsupportedMessage(process.versions.node, process.execPath));
  process.exit(1);
}
nodeModule.enableCompileCache();
await import('./cli.ts');
