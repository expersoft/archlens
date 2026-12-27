// Gestos do benchmark (P05, nível 2) no Chromium real, contra a GUI construída. Base leve (só as visões salvas leves)
// e uma repetição: o teste confere que os gestos rodam, não mede de verdade. Sem Chromium ou sem build, é pulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VISAO_ABERTURA, gerarModelo } from '../../../bench/gerar.mjs';
import { gravarBase } from '../../../bench/base.mjs';
import { medirIsolado } from '../../../bench/isolado.mjs';
import { GESTOS_NAVEGADOR, gestosNavegador } from '../../../bench/navegador.mjs';
import { executar } from '../../../bench/run.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { alvos, ...modelo } = gerarModelo('pequena');
let tmp, caminhoBase;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-navegador-'));
  // a paisagem inteira leva ~1 min a frio na faixa pequena: a base do teste só tem as visões leves, e a `abertura`
  // (que nenhum gesto mede) vem primeiro para ser a inicial da GUI
  const leves = new Set(['abertura', 'contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao']);
  caminhoBase = await gravarBase(join(tmp, 'leve'), { ...modelo, visoes: [VISAO_ABERTURA, ...modelo.visoes.filter((v) => leves.has(v.key))] }, { conector: 'json', nome: 'pequena' });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test('gestos ponta a ponta: página inicial, panorama, visões leves e árvore rodam no Chromium sem erro', async (t) => {
  const gestos = ['abrir', 'panorama', 'panorama-completo', 'visao-comum', 'unidade', 'interseccao', 'arvore-abrir', 'arvore-filtrar'];
  const r = await gestosNavegador({ caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, gestos });
  if (r.pulado) return t.skip(r.pulado);
  assert.deepEqual(r.map((g) => g.gesto), gestos);
  for (const g of r) {
    assert.ok(!g.frio?.erro && !g.naoMedido, `${g.gesto}: ${g.frio?.erro ?? g.naoMedido}`);
    assert.equal(g.frio.n, 1);
    assert.ok(g.frio.mediana > 0, g.gesto);
  }
  assert.deepEqual(r.map((g) => g.orcamento), [1000, 2000, 10000, 2000, 2000, 2000, null, null]);
  assert.deepEqual(r.slice(0, 3).map((g) => g.apareceu), [['inicio'], ['diagrama'], ['diagrama']]);
  console.log(r.map((g) => `${g.gesto} ${g.frio.mediana} ms`).join('; '));
});

// Uma raiz anterior à página inicial: abre direto numa lista, sem árvore. O servidor anota se a base tem a paisagem.
const SERVIDOR_ANTIGO = `
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { openStore, resolveBase } from '../../../scripts/lib/store/index.ts';
export async function startServer({ config }) {
  const { views } = (await openStore(resolveBase(config.bases[0].path)).read()).raw;
  appendFileSync(join(import.meta.dirname, 'bases.txt'), views.some((v) => v.key === 'paisagem') ? 'completa\\n' : 'leve\\n');
  const http = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<button aria-label="Explorador">E</button><ul class="system-list"><li>Sistema</li></ul>');
  });
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  return { url: 'http://127.0.0.1:' + http.address().port, close: () => new Promise((ok) => { http.close(ok); http.closeAllConnections(); }) };
}
`;

test('raiz sem página inicial: abrir vai até a primeira coisa útil; panorama e árvore não são medidos', async (t) => {
  const raiz = raizFalsa('raiz-antiga', SERVIDOR_ANTIGO);
  const gestos = ['abrir', 'panorama', 'panorama-completo', 'arvore-abrir', 'arvore-filtrar'];
  const r = await gestosNavegador({ caminhoBase, raiz, faixa: 'grande', alvos, repeticoes: 1, gestos });
  if (r.pulado) return t.skip(r.pulado);
  const [abrir, ...outros] = r;
  assert.ok(abrir.frio.mediana > 0, abrir.frio.erro);
  assert.deepEqual(abrir.apareceu, ['lista']);
  assert.deepEqual(outros.map((g) => [g.gesto, g.frio]), gestos.slice(1).map((g) => [g, undefined]));
  for (const g of outros.slice(0, 2)) assert.match(g.naoMedido, /página inicial/);
  for (const g of outros.slice(2)) assert.match(g.naoMedido, /árvore/);
});

