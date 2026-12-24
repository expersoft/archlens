// Limite rígido do benchmark (P05): cada medição roda num processo filho, morto com a árvore toda ao passar do limite
// da rodada. O servidor medido é de mentira (uma `raiz` falsa com a CLI e o store reais), para o teste ser rápido.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarBase } from '../bench/base.mjs';
import { gerarModelo } from '../bench/gerar.mjs';
import { medirIsolado } from '../bench/isolado.mjs';
import { executar } from '../bench/run.mjs';
import { GESTOS } from '../bench/servidor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { alvos, ...modelo } = gerarModelo('pequena');
// o grupo de processos e a sessão são do POSIX; no Windows a árvore é morta pelo taskkill
const opcoesTeste = { skip: process.platform === 'win32' && 'só POSIX', timeout: 60000 };
let tmp;
let caminhoBase;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-isolado-'));
  caminhoBase = await gravarBase(join(tmp, 'projeto'), modelo, { conector: 'json', nome: 'pequena' });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

// O servidor de mentira: `comportamento` diz o que cada pedido faz. `bloqueia` ocupa o processo num laço síncrono, como
// um render; antes, anota o próprio pid e o de um neto em grupo de processos próprio (como o Chromium do playwright).
const SERVIDOR = `
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
const raiz = join(import.meta.dirname, '../../..');
const comportamento = JSON.parse(readFileSync(join(raiz, 'comportamento.json'), 'utf8'));
const dorme = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function agir(quem) {
  const c = comportamento[quem] ?? {};
  if (c.copia && existsSync(c.copia)) copyFileSync(c.copia, join(raiz, 'copia.json'));
  if (c.demora) dorme(c.demora);
  if (c.bloqueia || c.cai) {
    const neto = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    writeFileSync(join(raiz, 'pids-' + quem + '.json'), JSON.stringify([process.pid, neto.pid]));
  }
  if (c.cai) { console.error('quebrou de propósito'); process.exit(7); }
  while (c.bloqueia);
}
const vistos = new Set();
export async function startServer() {
  const http = createServer(async (req, res) => {
    let corpo = '';
    for await (const p of req) corpo += p;
    let r;
    if (req.url.endsWith('/catalog')) { agir('catalogo'); r = { elements: [] }; }
    else if (req.url.includes('/find')) { agir('buscar'); r = [1, 2]; }
    else {
      const { spec } = JSON.parse(corpo);
      agir(spec.level === 'context' ? (spec.scope.startsWith('sis-') ? 'comum' : 'central') : spec.groups ? 'recorte' : 'ampla');
      r = { cached: vistos.has(spec.title), nodes: ['n'] };
      vistos.add(spec.title);
    }
    res.end(JSON.stringify(r));
  });
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  const fechar = () => new Promise((ok) => { http.close(ok); http.closeAllConnections(); });
  return { url: 'http://127.0.0.1:' + http.address().port, close: () => (comportamento.fechar?.trava ? new Promise(() => {}) : fechar()) };
}
`;

function raizFalsa(comportamento) {
  const raiz = mkdtempSync(join(tmp, 'raiz-'));
  mkdirSync(join(raiz, 'apps/gui/server/ask'), { recursive: true });
  for (const nome of ['scripts', 'references', 'schemas', 'package.json', 'node_modules']) {
    if (existsSync(join(ROOT, nome))) symlinkSync(join(ROOT, nome), join(raiz, nome));
  }
  writeFileSync(join(raiz, 'apps/gui/server/index.mjs'), SERVIDOR);
  writeFileSync(join(raiz, 'apps/gui/server/ask/scripted.mjs'), 'export const scripted = () => null;\n');
  writeFileSync(join(raiz, 'comportamento.json'), JSON.stringify(comportamento));
  return raiz;
}

