// A diagram page open in jsdom, with its own script running. What jsdom does not have (layout, animation, observers) is
// filled in with the least the script asks for: zoom, drag and export stay with the browser tests.
import { JSDOM, VirtualConsole } from 'jsdom';

/**
 * @param {string} html the page, as renderHtml gives it
 * @param {{ hash?: string, storage?: boolean }} [opts] `hash`: the end of the address, with the "#"; `storage: false`: reading localStorage throws, as in an iframe without an origin
 */
export function openPage(html, { hash = '', storage = true } = {}) {
  const errors = [], posts = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(String(e.cause?.stack ?? e.detail?.stack ?? e.message)));
  const { window } = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: `http://localhost/${hash}`, virtualConsole,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: true }); // "reduce motion": nothing is animated
      w.ResizeObserver = class { observe() {} };
      w.CSS = { escape: s => String(s).replace(/[^\w-]/g, c => `\\${c}`) };
      w.HTMLElement.prototype.scrollIntoView = () => {};
      w.postMessage = m => posts.push(structuredClone(m)); // the page is its own parent here
      // the same answer, without the slow walk of the whole document that jsdom does for '.drawer' and the like
      const { querySelector } = w.Document.prototype;
      w.Document.prototype.querySelector = function (sel) { return /^\.[\w-]+$/.test(sel) ? this.getElementsByClassName(sel.slice(1))[0] ?? null : querySelector.call(this, sel); };
      if (!storage) Object.defineProperty(w, 'localStorage', { get() { throw new w.DOMException('sem origem', 'SecurityError'); } });
    },
  });
  return {
    window, document: window.document, archlens: window.archlens, posts, errors,
    /** A message from the host; `source` is who sent it, the parent window unless said. */
    host: (data, source = window.parent) => window.dispatchEvent(new window.MessageEvent('message', { data, source })),
    close: () => window.close(),
  };
}