test('gesto desconhecido é recusado', async () => {
  await assert.rejects(gestosNavegador({ caminhoBase, raiz: ROOT, alvos, repeticoes: 1, gestos: ['buscar'] }), /gesto desconhecido/);
  // a paisagem é a visão inicial de abrir: não há gesto dela à parte (clicá-la depois cairia no cache do servidor)
  await assert.rejects(gestosNavegador({ caminhoBase, raiz: ROOT, alvos, repeticoes: 1, gestos: ['paisagem'] }), /gesto desconhecido/);
});

test('falha num gesto vira erro dele e não derruba os outros', async (t) => {
  // a intersecção aponta para uma unidade que não existe: o alvo dela não se resolve (a unidade segue boa)
  const quebrada = await gravarBase(join(tmp, 'quebrada'), {
    ...modelo,
    visoes: [VISAO_ABERTURA, ...modelo.visoes]
      .filter((v) => ['abertura', 'contexto-comum', `unidade-${alvos.unidades[0]}`, 'interseccao'].includes(v.key))
      .map((v) => (v.key === 'interseccao' ? { ...v, groups: { only: ['bu-inexistente'], crossOnly: true } } : v)),
  }, { conector: 'json', nome: 'pequena' });
  const gestos = ['abrir', 'interseccao', 'visao-comum'];
  const r = await gestosNavegador({ caminhoBase: quebrada, raiz: ROOT, alvos, repeticoes: 1, gestos });
  if (r.pulado) return t.skip(r.pulado);
  assert.deepEqual(r.map((g) => g.gesto), ['abrir', 'visao-comum', 'interseccao']);
  const por = Object.fromEntries(r.map((g) => [g.gesto, g]));
  assert.ok(por.interseccao.frio.erro, 'a intersecção deveria ter erro');
  assert.ok(!por.abrir.frio.erro && !por['visao-comum'].frio.erro);
});

test('a visão medida ser a inicial da GUI é erro (o clique mediria o cache do servidor)', async (t) => {
  // sem a abertura, a primeira landscape salva é a unidade: a GUI abre nela
  const semAbertura = await gravarBase(join(tmp, 'sem-abertura'), {
    ...modelo,
    visoes: modelo.visoes.filter((v) => ['contexto-comum', `unidade-${alvos.unidades[0]}`].includes(v.key)),
  }, { conector: 'json', nome: 'pequena' });
  const r = await gestosNavegador({ caminhoBase: semAbertura, raiz: ROOT, alvos, repeticoes: 1, gestos: ['unidade', 'visao-comum'] });
  if (r.pulado) return t.skip(r.pulado);
  const por = Object.fromEntries(r.map((g) => [g.gesto, g]));
  assert.match(por.unidade.frio.erro, /inicial da GUI/);
  assert.ok(!por['visao-comum'].frio.erro, por['visao-comum'].frio.erro);
});

// O servidor de mentira anota os processos (o filho e o Chromium dele) e se prende num laço síncrono, como um render.
const SERVIDOR_PRESO = `
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
export async function startServer() {
  const http = createServer((req, res) => {
    if (req.url !== '/prende') return res.end('<script>fetch("/prende")</script>');
    const ps = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' });
    writeFileSync(join(import.meta.dirname, 'ps.json'), JSON.stringify({ filho: process.pid, ps }));
    for (;;);
  });
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  return { url: 'http://127.0.0.1:' + http.address().port, close: async () => http.close() };
}
`;

/** Uma raiz com a CLI e o store reais, um front vazio e o servidor dado. */
function raizFalsa(nome, codigo) {
  const raiz = join(tmp, nome);
  const servidor = join(raiz, 'apps/gui/server');
  mkdirSync(join(servidor, 'ask'), { recursive: true });
  mkdirSync(join(raiz, 'apps/gui/dist'), { recursive: true });
  symlinkSync(join(ROOT, 'scripts'), join(raiz, 'scripts'));
  writeFileSync(join(raiz, 'apps/gui/dist/index.html'), '');
  writeFileSync(join(servidor, 'ask/scripted.mjs'), 'export const scripted = () => null;\n');
  writeFileSync(join(servidor, 'index.mjs'), codigo);
  return raiz;
}

