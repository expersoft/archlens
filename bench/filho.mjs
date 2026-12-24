// Processo filho do benchmark (P05): roda uma medição pedida por `bench/isolado.mjs` e devolve o resultado pelo canal.
// Avisa o início e o fim de cada rodada, sempre fora do tempo medido: quem chamou conta o limite e mata este processo.
import { medirConcorrencia } from './concorrencia.mjs';
import { gestosNavegador } from './navegador.mjs';
import { gestosServidor } from './servidor.mjs';

const TAREFAS = { servidor: gestosServidor, concorrencia: medirConcorrencia, navegador: gestosNavegador };

/** Envia e espera a mensagem sair: um trabalho síncrono logo depois não pode segurar o aviso. */
const enviar = (mensagem) => new Promise((ok) => process.send(mensagem, () => ok()));

const vigia = {
  inicio: (limiteMs, detalhe) => enviar({ tipo: 'inicio', limiteMs, detalhe }),
  fim: (erro) => enviar({ tipo: 'fim', erro }),
  parcial: (valor) => enviar({ tipo: 'parcial', valor }),
};

// o executor morreu sem poder matar este processo (SIGKILL): sai assim que o trabalho em curso deixar
process.on('disconnect', () => process.exit(1));
process.once('message', async ({ tarefa, args }) => {
  let resposta;
  try {
    resposta = { tipo: 'resultado', valor: await TAREFAS[tarefa]({ ...args, vigia }) };
  } catch (e) {
    resposta = { tipo: 'falha', erro: e?.message ?? String(e) };
  }
  await enviar(resposta);
  process.exit(0);
});
