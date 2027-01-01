// An answer that stays minutes without a word, through the proxies people put in front. Takes two minutes, all of it waiting.
// Needs Docker and ARCHLENS_IMAGE.
//   ARCHLENS_IMAGE=archlens:teste node --test deploy/tests/silencio.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { cpSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { docker, IMAGE, must, scene, until } from './docker.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SLOW = fileURLToPath(new URL('llm-lento.mjs', import.meta.url));
const opts = { skip: !IMAGE && 'sem ARCHLENS_IMAGE', timeout: 240_000 };
const LLM = { provider: 'openai', endpoint: 'http://llm:8000/v1', model: 'lento', apiKeyEnv: 'K', timeoutMs: 180_000 };
const config = { bases: [{ id: 'loja', path: '/base' }], auth: false, llm: LLM };

/** archlens and the slow model, in a network of their own. */
async function slow(t, seconds) {
  const s = scene(t), net = s.network();
  const inNet = alias => ['--network', net, '--network-alias', alias];
  s.container('llm', [...inNet('llm'), '-e', `DEMORA_S=${seconds}`, '-v', `${SLOW}:/llm-lento.mjs:ro`, '--entrypoint', 'node'], ['/llm-lento.mjs']);
  const base = s.folder({});
  cpSync(`${ROOT}examples/loja-online/architecture`, base, { recursive: true, filter: f => !f.endsWith('diagrams') });
  await s.server({ config, data: s.volume('data'), args: [...inNet('archlens'), '-e', 'K=x', '-v', `${base}:/base:ro`] });
  return { s, inNet, at: (id, port) => must('port', id, String(port)).split('\n')[0].split(':').pop() };
}
/** The status, the whole text and how long it took. */
const send = (fn, options, body) => new Promise((ok, no) => {
  const t0 = Date.now();
  const req = fn({ host: '127.0.0.1', method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, ...options }, res => {
    let text = '';
    res.setEncoding('utf8').on('data', d => { text += d; }).on('error', no).on('end', () => ok({ status: res.statusCode, text, seconds: (Date.now() - t0) / 1000 }));
  });
  req.on('error', no).end(body && JSON.stringify(body));
});
const ASK = { path: '/api/bases/loja/ask' }, QUESTION = { question: 'o que existe na aplicação?', history: [] };
function answered(r, seconds) {
  const events = r.text.split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.equal(r.status, 200, r.text);
  assert.ok(r.seconds >= seconds, `esperou só ${r.seconds} s`);
  assert.ok(events.some(e => e.type === 'result' && e.view?.html), r.text.slice(0, 600));
  assert.equal(events.at(-1).type, 'done');
}

describe('resposta que demora', { concurrency: 2 }, () => {
  test('dois minutos sem uma palavra, pelo Caddy do exemplo', opts, async t => {
    const { s, inNet, at } = await slow(t, 120);
    const conf = s.folder({});
    cpSync(`${ROOT}deploy/compose/exemplo/Caddyfile`, `${conf}/Caddyfile`);
    const image = /image: (caddy:\S+)/.exec(readFileSync(`${ROOT}deploy/compose/exemplo/compose.yaml`, 'utf8'))[1];
    const caddy = s.container('caddy', [...inNet('caddy'), '-e', 'ARCHLENS_HTTPS_PORT=443', '-v', `${conf}:/etc/caddy:ro`, '-p', '127.0.0.1::443'], [], image);
    const ca = await until(() => docker('exec', caddy, 'cat', '/data/caddy/pki/authorities/local/root.crt').out, 'a autoridade do Caddy');
    const site = { port: at(caddy, 443), servername: 'archlens.localhost', headers: { host: 'archlens.localhost', 'content-type': 'application/json' }, ca };
    await until(async () => (await send(https, { ...site, path: '/api/info' })).status === 200, 'o archlens pelo Caddy');
    answered(await send(https, { ...site, ...ASK }, QUESTION), 120);
  });

  test('50 s sem uma palavra, por um nginx que corta em 20 s', opts, async t => {
    const { s, inNet, at } = await slow(t, 50);
    const conf = s.folder({ 'default.conf': `server {
      listen 80;
      proxy_read_timeout 20s; proxy_buffering off; proxy_http_version 1.1; proxy_set_header Host $host;
      location / { proxy_pass http://archlens:5180; }
      location /mudo { proxy_pass http://llm:8000; }
    }` });
    const nginx = s.container('nginx', [...inNet('nginx'), '-v', `${conf}:/etc/nginx/conf.d:ro`, '-p', '127.0.0.1::80'], [], 'nginx:1.29-alpine');
    const site = { port: at(nginx, 80) };
    await until(async () => (await send(http, { ...site, path: '/api/info' })).status === 200, 'o archlens pelo nginx');
    const [ours, mute] = await Promise.all([send(http, { ...site, ...ASK }, QUESTION), send(http, { ...site, path: '/mudo' })]);
    assert.equal(mute.status, 504, 'sem sinal nenhum, o nginx corta');
    answered(ours, 50);
  });
});
