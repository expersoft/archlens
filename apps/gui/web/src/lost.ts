// What the screen says of a base out of reach. The server tells when it began; the hour is the one of who reads it.

const two = (n: number) => String(n).padStart(2, '0');
/** "14:32"; with the day, when it is not today. */
export function clock(iso: string): string {
  const d = new Date(iso);
  const hour = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? hour : `${two(d.getDate())}/${two(d.getMonth() + 1)} ${hour}`;
}
const KEPT = ' Seu rascunho está guardado.';
/** `copy`: whether the server still has the last reading; without it, only what is already on screen can be seen. */
export const lostText = (since: string, draft: boolean, copy = true) => `Sem contato com a base desde ${clock(since)}. ${copy ? 'Você vê a última leitura; aplicar volta' : 'O que está na tela é de antes disso; o resto volta'} quando o contato voltar.${draft ? KEPT : ''}`;
/** Applying was refused. */
export const lostWrite = (since: string, draft: boolean) => `Sem contato com a base desde ${clock(since)}; nada foi gravado.${draft ? KEPT : ''}`;
/** Why Aplicar is off. */
export const lostApply = (since: string) => `Sem contato com a base desde ${clock(since)}; aplicar volta quando o contato voltar`;
