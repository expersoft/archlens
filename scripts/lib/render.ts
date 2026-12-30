// Renderer: laid-out views → one self-contained, animated HTML page (inline SVG + CSS + JS, no network). This is the entry; the parts are in render/.
export { CLIENT_SCRIPT_HASH, DIAGRAM_CSP, renderHtml } from './render/page.ts';
export { hostData, viewData } from './render/view-data.ts';
export type { PageSource } from './render/page.ts';
export type { HostData, ViewData, ViewDataEdge, ViewDataNode } from './render/view-data.ts';
