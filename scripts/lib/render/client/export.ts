// The view as a file: SVG with the styles inside, or PNG at twice the size.
import { svg, view } from './state.ts';

export function exportSvg(): string {
  const s = svg().cloneNode(true) as SVGSVGElement;
  const v = view();
  s.setAttribute('viewBox', `0 0 ${v.width} ${v.height}`);
  s.setAttribute('width', String(v.width)); s.setAttribute('height', String(v.height));
  s.setAttribute('data-theme', document.documentElement.dataset.theme!);
  s.classList.remove('intro', 'dimming');
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = [...document.styleSheets].map(ss => [...ss.cssRules].map(r => r.cssText).join('\n')).join('\n') + '\nsvg{background:var(--bg);font-family:"Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}';
  s.insertBefore(style, s.firstChild);
  return new XMLSerializer().serializeToString(s);
}

export function download(blob: Blob, name: string): void { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

export function exportPng(): void {
  const v = view(), img = new Image();
  img.onload = () => { const c = document.createElement('canvas'); c.width = v.width * 2; c.height = v.height * 2; const g = c.getContext('2d')!; g.scale(2, 2); g.drawImage(img, 0, 0); c.toBlob(b => download(b!, `${v.key}.png`)); };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportSvg())}`;
}
