// scripts/compose-bundle.mjs: what an administrator downloads has all it needs, with the image of its version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readYaml } from '../scripts/lib/scan/yaml.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
function bundle(...args) {
  const dir = join(mkdtempSync(join(tmpdir(), 'archlens-compose-')), 'archlens-compose');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/compose-bundle.mjs'), dir, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { dir, files: readdirSync(dir, { recursive: true }).map(String).filter(f => statSync(join(dir, f)).isFile()), read: f => readFileSync(join(dir, f), 'utf8') };
}
/** What Keycloak fills when it imports the realm. */
const SITE = '$'.concat('{ARCHLENS_URL}');
const composes = b => b.files.filter(f => f.endsWith('compose.yaml'));

test('a imagem é a da versão do package.json, ou a pedida, e dá para trocar por variável', () => {
  for (const [args, image] of [[[], `ghcr.io/expersoft/archlens:${version}`], [['--image', 'archlens:x'], 'archlens:x']]) {
    const b = bundle(...args);
    assert.ok(composes(b).length);
    for (const f of composes(b)) {
      const images = [...b.read(f).matchAll(/image: (.*archlens.*)/gi)].map(m => m[1]);
      assert.ok(images.length);
      for (const i of images) assert.equal(i, `\${ARCHLENS_IMAGE:-${image}}`);
    }
    assert.doesNotMatch(b.files.map(b.read).join('\n'), /archlens:dev|__VERSAO__/);
  }
});

test('o pacote não cita nada fora dele', () => {
  const b = bundle();
  for (const f of composes(b)) {
    const { services } = readYaml(b.read(f))[0].data;
    for (const [name, s] of Object.entries(services)) {
      for (const v of (s.volumes ?? []).filter(v => /^\.{1,2}\//.test(v))) {
        const at = resolve(b.dir, dirname(f), v.split(':')[0]);
        assert.ok(at.startsWith(b.dir) && existsSync(at), `${f}: ${name}: ${v}`);
      }
    }
  }
  assert.ok(b.files.includes('LEIA-ME.md'));
  assert.ok(b.files.includes('base/model.json'));
  assert.ok(!b.files.some(f => f.startsWith('base/diagrams')), 'os diagramas salvos ficam de fora');
});

test('o que quem mantém deixou na pasta (.env, certificados) fica de fora', t => {
  const here = join(ROOT, 'deploy/compose/producao');
  const secret = ['.env', '.env.migrar', 'ca.crt'].map(f => join(here, f)).filter(f => !existsSync(f));
  t.after(() => { for (const f of secret) rmSync(f); });
  for (const f of secret) writeFileSync(f, 'segredo');
  assert.deepEqual(bundle().files.filter(f => f.startsWith('producao')).sort(), ['.env.exemplo', '.env.migrar.exemplo', 'Caddyfile', 'archlens-gui.json', 'compose.yaml'].map(f => join('producao', f)));
});

test('o realm é o de docs/login/keycloak, salvo os endereços de retorno', () => {
  const ours = JSON.parse(bundle().read('exemplo/realm.json'));
  const theirs = JSON.parse(readFileSync(join(ROOT, 'docs/login/keycloak/realm.json'), 'utf8'));
  const [client] = ours.clients;
  assert.deepEqual(client.redirectUris, ['https://archlens.localhost/auth/callback', `${SITE}/auth/callback`]);
  assert.equal(client.attributes['post.logout.redirect.uris'], `https://archlens.localhost/##${SITE}/`);
  client.redirectUris = theirs.clients[0].redirectUris;
  client.attributes['post.logout.redirect.uris'] = theirs.clients[0].attributes['post.logout.redirect.uris'];
  assert.deepEqual(ours, theirs);
});