const pids = (raiz, quem) => JSON.parse(readFileSync(join(raiz, `pids-${quem}.json`), 'utf8'));
function vivo(pid) {
  const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  const estado = r.stdout.trim();
  return estado !== '' && !estado.startsWith('Z');
}
const semVivos = (lista, quem) => assert.deepEqual(lista.filter(vivo), [], `${quem}: sobrou processo`);
const menos = (...ficam) => [...GESTOS.filter((g) => !ficam.includes(g)), 'concorrencia', 'cli-validate', 'cli-resolve', 'cli-render', 'cli-build', 'cli-plan', 'cli-apply'];
const servidor = (raiz, gesto, extra = {}) => ({ caminhoBase, raiz, faixa: 'pequena', alvos, repeticoes: 1, aquecimento: 0, gestos: [gesto], ...extra });

test('rodada presa em trabalho síncrono é morta no limite, queda vira erro e a medição segue; o parcial é gravado a cada gesto', opcoesTeste, async () => {
  const out = join(tmp, 'resultado.json');
  const arqParcial = join(tmp, 'resultado.parcial.json');
  // o parcial de uma medição anterior interrompida é guardado com outro nome
  writeFileSync(arqParcial, 'parcial anterior');
  const raiz = raizFalsa({ comum: { bloqueia: true }, central: { cai: true }, recorte: { copia: arqParcial } });
  const t0 = performance.now();
  const r = await executar({
    faixas: ['pequena'], conectores: ['json'], niveis: [1], repeticoes: 1, aquecimento: 0, limiteMs: 700, silencioso: true,
    raiz, out, excluir: menos('buscar', 'visao-comum', 'visao-central', 'unidade'),
  });
  assert.ok(performance.now() - t0 < 30000);
  const [buscar, comum, central, unidade] = r.execucoes[0].gestos;
  assert.ok(!buscar.frio.erro, buscar.frio.erro);
  assert.deepEqual(comum, { gesto: 'visao-comum', frio: { erro: 'passou de 700 ms' }, orcamento: 2000, passou: null });
  assert.match(central.frio.erro, /processo da medição.*saída 7.*quebrou de propósito/);
  assert.ok(!unidade.frio.erro, unidade.frio.erro);
  semVivos(pids(raiz, 'comum'), 'limite');
  semVivos(pids(raiz, 'central'), 'queda');

  // a cópia foi tirada enquanto a unidade era medida: os três gestos anteriores já estavam no disco
  const parcial = JSON.parse(readFileSync(join(raiz, 'copia.json'), 'utf8'));
  assert.equal(parcial.parcial, true);
  assert.equal(parcial.versao, 1);
  assert.deepEqual(parcial.execucoes[0].gestos.map((g) => g.gesto), ['buscar', 'visao-comum', 'visao-central']);
  const final = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(!('parcial' in final));
  assert.deepEqual(final, r);
  // no fim só ficam o resultado e o parcial anterior, intacto
  const [anterior, ...resto] = readdirSync(tmp).filter((n) => n.startsWith('resultado')).sort((a, b) => b.length - a.length);
  assert.deepEqual(resto, ['resultado.json']);
  assert.match(anterior, /^resultado\.parcial-.+\.json$/);
  assert.equal(readFileSync(join(tmp, anterior), 'utf8'), 'parcial anterior');
});

test('o limite é por rodada: a soma das rodadas pode passar dele', opcoesTeste, async () => {
  const raiz = raizFalsa({ buscar: { demora: 250 } });
  const [g] = await medirIsolado('servidor', servidor(raiz, 'buscar', { repeticoes: 5, aquecimento: 1, limiteMs: 1000 }));
  assert.equal(g.frio.n, 5, g.frio.erro);
  assert.ok(g.frio.amostras.reduce((a, b) => a + b, 0) > 1000);
});

test('encerramento preso fora das rodadas também tem limite', opcoesTeste, async () => {
  const raiz = raizFalsa({ fechar: { trava: true } });
  await assert.rejects(medirIsolado('servidor', servidor(raiz, 'buscar', { limiteMs: 5000 }), { foraMs: 3000 }), /passou de 3000 ms fora das rodadas/);
});

