// What the server of the image test talks to, in a container of its own: a git server over https, with a certificate of an
// authority nobody knows, and a model that asks to read the repository and then answers. Node alone: node outside.mjs <folder>
import { createServer as https } from 'node:https';
import { createServer as http } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const read = f => readFileSync(join(dir, f));

// git's own CGI: a shallow clone needs a server that talks, not only files.
https({ key: read('git.key'), cert: read('git.crt') }, (req, res) => {
  const [path, query = ''] = req.url.split('?');
  const cgi = spawn('git', ['http-backend'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env,
    GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: path, QUERY_STRING: query, REQUEST_METHOD: req.method,
    CONTENT_TYPE: req.headers['content-type'] ?? '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '', GIT_PROTOCOL: req.headers['git-protocol'] ?? '',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' } });
  req.pipe(cgi.stdin);
  const out = [];
  cgi.stdout.on('data', d => out.push(d)).on('end', () => {
    const all = Buffer.concat(out), cut = all.indexOf('\r\n\r\n');
    const headers = Object.fromEntries(all.subarray(0, cut).toString().split('\r\n').map(l => l.split(/: (.*)/)));
    res.writeHead(Number.parseInt(headers.Status ?? '200', 10), headers).end(all.subarray(cut + 4));
  });
}).listen(443);

http((req, res) => {
  let body = '';
  req.on('data', d => { body += d; }).on('end', () => {
    const asked = JSON.parse(body).messages;
    const last = asked.at(-1);
    const call = (name, input) => ({ role: 'assistant', content: null, tool_calls: [{ id: `c${asked.length}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] });
    const message = last.role === 'tool' ? call('reply', { text: `li: ${last.content}`.slice(0, 1500) }) : call('scan_repo', { url: 'https://git.interno/loja.git' });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
}).listen(8000, () => console.log('pronto'));
