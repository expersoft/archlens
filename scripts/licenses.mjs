#!/usr/bin/env node
// The licenses of what the image of the server brings besides Node and Debian: node scripts/licenses.mjs <file>.
// Runs in the build of the image, when apps/gui/node_modules has only what production uses.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;

/** Every package under a node_modules folder, the nested ones too. */
function* packages(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const at = join(dir, name);
    if (name.startsWith('@')) { for (const sub of readdirSync(at)) yield* one(join(at, sub)); } else yield* one(at);
  }
}
function* one(at) {
  if (!existsSync(join(at, 'package.json'))) return;
  const { name, version, license } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'));
  const texts = readdirSync(at).filter(f => LICENSE_FILE.test(f)).map(f => readFileSync(join(at, f), 'utf8').trim());
  if (!license && !texts.length) throw new Error(`${name}@${version} não diz a licença`);
  yield { title: `${name} ${version} (${typeof license === 'string' ? license : 'ver texto'})`, text: texts.join('\n\n') };
  yield* packages(join(at, 'node_modules'));
}

const vendor = join(ROOT, 'scripts/vendor');
const parts = [
  { title: 'archlens (MIT)', text: readFileSync(join(ROOT, 'LICENSE'), 'utf8').trim() },
  ...readdirSync(vendor).filter(f => /LICENSE/.test(f)).map(f => ({ title: `scripts/vendor/${f}`, text: readFileSync(join(vendor, f), 'utf8').trim() })),
  ...[...packages(join(ROOT, 'apps/gui/node_modules'))].sort((a, b) => (a.title < b.title ? -1 : 1)),
];
const out = process.argv[2];
if (!out) { console.error('uso: node scripts/licenses.mjs <arquivo>'); process.exit(1); }
writeFileSync(out, `${parts.map(p => `${'='.repeat(80)}\n${p.title}\n${'='.repeat(80)}\n${p.text}`).join('\n\n')}\n`);
console.log(`✓ ${out}: ${parts.length} licenças`);
