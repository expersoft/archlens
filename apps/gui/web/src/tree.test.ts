import { describe, expect, it } from 'vitest';
// @ts-expect-error o pacote não traz @types/node
import { readFileSync } from 'node:fs';
import type { Catalog, ElementEntry } from './api';
import { buildTree, folderContents, doors, filterElements, INITIAL_OPEN, openTo, visibleRows, type TreeNode } from './tree';

const dir = (import.meta as unknown as { dirname: string }).dirname;
const registry = readFileSync(`${dir}/../../../../scripts/lib/registry.mjs`, 'utf8') as string;
const TYPES = [...registry.matchAll(/'([a-z-]+)': el\('([a-z]+)', '[a-z]+', '([^']+)'/g)]
  .map((m) => ({ type: m[1] as string, layer: m[2] as string, typeLabel: m[3] as string }));

const el = (id: string, type: string, extra: Partial<ElementEntry> = {}): ElementEntry => {
  const t = TYPES.find((x) => x.type === type);
  return { id, name: id, type, layer: t?.layer ?? 'other', typeLabel: t?.typeLabel ?? type, ...extra };
};
const unit = (id: string, name = id, extra: Partial<ElementEntry> = {}) => el(id, 'grouping', { name, ...extra });
const sys = (id: string, extra: Partial<ElementEntry> = {}) => el(id, 'application-component', { c4Label: 'Software System', ...extra });
const cat = (elements: ElementEntry[], uses?: Catalog['uses']): Catalog => ({ id: 'b', name: 'B', views: [], elements, uses });

const all = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((n) => [n, ...all(n.children)]);
const node = (nodes: TreeNode[], key: string) => all(nodes).find((n) => n.key === key);
const labels = (nodes: TreeNode[], key: string) => node(nodes, key)?.children.map((n) => n.label);
const ids = (nodes: TreeNode[]) => all(nodes).filter((n) => n.kind === 'element').map((n) => n.id as string).sort();

describe('buildTree: camadas', () => {
  const elements = [
    ...TYPES.map((t) => el(`e-${t.type}`, t.type)),
    el('e-inventado', 'tipo-inventado', { layer: 'business' }),
    el('e-sem-camada', 'outro-inventado', { layer: 'camada-nova' }),
    el('e-inventado-mot', 'mais-um', { layer: 'motivation' }),
  ];

  it('todo elemento menos os agrupamentos aparece exatamente uma vez', () => {
    expect(TYPES.length).toBeGreaterThan(50);
    const tree = buildTree(cat(elements));
    const layers = tree.filter((n) => n.key.startsWith('layer/'));
    expect(ids(layers)).toEqual(elements.filter((e) => e.type !== 'grouping').map((e) => e.id).sort());
  });

  it('camadas e pastas na ordem e com os nomes pedidos', () => {
    const tree = buildTree(cat(elements));
    expect(tree.filter((n) => n.key !== 'units').map((n) => [n.key, n.label])).toEqual([
      ['layer/motivation', 'Motivação'], ['layer/strategy', 'Estratégia'], ['layer/business', 'Negócio'],
      ['layer/application', 'Aplicação'], ['layer/technology', 'Tecnologia e física'],
      ['layer/implementation', 'Implementação'], ['layer/other', 'Outros'],
    ]);
    expect(labels(tree, 'layer/business')).toEqual(['Ofertas', 'Serviços', 'Processos e funções', 'Pessoas e papéis', 'Informações', 'Outros']);
    expect(labels(tree, 'layer/application')).toEqual(['Sistemas', 'Serviços e funções de aplicação', 'Dados']);
    expect(labels(tree, 'layer/technology')).toEqual(['Nós e software', 'Serviços de tecnologia', 'Redes', 'Artefatos']);
    expect(labels(tree, 'layer/strategy')).toEqual(['Capacidade', 'Curso de ação', 'Fluxo de valor', 'Recurso']);
    expect(node(tree, 'layer/business/misc/e-inventado')).toBeDefined();
    expect(node(tree, 'layer/motivation/misc/e-inventado-mot')).toBeDefined();
    expect(node(tree, 'layer/other/misc/e-sem-camada')).toBeDefined();
    expect(ids([node(tree, 'layer/technology/nodes') as TreeNode])).toContain('e-facility');
    expect(ids([node(tree, 'layer/technology/networks') as TreeNode])).toContain('e-distribution-network');
    expect(ids([node(tree, 'layer/technology/artifacts') as TreeNode])).toContain('e-material');
    expect(node(tree, 'layer/business/offers')?.count).toBe(2);
  });

  it('filho fica no pai mesmo de outra camada', () => {
    const tree = buildTree(cat([sys('s'), el('dado', 'data-object', { parent: 's' }), el('proc', 'business-process', { parent: 's' })]));
    expect(labels(tree, 'layer/application/systems/s')).toEqual(['dado', 'proc']);
    expect(node(tree, 'layer/business')).toBeUndefined();
  });

  it('pai inexistente ou ciclo deixa o elemento na raiz da pasta dele', () => {
    const tree = buildTree(cat([
      sys('solto', { parent: 'sumido' }), sys('a', { parent: 'b' }), sys('b', { parent: 'a' }),
      sys('eu', { parent: 'eu' }), sys('neto', { parent: 'a' }),
    ]));
    expect(labels(tree, 'layer/application/systems')).toEqual(['a', 'b', 'eu', 'solto']);
    expect(labels(tree, 'layer/application/systems/a')).toEqual(['neto']);
  });

  it('etiqueta com a unidade e o externo; aposentado vai na linha', () => {
    const tree = buildTree(cat([
      unit('lg', 'Logística'), sys('a', { unit: 'lg' }), sys('b', { unit: 'lg', external: true }),
      sys('c', { external: true }), sys('d', { status: 'retired' }),
    ]));
    const row = (id: string) => node(tree, `layer/application/systems/${id}`);
    expect([row('a')?.tag, row('b')?.tag, row('c')?.tag, row('d')?.tag]).toEqual(['Logística', 'Logística, externo', 'externo', undefined]);
    expect(row('d')?.status).toBe('retired');
  });

  it('ordem natural em pt-BR', () => {
    const tree = buildTree(cat(['Sistema 10', 'sistema 2', 'Árvore', 'Zebra'].map((n, i) => sys(`s${i}`, { name: n }))));
    expect(labels(tree, 'layer/application/systems')).toEqual(['Árvore', 'sistema 2', 'Sistema 10', 'Zebra']);
  });
});

describe('buildTree: unidades', () => {
  const c = cat([
    unit('pg', 'Pagamentos'), unit('lg', 'Logística'), unit('at', 'Atendimento'), unit('nv', 'Nova', { status: 'retired' }),
    el('oferta', 'product', { unit: 'pg' }),
    sys('s-lg', { name: 'Rotas', unit: 'lg' }), sys('api', { name: 'API de rotas', parent: 's-lg', unit: 'lg', c4Label: 'Container' }),
    sys('mod', { name: 'Módulo', parent: 'api', unit: 'lg', c4Label: 'Component' }),
    sys('s-at', { name: 'Chamados', unit: 'at', external: true }),
    sys('filho', { parent: 's-lg', unit: 'pg' }),
  ], { pg: ['api', 'mod', 's-at', 's-lg'], lg: [], at: [] });
  const tree = buildTree(c);

  it('uma unidade por agrupamento, só com as pastas que têm conteúdo', () => {
    expect(tree[0]).toMatchObject({ key: 'units', label: 'Unidades de negócio', count: 4 });
    expect(labels(tree, 'units')).toEqual(['Atendimento', 'Logística', 'Nova', 'Pagamentos']);
    expect(node(tree, 'units/nv')).toMatchObject({ kind: 'unit', id: 'nv', status: 'retired', children: [] });
    expect(labels(tree, 'units/pg')).toEqual(['Ofertas', 'Sistemas', 'Usa de outras unidades']);
    expect(labels(tree, 'units/lg')).toEqual(['Sistemas']);
    expect(labels(tree, 'units/lg/systems/s-lg')).toEqual(['API de rotas']);
    expect(node(tree, 'units/at/systems/s-at')?.tag).toBe('externo');
  });

  it('pai de outra unidade: vira raiz na pasta do tipo', () => {
    expect(labels(tree, 'units/pg/systems')).toEqual(['filho']);
  });

  it('Usa de outras unidades agrupa pela origem; container leva o nome do sistema', () => {
    expect(labels(tree, 'units/pg/uses')).toEqual(['Atendimento', 'Logística']);
    expect(node(tree, 'units/pg/uses')?.count).toBe(4);
    expect(labels(tree, 'units/pg/uses/lg')).toEqual(['API de rotas', 'Módulo', 'Rotas']);
    expect(node(tree, 'units/pg/uses/lg/api')?.tag).toBe('Rotas');
    expect(node(tree, 'units/pg/uses/lg/mod')?.tag).toBe('Rotas');
    expect(node(tree, 'units/pg/uses/lg/s-lg')?.tag).toBeUndefined();
    expect(node(tree, 'units/pg/uses/at/s-at')?.tag).toBe('externo');
  });

  it('sem agrupamentos não há a pasta de unidades', () => {
    expect(node(buildTree(cat([sys('a')])), 'units')).toBeUndefined();
  });

  it('com uma unidade escolhida, só as camadas com os elementos dela', () => {
    const only = buildTree(c, 'pg');
    expect(only.map((n) => n.key)).toEqual(['layer/business', 'layer/application']);
    expect(ids(only)).toEqual(['filho', 'oferta']);
    expect(labels(only, 'layer/business')).toEqual(['Ofertas']);
    expect(labels(only, 'layer/application/systems')).toEqual(['filho']);
    expect(node(only, 'layer/application/systems/filho')?.tag).toBe('Pagamentos');
  });
});

describe('filterElements', () => {
  const c = cat([
    unit('lg', 'Logística'), sys('rot', { name: 'Roteirização', unit: 'lg' }), sys('ext-1', { name: 'Correios', external: true }),
    el('p', 'business-process', { name: 'Separação' }),
  ]);

  it('ignora acento e maiúscula e acha por nome e por id', () => {
    expect(filterElements(c, 'ROTEIRIZACAO').rows.map((r) => r.id)).toEqual(['rot']);
    expect(filterElements(c, 'ext-').rows.map((r) => r.id)).toEqual(['ext-1']);
    expect(filterElements(c, 'logist').rows).toMatchObject([{ id: 'lg', kind: 'unit' }]);
    expect(filterElements(c, 'nada')).toEqual({ rows: [], rest: 0 });
  });

  it('a etiqueta tem tipo, unidade e externo', () => {
    expect(filterElements(c, 'rot').rows[0]).toMatchObject({ tag: 'Sistema de software, Logística', level: 1, expandable: false, setSize: 1, posInSet: 1 });
    expect(filterElements(c, 'correios').rows[0]?.tag).toBe('Sistema de software, externo');
    expect(filterElements(c, 'separa').rows[0]?.tag).toBe('Processo de negócio');
    expect(filterElements(c, 'logist').rows[0]?.tag).toBe('Unidade de negócio');
  });

  it('com unidade, só os dela', () => {
    expect(filterElements(c, 'r', 'lg').rows.map((r) => r.id)).toEqual(['rot']);
  });

  it('mostra até o limite, em ordem natural, e diz quantos faltam', () => {
    const many = cat(Array.from({ length: 130 }, (_, i) => sys(`s${i}`, { name: `Sistema ${130 - i}` })));
    const out = filterElements(many, 'sistema');
    expect(out.rows).toHaveLength(100);
    expect(out.rest).toBe(30);
    expect(out.rows[1]?.label).toBe('Sistema 2');
    expect(filterElements(many, 'sistema', null, 5)).toMatchObject({ rest: 125 });
  });
});

describe('doors, openTo e visibleRows', () => {
  const c = cat([
    unit('lg'), el('of', 'product'), sys('a'), sys('b'), sys('k', { parent: 'a' }), el('n', 'node'),
    el('g', 'goal'), el('r', 'requirement'), el('cap', 'capability'),
  ]);

  it('doors: unidades, pastas de negócio, aplicação e tecnologia e uma porta por outra camada', () => {
    expect(doors(c)).toEqual([
      { key: 'units', label: 'Unidades de negócio', count: 1 },
      { key: 'layer/business/offers', label: 'Ofertas', count: 1 },
      { key: 'layer/application/systems', label: 'Sistemas', count: 2 },
      { key: 'layer/technology/nodes', label: 'Nós e software', count: 1 },
      { key: 'layer/motivation', label: 'Motivação', count: 2 },
      { key: 'layer/strategy', label: 'Estratégia', count: 1 },
    ]);
    expect(doors(cat([sys('a')])).map((d) => d.key)).toEqual(['layer/application/systems']);
    expect(doors(cat([]))).toEqual([]);
  });

  it('openTo abre a pasta e as que a contêm', () => {
    expect(openTo('units')).toEqual(['units']);
    expect(openTo('layer/motivation')).toEqual(['layer/motivation']);
    expect(openTo('layer/business/offers')).toEqual(['layer/business', 'layer/business/offers']);
    expect(openTo('units/lg')).toEqual(['units', 'units/lg']);
    expect(INITIAL_OPEN).toEqual(['units', 'layer/business', 'layer/application']);
  });

  it('visibleRows numera nível, tamanho e posição', () => {
    const rows = visibleRows(buildTree(c), new Set(['layer/application', 'layer/application/systems', 'layer/application/systems/a', 'layer/business/offers']));
    expect(rows.map((r) => [r.key, r.level, r.posInSet, r.setSize, r.expandable, r.open])).toEqual([
      ['units', 1, 1, 6, true, false],
      ['layer/motivation', 1, 2, 6, true, false],
      ['layer/strategy', 1, 3, 6, true, false],
      ['layer/business', 1, 4, 6, true, false],
      ['layer/application', 1, 5, 6, true, true],
      ['layer/application/systems', 2, 1, 1, true, true],
      ['layer/application/systems/a', 3, 1, 2, true, true],
      ['layer/application/systems/a/k', 4, 1, 1, false, false],
      ['layer/application/systems/b', 3, 2, 2, false, false],
      ['layer/technology', 1, 6, 6, true, false],
    ]);
    expect(rows[0]).not.toHaveProperty('children');
  });
});

describe('tempo na base grande', () => {
  const units = Array.from({ length: 11 }, (_, i) => unit(`u${i}`, `Unidade ${i}`));
  const elements = [...units];
  for (let i = 0; elements.length < 14_000; i++) {
    const u = `u${i % 11}`;
    elements.push(sys(`sys-${i}`, { name: `Sistema de Gestão ${i}`, unit: u }));
    for (let k = 0; k < 8; k++) elements.push(sys(`c-${i}-${k}`, { name: `Serviço ${i}.${k}`, parent: `sys-${i}`, unit: u, c4Label: 'Container' }));
    for (const t of ['product', 'business-process', 'data-object', 'node']) elements.push(el(`${t}-${i}`, t, { name: `Ação ${t} ${i}`, unit: u }));
  }
  elements.length = 14_000;
  const uses = Object.fromEntries(units.map((u, i) => [u.id, Array.from({ length: 37 }, (_, k) => `sys-${(i + 1 + k * 11) % 1000}`)]));
  const big = cat(elements, uses);

  const best = (run: () => unknown) => {
    const times = Array.from({ length: 5 }, () => { const t = performance.now(); run(); return performance.now() - t; });
    return Math.min(...times);
  };

  it('a página inicial e a aba Árvore dividem a mesma árvore: por catálogo, ela é montada uma vez', () => {
    expect(buildTree(big)).toBe(buildTree(big));
    expect(buildTree({ ...big })).not.toBe(buildTree(big));
  });

  // As metas são 150 ms e 50 ms; o teto é o dobro porque o CI é mais lento.
  it('monta, lista e filtra a tempo', () => {
    let tree: TreeNode[] = [];
    // catálogo novo a cada vez: mede também a ordenação, que fica guardada por catálogo
    expect(best(() => { tree = buildTree({ ...big }); })).toBeLessThan(300);
    const open = new Set(all(tree).filter((n) => n.kind === 'folder').map((n) => n.key));
    expect(best(() => visibleRows(tree, open))).toBeLessThan(100);
    expect(best(() => filterElements(big, 'servico'))).toBeLessThan(100);
  });
});

describe('folderContents', () => {
  const e = (id: string, type: string, extra: Partial<ElementEntry> = {}): ElementEntry =>
    ({ id, name: id.toUpperCase(), type, layer: type === 'grouping' ? 'other' : type === 'system-software' ? 'technology' : 'application', ...extra });
  const c: Catalog = {
    id: 'b', name: 'B', views: [], uses: { u1: ['t', 'd3'] },
    elements: [
      e('u1', 'grouping'), e('u2', 'grouping'),
      e('s', 'application-component', { unit: 'u1', kind: 'softwareSystem' }), e('s.c', 'application-component', { unit: 'u1', parent: 's', kind: 'container' }),
      e('t', 'application-component', { unit: 'u2', kind: 'softwareSystem' }),
      e('d1', 'data-object', { unit: 'u1' }), e('d2', 'data-object', { parent: 'db' }), e('d3', 'data-object', { unit: 'u2' }),
      e('db', 'system-software'),
    ],
  };

  it('categoria: todos os elementos dela, mesmo os que estão debaixo de outro nó, e o que se liga a eles', () => {
    expect(folderContents(c, 'layer/application/data')).toEqual({ title: 'Dados e ligações diretas', ids: ['d1', 'd3', 'd2'], around: true });
  });
  it('sistemas e camadas: só eles', () => {
    expect(folderContents(c, 'layer/application/systems')).toEqual({ title: 'Sistemas', ids: ['s', 't'], around: false });
    expect(folderContents(c, 'layer/application')).toEqual({ title: 'Aplicação', ids: ['s', 't', 'd1', 'd2', 'd3'].filter((id) => id !== 'd2'), around: false });
  });
  it('numa unidade: só o que é dela, na pasta da unidade ou com a unidade escolhida', () => {
    const data = { title: 'Dados de U1 e ligações diretas', ids: ['d1'], around: true };
    expect(folderContents(c, 'units/u1/data')).toEqual(data);
    expect(folderContents(c, 'layer/application/data', 'u1')).toEqual(data);
  });
  it('usa de outras unidades: os usados e quem os usa na unidade', () => {
    expect(folderContents(c, 'units/u1/uses')).toEqual({ title: 'U1: usa de outras unidades', ids: ['d3', 't'], around: true, near: 'u1' });
    expect(folderContents(c, 'units/u1/uses/u2')?.title).toBe('U1: usa de U2');
  });
  it('o que não é pasta não tem conteúdo', () => {
    expect(folderContents(c, 'units/u1')).toBeNull();
    expect(folderContents(c, 'layer/nada')).toBeNull();
  });
});
