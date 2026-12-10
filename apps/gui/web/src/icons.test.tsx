import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as icons from './icons';

const NAMES: [keyof typeof icons, string][] = [
  ['ChatIcon', 'chat'], ['ViewsIcon', 'views'], ['HistoryIcon', 'history'], ['SunIcon', 'sun'], ['MoonIcon', 'moon'],
  ['CloseIcon', 'close'], ['PinIcon', 'pin'], ['ChevronDownIcon', 'chevron-down'], ['ChevronRightIcon', 'chevron-right'],
  ['PlayIcon', 'play'], ['WarnIcon', 'warn'], ['EditIcon', 'edit'], ['UndoIcon', 'undo'], ['CheckIcon', 'check'],
  ['LinkIcon', 'link'], ['QuoteIcon', 'quote'], ['TableIcon', 'table'], ['ListIcon', 'list'], ['InfoIcon', 'info'],
];

describe('ícones', () => {
  it.each(NAMES)('%s é SVG decorativo', (name, data) => {
    const C = icons[name] as (p: { size?: number }) => JSX.Element;
    const { container } = render(<C />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('data-icon')).toBe(data);
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
  });

  it('InfoIcon respeita o tamanho pedido', () => {
    const { container } = render(<icons.InfoIcon size={14} />);
    expect(container.querySelector('svg')!.getAttribute('width')).toBe('14');
  });

  it('marca nova', () => {
    const { container } = render(<icons.ArchlensMark />);
    expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 22 22');
    const ring = container.querySelector('circle[cx="11"][cy="11"][r="9"]')!;
    expect(ring.getAttribute('fill')).toBe('none');
    expect(container.querySelector('circle[cx="13.5"][cy="8.5"][r="3.6"]')!.getAttribute('fill')).toBe('var(--sel)');
  });

  it('sem glifo como ícone', () => {
    const files = import.meta.glob(['./*.tsx', './plan/*.tsx', '!./**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const forbidden = ['💬', '🗂', 'ⓘ', '☀', '☾', '⚠', '▾', '▸', '★', '✎', '↶', '✓', '✕', '🔗', '⊞', '❝', '☰'];
    const hits: string[] = [];
    expect(Object.keys(files).length).toBeGreaterThan(10);
    for (const [f, src] of Object.entries(files)) for (const g of forbidden) if (src.includes(g)) hits.push(`${f}: ${g}`);
    expect(hits).toEqual([]);
  });
});
