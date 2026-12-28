/** O que uma aba conta às outras deste navegador: quem entrou (o id), ou que a pessoa saiu (null). */
export interface Told { user: string | null }

// Um canal só por aba: quem conta não ouve o que contou.
let channel: BroadcastChannel | undefined;
const open = () => {
  if (typeof BroadcastChannel !== 'undefined') channel ??= new BroadcastChannel('archlens-login');
  return channel;
};

export const tell = (what: Told): void => open()?.postMessage(what);
/** Devolve como parar de ouvir. */
export function listen(fn: (what: Told) => void): () => void {
  const on = (e: MessageEvent<Told>) => fn(e.data);
  open()?.addEventListener('message', on);
  return () => channel?.removeEventListener('message', on);
}
