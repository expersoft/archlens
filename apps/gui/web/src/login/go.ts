/** Sai desta página. Num arquivo à parte porque o navegador dos testes não deixa trocar `location`. */
export const go = (url: string) => window.location.assign(url);
export const reload = () => window.location.reload();
