import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Explorer } from './Explorer';
import type { Catalog } from './api';

const catalog: Catalog = {
  id: 'b', name: 'B',
  views: [{ key: 's', title: 'Paisagem', spec: { level: 'landscape' }, saved: true }, { key: 'g', title: 'Contexto — Loja', spec: { level: 'context' }, saved: false }],
  elements: [
    { id: 'a', name: 'Sistema A', type: 'application-component', layer: 'application', kind: 'softwareSystem', typeLabel: 'Application Component', c4Label: 'Software System' },
    { id: 'a.x', name: 'Container X', type: 'application-component', layer: 'application', parent: 'a' },
    { id: 'n', name: 'Servidor', type: 'node', layer: 'technology', typeLabel: 'Node', c4Label: null },
  ],
};

describe('Explorer', () => {
  it('lista visões salvas  e sugeridas, abre a visão', async () => {
    const onOpenView = vi.fn();
    render(<Explorer catalog={catalog} selected={null} onOpenView={onOpenView} onPick={() => {}} />);
    await userEvent.click(screen.getByText('Paisagem'));
    expect(onOpenView).toHaveBeenCalledWith({ level: 'landscape' }, 'Paisagem');
    expect(screen.getByText('Contexto')).toBeTruthy();
    expect(screen.getByText('Sugerida')).toBeTruthy();
  });

  it('agrupa por notação, só os grupos com visões, e marca a visão aberta', () => {
    const cat: Catalog = { ...catalog, views: [...catalog.views, { key: 'b', title: 'Negócio', spec: { notation: 'archimate', viewpoint: 'business' }, saved: true }] };
    const { container } = render(<Explorer catalog={cat} selected={null} activeTitle="Negócio" onOpenView={() => {}} onPick={() => {}} />);
    expect(screen.getByText('C4')).toBeTruthy();
    expect(screen.getByText('ArchiMate')).toBeTruthy();
    expect(screen.queryByText('Explorador')).toBeNull();
    const active = container.querySelectorAll('[aria-current="page"]');
    expect(active).toHaveLength(1);
    expect(active[0].textContent).toContain('Negócio');
  });

  it('no grupo C4, a descida de nível manda: Panorama sugerido vem antes de Contexto e Containers salvos', () => {
    const cat: Catalog = {
      ...catalog,
      views: [
        { key: 'c', title: 'Contexto — Loja', spec: { level: 'context' }, saved: true },
        { key: 'k', title: 'Containers — Loja', spec: { level: 'container' }, saved: true },
        { key: 'd', title: 'Dinâmica — Compra', spec: { level: 'dynamic' }, saved: true },
        { key: 'b', title: 'Negócio', spec: { notation: 'archimate', viewpoint: 'business' }, saved: false },
        { key: 'a', title: 'Aplicação', spec: { notation: 'archimate', viewpoint: 'application' }, saved: true },
        { key: 'p', title: 'Panorama', spec: { level: 'landscape' }, saved: false },
        { key: 'x', title: 'Containers — Pagamentos', spec: { level: 'container' }, saved: false },
      ],
    };
    const { container } = render(<Explorer catalog={cat} selected={null} onOpenView={() => {}} onPick={() => {}} />);
    const [c4, am] = [...container.querySelectorAll('ul.views')];
    const rows = (ul: Element) => [...ul.querySelectorAll(':scope > li')].map((li) => `${li.getAttribute('data-depth')} ${li.querySelector('.vt > span')!.textContent}${li.querySelector('.vsug') ? ' (sugerida)' : ''}`);
    // ordem do catálogo, ordenada (estável) pela profundidade
    expect(rows(c4)).toEqual(['0 Dinâmica', '0 Panorama (sugerida)', '1 Contexto', '2 Containers', '2 Containers (sugerida)']);
    // ArchiMate: salvas antes das sugeridas, como antes
    expect(rows(am)).toEqual(['0 Aplicação', '0 Negócio (sugerida)']);
  });

  it('sem visões ArchiMate, o grupo não aparece', () => {
    render(<Explorer catalog={catalog} selected={null} onOpenView={() => {}} onPick={() => {}} />);
    expect(screen.queryByText('ArchiMate')).toBeNull();
  });

  it('árvore por camada, filhos recolhidos até expandir; filtro acha em qualquer nível', async () => {
    const onPick = vi.fn();
    const { container } = render(<Explorer catalog={catalog} selected={null} onOpenView={() => {}} onPick={onPick} />);
    expect(screen.getByText('Aplicação')).toBeTruthy();
    expect(screen.queryByText('Container X')).toBeNull();
    await userEvent.click(container.querySelector('[data-icon="chevron-right"]')!);
    await userEvent.click(screen.getByText('Container X'));
    expect(onPick).toHaveBeenCalledWith('a.x');
    await userEvent.type(screen.getByLabelText('Filtrar elementos'), 'servid');
    expect(screen.queryByText('Sistema A')).toBeNull();
    await userEvent.click(screen.getByText('Servidor'));
    expect(onPick).toHaveBeenCalledWith('n');
  });
  it('a dica de tipo mostra o rótulo C4 ou o ArchiMate, não o identificador', () => {
    render(<Explorer catalog={catalog} selected={null} onOpenView={() => {}} onPick={() => {}} />);
    expect(screen.getByText('Software System')).toBeTruthy();
    expect(screen.getByText('Node')).toBeTruthy();
    expect(screen.queryByText('softwareSystem')).toBeNull();
  });
});
