// The registry of the commands of the CLI: the help lists the same ones, and each says how main opens the base for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { cliCommands } from '../scripts/gen-cli-doc.mjs';
import { COMMANDS } from '../scripts/lib/cli/commands/index.ts';
import { HELP } from '../scripts/lib/cli/help.ts';

const names = filter => COMMANDS.filter(filter).map(c => c.name).sort();

test('os comandos registrados são os da ajuda, na mesma ordem e sem repetição', () => {
  assert.deepEqual(COMMANDS.map(c => c.name), cliCommands(HELP));
});

test('cada comando tem o seu arquivo em commands/', () => {
  const files = readdirSync(new URL('../scripts/lib/cli/commands', import.meta.url)).filter(f => f !== 'index.ts').map(f => f.replace(/\.ts$/, ''));
  assert.deepEqual(files.sort(), names(() => true));
});

test('como a base é aberta para cada um', () => {
  assert.deepEqual(names(c => c.base === 'none'), ['backup', 'db', 'init', 'login-check', 'migrate', 'remote', 'restore', 'scan', 'serve', 'store']);
  assert.deepEqual(names(c => c.base === 'create'), ['apply', 'merge', 'plan', 'show']);
  assert.deepEqual(names(c => c.base === 'existing' && c.preview), ['build', 'deliver', 'render', 'resolve', 'views']);
  assert.deepEqual(names(c => c.base === 'existing' && !c.preview), ['check', 'doc', 'extract', 'query', 'validate']);
});

test('scripts/cli.ts procura o comando no registro, sem um case para cada', () => {
  const text = readFileSync(new URL('../scripts/cli.ts', import.meta.url), 'utf8');
  assert.match(text, /COMMANDS\.find\(/);
  assert.doesNotMatch(text, /case '/);
});