test('no processo filho: mede igual e, preso, é morto no limite junto com o Chromium', { skip: process.platform === 'win32' && 'só POSIX' }, async (t) => {
  const pedido = { caminhoBase, raiz: ROOT, faixa: 'pequena', alvos, repeticoes: 1, gestos: ['abrir'] };
  const r = await medirIsolado('navegador', pedido);
  if (r.pulado) return t.skip(r.pulado);
  assert.ok(r[0].frio.mediana > 0, r[0].frio.erro);

  const raiz = raizFalsa('raiz-presa', SERVIDOR_PRESO);
  const servidor = join(raiz, 'apps/gui/server');
  await assert.rejects(medirIsolado('navegador', { ...pedido, raiz, limiteMs: 3000 }), /^Error: passou de 3000 ms$/);

  const { filho, ps } = JSON.parse(readFileSync(join(servidor, 'ps.json'), 'utf8'));
  const linhas = ps.trim().split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).map(([, pid, pai, args]) => ({ pid: +pid, pai: +pai, args }));
  const arvore = new Set([filho]);
  for (let antes = 0; antes !== arvore.size;) {
    antes = arvore.size;
    for (const p of linhas) if (arvore.has(p.pai)) arvore.add(p.pid);
  }
  assert.ok(linhas.some((p) => arvore.has(p.pid) && /chrom/i.test(p.args)), 'o Chromium deveria estar na árvore');
  const vivos = [...arvore].filter((pid) => /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()));
  assert.deepEqual(vivos, []);
});

/**
 * A pasta que guarda os navegadores do playwright, a partir do executável: a que contém `chromium-<rev>`,
 * `chromium_headless_shell-<rev>` ou outra variante. Null se o executável não está numa delas (Chromium do sistema).
 */
function pastaDosNavegadores(exe) {
  for (let dir = dirname(exe); dir !== dirname(dir); dir = dirname(dir)) {
    if (/^chromium\w*-\d+$/.test(basename(dir))) return dirname(dir);
  }
  return null;
}

test('a pasta dos navegadores sai do executável, com o Chromium inteiro ou o headless shell', () => {
  assert.equal(pastaDosNavegadores('/c/ms-playwright/chromium-1243/chrome-linux64/chrome'), '/c/ms-playwright');
  assert.equal(pastaDosNavegadores('/c/ms-playwright/chromium_headless_shell-1243/chrome-linux/headless_shell'), '/c/ms-playwright');
  assert.equal(pastaDosNavegadores('/usr/bin/chromium'), null);
});

test('no executor, abrir e os do panorama rodam na base completa; a árvore, na leve', async (t) => {
  const raiz = raizFalsa('raiz-bases', SERVIDOR_ANTIGO);
  const excluir = GESTOS_NAVEGADOR.filter((g) => !['abrir', 'panorama', 'panorama-completo', 'arvore-abrir'].includes(g));
  const r = await executar({ faixas: ['pequena'], conectores: ['json'], niveis: [2], repeticoes: 1, excluir, raiz, out: join(tmp, 'bases.json'), silencioso: true });
  if (r.execucoes[0].pulado) return t.skip(r.execucoes[0].pulado);
  assert.deepEqual(readFileSync(join(raiz, 'apps/gui/server/bases.txt'), 'utf8').trim().split('\n'), ['completa', 'completa', 'completa', 'leve']);
});

test('Chromium que deixa de abrir no meio do nível 2 é erro do gesto, não nível pulado', { skip: process.platform === 'win32' && 'só POSIX' }, async (t) => {
  const { chromium } = await import('playwright-core').catch(() => ({}));
  const exe = chromium?.executablePath();
  if (!exe || !existsSync(exe)) return t.skip('sem Chromium');
  // os navegadores vêm por um link que o servidor do primeiro gesto apaga: o gesto seguinte não abre o Chromium
  const pasta = pastaDosNavegadores(exe);
  if (!pasta) return t.skip(`Chromium fora da pasta de navegadores do playwright: ${exe}`);
  const link = join(tmp, 'navegadores');
  symlinkSync(pasta, link);
  const raiz = raizFalsa('raiz-sem-navegador', `
import { rmSync } from 'node:fs';
export async function startServer() {
  rmSync(process.env.PLAYWRIGHT_BROWSERS_PATH);
  throw new Error('servidor de mentira');
}
`);
  const salvo = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = link;
  try {
    const excluir = GESTOS_NAVEGADOR.filter((g) => !['abrir', 'visao-comum'].includes(g));
    const r = await executar({ faixas: ['pequena'], conectores: ['json'], niveis: [2], repeticoes: 1, excluir, raiz, out: join(tmp, 'n2.json'), silencioso: true });
    const [e] = r.execucoes;
    assert.equal(e.pulado, undefined);
    assert.deepEqual(e.gestos.map((g) => g.gesto), ['abrir', 'visao-comum']);
    assert.match(e.gestos[0].frio.erro, /servidor de mentira/);
    assert.match(e.gestos[1].frio.erro, /Chromium indisponível/);
  } finally {
    if (salvo === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = salvo;
  }
});
