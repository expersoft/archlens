// Limite rígido do benchmark (P05): cada medição que roda o servidor em processo vai para um processo filho, e quem
// chamou mata a árvore toda (Chromium incluído) quando uma rodada passa do limite, mesmo presa num render síncrono.
// O filho só avisa o início e o fim de cada rodada; o relógio da medida fica nele, e os avisos saem fora do tempo.
import { execFileSync, fork, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILHO = fileURLToPath(new URL('./filho.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';
const MARCA = 'ARCHLENS_BENCH_FILHO';
/** Limite de cada trecho fora das rodadas (subir o processo, ler a base, abrir e fechar servidor e navegador). */
const FORA_MS = 600000;
/** O mesmo, depois de uma rodada com erro: o resultado já se sabe, só falta fechar. */
const FORA_COM_ERRO_MS = 30000;
/** Sobra dada ao filho para ele mesmo acusar o estouro (rodada assíncrona) ou para o aviso de fim chegar. */
const FOLGA_MS = 250;
const SAIDA_MS = 5000;

const tentar = (fn, padrao) => {
  try {
    return fn();
  } catch {
    return padrao;
  }
};

/** Processos da máquina; a marca (variável de ambiente herdada do filho) só se lê no Linux. */
function processos(marca) {
  if (process.platform !== 'linux') {
    const texto = tentar(() => execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,stat='], { encoding: 'utf8' }), '');
    return texto.trim().split('\n').map((l) => l.trim().split(/\s+/)).map(([pid, pai, grupo, estado]) => ({ pid: +pid, pai: +pai, grupo: +grupo, estado }));
  }
  const lista = [];
  for (const nome of readdirSync('/proc')) {
    if (!/^\d+$/.test(nome)) continue;
    const stat = tentar(() => readFileSync(`/proc/${nome}/stat`, 'utf8'));
    if (!stat) continue;
    const [estado, pai, grupo] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const marcado = tentar(() => readFileSync(`/proc/${nome}/environ`, 'utf8').includes(`${MARCA}=${marca}`), false);
    lista.push({ pid: +nome, pai: +pai, grupo: +grupo, estado, marcado });
  }
  return lista;
}

/**
 * Mata o filho `pid` e tudo o que ele abriu, e só volta quando nada resta (ou em 2 s). Síncrona, para servir também ao
 * tratador de sinal. O grupo do filho não basta: o playwright abre o Chromium noutro grupo. Por isso valem os
 * descendentes e, no Linux, a marca no ambiente, que acha os órfãos quando o filho já morreu. Os outros POSIX, sem a
 * marca, só acham os órfãos de um filho já morto que ficaram no grupo dele; no Windows, `taskkill /T`. Com o filho já
 * recolhido (`saiu`), o pid dele pode ser de outro programa: não recebe sinal, e o grupo só vale se ninguém tem esse pid.
 */
function matarArvore(pid, marca, saiu) {
  if (!pid) return;
  if (WINDOWS) {
    if (saiu) return;
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  const alvos = new Set(saiu ? [] : [pid]);
  const fim = performance.now() + 2000;
  for (;;) {
    const todos = processos(marca).filter((p) => p.pid !== process.pid);
    const grupoDoFilho = saiu && todos.some((p) => p.pid === pid) ? null : pid;
    for (let antes = -1; antes !== alvos.size;) {
      antes = alvos.size;
      for (const p of todos) if (p.marcado || p.grupo === grupoDoFilho || alvos.has(p.pai) || alvos.has(p.grupo)) alvos.add(p.pid);
    }
    const vivos = todos.filter((p) => alvos.has(p.pid) && !p.estado.startsWith('Z'));
    if (!vivos.length || performance.now() > fim) return;
    for (const p of vivos) tentar(() => process.kill(p.pid, 'SIGKILL'));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

// Sinal (ou saída) do executor com uma medição em curso: o filho tem sessão própria e não recebe o Ctrl-C do terminal.
const ativos = new Set();
// sem SIGHUP: um tratador nosso desfaria o `nohup` de uma medição longa
const SINAIS = ['SIGINT', 'SIGTERM'];
const aoSair = () => {
  for (const encerrar of ativos) encerrar();
};
const aoSinal = (sinal) => {
  aoSair();
  vigiarSinais(false);
  process.kill(process.pid, sinal);
};
function vigiarSinais(ligar) {
  const acao = ligar ? 'on' : 'off';
  for (const s of SINAIS) process[acao](s, aoSinal);
  process[acao]('exit', aoSair);
}

/** A linha do stderr que explica a queda: a do erro fatal ou da exceção; senão, a última. */
function motivoDaQueda(codigo, sinal, stderr) {
  const linhas = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const linha = linhas.find((l) => /FATAL ERROR|^\w*Error\b/.test(l)) ?? linhas.at(-1);
  const como = sinal ? `sinal ${sinal}${sinal === 'SIGKILL' ? ', talvez falta de memória' : ''}` : `saída ${codigo}`;
  return `o processo da medição morreu (${como})${linha ? `: ${linha.slice(0, 300)}` : ''}`;
}

/**
 * Roda uma medição (`servidor`, `concorrencia` ou `navegador`, ver `bench/filho.mjs`) num processo filho e devolve o
 * que ela devolveu. Rejeita com `passou de <limite> ms` quando uma rodada estoura o limite que o filho anunciou, e com
 * mensagem própria quando estoura `foraMs` fora das rodadas ou o filho morre sozinho. O erro
 * traz em `parcial` o último resultado que o filho adiantou (`vigia.parcial`). Ao resolver ou rejeitar, não resta processo do filho nem os temporários dele.
 * @param {'servidor'|'concorrencia'|'navegador'} tarefa
 * @param {object} args os argumentos da função que mede (precisam caber em JSON)
 * @param {{ foraMs?: number, silencioso?: boolean }} [opcoes] `silencioso`: não repassa o stderr do filho
 */
export async function medirIsolado(tarefa, args, { foraMs = FORA_MS, silencioso = false } = {}) {
  const marca = randomUUID();
  // temporários próprios: o perfil do Chromium morto não fica para trás
  const tmp = mkdtempSync(join(tmpdir(), 'archlens-bench-filho-'));
  const filho = fork(FILHO, [], {
    detached: !WINDOWS,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, [MARCA]: marca },
  });
  const matar = () => matarArvore(filho.pid, marca, filho.exitCode !== null || filho.signalCode !== null);
  const encerrar = () => {
    matar();
    tentar(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  };
  if (!ativos.size) vigiarSinais(true);
  ativos.add(encerrar);

  let timer;
  let stderr = '';
  filho.stderr.setEncoding('utf8');
  filho.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-8192);
    if (!silencioso) process.stderr.write(d);
  });
  const fechou = Promise.all(['close', 'disconnect'].map((evento) => new Promise((ok) => filho.once(evento, ok))));

  try {
    return await new Promise((ok, falha) => {
      let erroDaRodada = null;
      let concluir = null;
      let parcial;
      const falhar = (mensagem) => falha(Object.assign(new Error(erroDaRodada ?? mensagem), { parcial }));
      // ao vencer, dá uma volta no laço de eventos: um aviso que já chegou (máquina suspensa, processo atrasado) vale
      const armar = (ms, aoVencer) => {
        clearTimeout(timer);
        const este = setTimeout(() => setImmediate(() => {
          if (timer === este) aoVencer();
        }), ms);
        timer = este;
      };
      const fora = () => {
        const limite = erroDaRodada ? Math.min(foraMs, FORA_COM_ERRO_MS) : foraMs;
        armar(limite, () => falhar(`passou de ${limite} ms fora das rodadas (preparação ou encerramento)`));
      };

      filho.on('message', (m) => {
        if (m.tipo === 'inicio') {
          erroDaRodada = null;
          armar(m.limiteMs + FOLGA_MS, () => falhar(`passou de ${m.limiteMs} ms${m.detalhe ? ` (${m.detalhe})` : ''}`));
        } else if (m.tipo === 'fim') {
          erroDaRodada = m.erro ?? null;
          fora();
        } else if (m.tipo === 'parcial') {
          parcial = m.valor;
        } else {
          // resultado ou exceção da medição: o filho sai em seguida; se não sair, a árvore é morta do mesmo jeito
          concluir = () => (m.tipo === 'resultado' ? ok(m.valor) : falha(new Error(m.erro)));
          armar(SAIDA_MS, concluir);
        }
      });
      filho.on('error', (e) => falhar(`o processo da medição não rodou: ${e.message}`));
      filho.once('exit', async (codigo, sinal) => {
        clearTimeout(timer);
        if (concluir) return concluir();
        // a saída pode ser notada antes da última mensagem e do fim do stderr: espera os dois. Quem herdou o stderr pode
        // segurá-lo aberto, então a árvore morre antes
        matar();
        await Promise.race([fechou, new Promise((fim) => setTimeout(fim, 1000))]);
        if (concluir) concluir();
        else falhar(motivoDaQueda(codigo, sinal, stderr));
      });

      fora();
      filho.send({ tarefa, args }, (e) => {
        if (e) falhar(`o processo da medição não recebeu a tarefa: ${e.message}`);
      });
    });
  } finally {
    clearTimeout(timer);
    encerrar();
    ativos.delete(encerrar);
    if (!ativos.size) vigiarSinais(false);
    filho.stderr.destroy();
    if (filho.connected) filho.disconnect();
  }
}
