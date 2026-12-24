import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ViewsTab } from './ViewsTab';
import type { Catalog } from './api';

const catalog: Catalog = {
  id: 'b', name: 'B',
  views: [{ key: 's', title: 'Paisagem', spec: { level: 'landscape' }, saved: true }, { key: 'g', title: 'Contexto — Loja', spec: { level: 'context' }, saved: false }],
  elements: [{ id: 'a', name: 'Sistema A', type: 'application-component', layer: 'application' }],
};

describe('ViewsTab', () => {
  it('lista visões salvas e sugeridas, abre a visão', async () => {
    const onOpenView = vi.fn();
    render(<ViewsTab catalog={catalog} onOpenView={onOpenView} />);
    await userEvent.click(screen.getByText('Paisagem'));
    expect(onOpenView).toHaveBeenCalledWith({ level: 'landscape' }, 'Paisagem');
    expect(screen.getByText('Contexto')).toBeTruthy();
    expect(screen.getByText('Sugerida')).toBeTruthy();
  });

  it('só tem a lista de visões: sem filtro nem árvore, com as classes que o benchmark usa', () => {
    const { container } = render(<ViewsTab catalog={catalog} onOpenView={() => {}} />);
    expect(container.querySelectorAll('.explorer .views .vt')).toHaveLength(2);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByText('Sistema A')).toBeNull();
  });

  it('agrupa por notação, só os grupos com visões, e marca a visão aberta', () => {
    const cat: Catalog = { ...catalog, views: [...catalog.views, { key: 'b', title: 'Negócio', spec: { notation: 'archimate', viewpoint: 'business' }, saved: true }] };
    const { container } = render(<ViewsTab catalog={cat} activeTitle="Negócio" onOpenView={() => {}} />);
    expect(screen.getByText('C4')).toBeTruthy();
    expect(screen.getByText('ArchiMate')).toBeTruthy();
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
    const { container } = render(<ViewsTab catalog={cat} onOpenView={() => {}} />);
    const [c4, am] = [...container.querySelectorAll('ul.views')];
    const rows = (ul: Element) => [...ul.querySelectorAll(':scope > li')].map((li) => `${li.getAttribute('data-depth')} ${li.querySelector('.vt > span')!.textContent}${li.querySelector('.vsug') ? ' (sugerida)' : ''}`);
    // ordem do catálogo, ordenada (estável) pela profundidade
    expect(rows(c4)).toEqual(['0 Dinâmica', '0 Panorama (sugerida)', '1 Contexto', '2 Containers', '2 Containers (sugerida)']);
    // ArchiMate: salvas antes das sugeridas, como antes
    expect(rows(am)).toEqual(['0 Aplicação', '0 Negócio (sugerida)']);
  });

  it('sem visões ArchiMate, o grupo não aparece', () => {
    render(<ViewsTab catalog={catalog} onOpenView={() => {}} />);
    expect(screen.queryByText('ArchiMate')).toBeNull();
  });

  it('sem visões, diz que a base não tem', () => {
    render(<ViewsTab catalog={{ ...catalog, views: [] }} onOpenView={() => {}} />);
    expect(screen.getByText('Esta base não tem visões.')).toBeTruthy();
    expect(screen.queryByText('C4')).toBeNull();
  });
});