test('o stderr do filho sai no do executor, menos com silencioso', opcoesTeste, async (t) => {
  const saida = [];
  t.mock.method(process.stderr, 'write', (d) => saida.push(String(d)));
  const raiz = raizFalsa({ buscar: { cai: true } });
  await assert.rejects(medirIsolado('servidor', servidor(raiz, 'buscar'), { silencioso: true }), /quebrou de propósito/);
  assert.equal(saida.join(''), '');
  await assert.rejects(medirIsolado('servidor', servidor(raiz, 'buscar')), /quebrou de propósito/);
  assert.match(saida.join(''), /quebrou de propósito/);
});

test('exceção da medição chega a quem chamou com a mesma mensagem', opcoesTeste, async () => {
  await assert.rejects(medirIsolado('servidor', servidor(raizFalsa({}), 'voar')), /^Error: gesto desconhecido: voar$/);
});

test('concorrência: mede no filho e, presa, é morta em duas vezes o limite', opcoesTeste, async () => {
  const pedido = (raiz, limiteMs) => ({ caminhoBase, raiz, alvos, limiteMs });
  const r = await medirIsolado('concorrencia', pedido(raizFalsa({}), 5000));
  assert.ok(r.ampla.ms > 0 && r.pedidos.length >= 3);
  const raiz = raizFalsa({ ampla: { bloqueia: true } });
  await assert.rejects(medirIsolado('concorrencia', pedido(raiz, 400)), /^Error: passou de 800 ms/);
  semVivos(pids(raiz, 'ampla'), 'concorrência');
});

test('SIGTERM no executor mata a medição em curso; o resultado anterior fica intacto, ao lado do parcial, que o comparar recusa', opcoesTeste, async () => {
  const raiz = raizFalsa({ comum: { bloqueia: true } });
  const out = join(raiz, 'saida/r.json');
  const arqParcial = join(raiz, 'saida/r.parcial.json');
  const completo = '{ "versao": 1,   "execucoes": [] }';
  mkdirSync(dirname(out));
  writeFileSync(out, completo);
  writeFileSync(arqParcial, 'parcial anterior');
  const excluir = menos('buscar', 'visao-comum').flatMap((g) => ['--excluir', g]);
  const p = spawn(process.execPath, [join(ROOT, 'bench/run.mjs'), '--faixa', 'pequena', '--conector', 'json', '--nivel', '1', '--repeticoes', '1',
    '--raiz', raiz, '--out', out, ...excluir], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TMPDIR: raiz } });
  let log = '';
  p.stderr.on('data', (d) => { log += d; });
  const fim = new Promise((ok) => p.once('exit', (codigo, sinal) => ok({ codigo, sinal })));
  while (!existsSync(join(raiz, 'pids-comum.json')) && p.exitCode === null) await new Promise((ok) => setTimeout(ok, 50));
  await new Promise((ok) => setTimeout(ok, 100)); // o arquivo dos pids termina de ser escrito
  p.kill('SIGTERM');
  assert.equal((await fim).sinal, 'SIGTERM');
  semVivos(pids(raiz, 'comum'), 'SIGTERM');
  assert.equal(readFileSync(out, 'utf8'), completo);
  assert.equal(readdirSync(dirname(out)).length, 3, 'o resultado, o parcial e o parcial anterior');
  assert.match(log, /parcial de uma medição anterior.*guardado em .*r\.parcial-/);
  const parcial = JSON.parse(readFileSync(arqParcial, 'utf8'));
  assert.equal(parcial.parcial, true);
  assert.deepEqual(parcial.execucoes[0].gestos.map((g) => g.gesto), ['buscar']);
  const c = spawnSync(process.execPath, [join(ROOT, 'bench/comparar.mjs'), arqParcial, arqParcial], { encoding: 'utf8' });
  assert.equal(c.status, 2);
  assert.match(c.stderr, /parcial/);
});
