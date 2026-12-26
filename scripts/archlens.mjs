#!/usr/bin/env node
// The entry of the CLI, which is scripts/cli.ts: a Node that cannot run TypeScript must get the message, not a syntax
// error, and the caches must be on before the CLI is loaded. Hence the dynamic imports.
import { supported, unsupportedMessage } from './node-version.mjs';

if (!supported(process.versions.node)) {
  console.error(unsupportedMessage(process.versions.node, process.execPath));
  process.exit(1);
}
await import('./ts-cache.mjs');
await import('./cli.ts');
