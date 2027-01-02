#!/usr/bin/env node
// Puts together what goes in archlens-compose.tar.gz: node scripts/compose-bundle.mjs <folder> [--image <image>]
// The example, the base for production, a base to try, and the version of the image written in them.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const at = args.indexOf('--image');
const [, image = `ghcr.io/expersoft/archlens:${version}`] = at < 0 ? [] : args.splice(at, 2);
const [out] = args;
if (!out || args.length > 1) { console.error('uso: node scripts/compose-bundle.mjs <pasta> [--image <imagem>]'); process.exit(1); }
if (existsSync(out) && readdirSync(out).length) { console.error(`${out} já tem conteúdo`); process.exit(1); }

mkdirSync(out, { recursive: true });
// What git ignores, or a trial left behind, may be a secret: only the files known by name go.
const PACKED = new Set(['LEIA-ME.md', 'compose.yaml', 'Caddyfile', 'archlens-gui.json', 'semente.sh', 'banco.sql', '.env.exemplo', '.env.migrar.exemplo']);
cpSync(join(ROOT, 'deploy/compose'), out, { recursive: true, filter: f => PACKED.has(basename(f)) || ['compose', 'exemplo', 'producao'].includes(basename(f)) });
cpSync(join(ROOT, 'examples/loja-online/architecture'), join(out, 'base'), { recursive: true, filter: f => basename(f) !== 'diagrams' });
for (const f of readdirSync(out, { recursive: true }).map(String).filter(f => /(compose\.yaml|LEIA-ME\.md)$/.test(f))) {
  const text = readFileSync(join(out, f), 'utf8');
  writeFileSync(join(out, f), text.replaceAll('ghcr.io/expersoft/archlens:dev', image).replaceAll('__VERSAO__', version));
}
// Keycloak fills ${…} from its environment when it imports the file. Both addresses: the browser leaves out the port 443.
// biome-ignore lint/suspicious/noTemplateCurlyInString: it is Keycloak that fills it
const sites = ['https://archlens.localhost', '${ARCHLENS_URL}'];
const realm = JSON.parse(readFileSync(join(ROOT, 'docs/login/keycloak/realm.json'), 'utf8'));
const [client] = realm.clients;
client.redirectUris = sites.map(s => `${s}/auth/callback`);
client.attributes['post.logout.redirect.uris'] = sites.map(s => `${s}/`).join('##');
writeFileSync(join(out, 'exemplo/realm.json'), `${JSON.stringify(realm, null, 2)}\n`);
console.log(`✓ ${out}: ${image}`);
