import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShellModes as Shell } from './ShellModes';

function setWidth(w: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
}
type CardState = { pinned: boolean; selection: string | null; notice?: boolean };
const Wrapped = (p: { presenting?: boolean; card?: CardState; canHideRight?: () => boolean; askEnabled?: boolean }) => (
  <Shell leftContent={{ chat: <p>conversa</p>, views: <p>visões</p>, tree: <p>árvore</p> }} rightContent={<p>detalhes</p>} card={p.card ?? { pinned: false, selection: 'x' }} presenting={p.presenting} canHideRight={p.canHideRight} askEnabled={p.askEnabled}>
    <p>centro</p>
  </Shell>
);
/** As abas à mostra na lateral esquerda (a da árvore fica montada, escondida). */
const visibleTabs = () => ['conversa', 'visões', 'árvore'].filter((t) => { const el = screen.queryByText(t); return !!el && !el.closest('[hidden]'); });
function resize(w: number) {
  act(() => { setWidth(w); window.dispatchEvent(new Event('resize')); });
}

describe('Shell', () => {
  it('placeholder com LLM', () => {
    render(<Wrapped askEnabled />);
    expect(screen.getByLabelText('Buscar').getAttribute('placeholder')).toBe('Buscar elemento ou perguntar… (Ctrl+K)');
  });

  it('placeholder sem LLM', () => {
    render(<Wrapped askEnabled={false} />);
    expect(screen.getByLabelText('Buscar').getAttribute('placeholder')).toBe('Buscar elemento pelo nome (Ctrl+K)');
  });

  it('o status é uma região só, que fica montada e só muda de texto; digitar na busca não mexe nele', async () => {
    const ui = (p: Partial<ComponentProps<typeof Shell>>) => (
      <Shell leftContent={{ chat: null, views: null, tree: null }} rightContent={null} card={{ pinned: false, selection: null }} onSearch={() => {}} {...p}><p>centro</p></Shell>
    );
    const { rerender } = render(ui({ status: '' }));
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(region.textContent ?? ''));
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    await userEvent.type(screen.getByLabelText('Buscar'), 'pix');
    expect(seen).toEqual([]);
    rerender(ui({ status: '', progress: { label: 'Panorama', onCancel: () => {} } }));
    expect(region.textContent).toBe('Carregando “Panorama”…');
    rerender(ui({ status: 'não deu' }));
    expect(region.textContent).toBe('não deu');
    expect(screen.getByRole('status')).toBe(region);
    watch.disconnect();
  });

  it('os botões da faixa dizem se a aba deles está aberta', async () => {
    setWidth(1600);
    render(<Wrapped />);
    const open = () => ['Conversa e histórico', 'Visões', 'Árvore da arquitetura'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-expanded'));
    expect(open()).toEqual(['false', 'false', 'true']);
    await userEvent.click(screen.getByRole('button', { name: 'Visões' }));
    expect(open()).toEqual(['false', 'true', 'false']);
    await userEvent.click(screen.getByRole('button', { name: 'Visões' }));
    expect(open()).toEqual(['false', 'false', 'false']);
  });

  it('Ctrl+B fecha e abre a esquerda; Ctrl+Alt+B a direita', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    expect(screen.getByTestId('side-left')).toBeTruthy();
    expect(screen.getByTestId('side-right')).toBeTruthy();
    await u.keyboard('{Control>}b{/Control}');
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(screen.getByTestId('side-right')).toBeTruthy();
    await u.keyboard('{Control>}b{/Control}');
    expect(screen.getByTestId('side-left')).toBeTruthy();
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.queryByTestId('side-right')).toBeNull();
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.getByTestId('side-right')).toBeTruthy();
  });

  it('atalho re-despachado no window (vindo do iframe) alterna a lateral', () => {
    setWidth(1600);
    render(<Wrapped />);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: '∫', ctrlKey: true })); });
    expect(screen.queryByTestId('side-left')).toBeNull();
  });

  it('com innerWidth 1000 na montagem, a esquerda começa fechada e o cartão fixado flutua', () => {
    setWidth(1000);
    const { rerender } = render(<Wrapped card={{ pinned: true, selection: 'x' }} />);
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    rerender(<Wrapped card={{ pinned: true, selection: null }} />);
    expect(screen.queryByTestId('side-right')).toBeNull();
  });

  it('flutua por padrão', () => {
    setWidth(1600);
    const { rerender } = render(<Wrapped card={{ pinned: false, selection: 'x' }} />);
    const card = screen.getByTestId('side-right');
    expect(card.dataset.mode).toBe('floating');
    expect(card.classList.contains('float')).toBe(true);
    rerender(<Wrapped card={{ pinned: false, selection: null }} />);
    expect(screen.queryByTestId('side-right')).toBeNull();
  });

  it('fixado mostra coluna mesmo sem seleção', () => {
    setWidth(1600);
    render(<Wrapped card={{ pinned: true, selection: null }} />);
    const card = screen.getByTestId('side-right');
    expect(card.dataset.mode).toBe('pinned');
    expect(card.classList.contains('float')).toBe(false);
  });

  it('atalho esconde sem depender da seleção', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    const { unmount } = render(<Wrapped card={{ pinned: false, selection: 'x' }} />);
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.queryByTestId('side-right')).toBeNull();
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.getByTestId('side-right')).toBeTruthy();
    unmount();
    render(<Wrapped card={{ pinned: true, selection: null }} canHideRight={() => false} />);
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.getByTestId('side-right')).toBeTruthy();
  });

  it('nova seleção mostra de novo', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    const { rerender } = render(<Wrapped card={{ pinned: false, selection: 'x' }} />);
    await u.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    expect(screen.queryByTestId('side-right')).toBeNull();
    rerender(<Wrapped card={{ pinned: false, selection: 'y' }} />);
    expect(screen.getByTestId('side-right')).toBeTruthy();
  });

  it('janela estreita', () => {
    setWidth(1600);
    localStorage.setItem('archlens-card-pinned', 'true');
    const { rerender } = render(<Wrapped card={{ pinned: true, selection: 'x' }} />);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    expect(screen.getByTestId('side-left')).toBeTruthy();
    resize(1000);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(localStorage.getItem('archlens-card-pinned')).toBe('true');
    // fixado na escolha, mas flutuando pela largura: sem seleção nem aviso, o convite não fica sobre o diagrama
    rerender(<Wrapped card={{ pinned: true, selection: null }} />);
    expect(screen.queryByTestId('side-right')).toBeNull();
    rerender(<Wrapped card={{ pinned: true, selection: null, notice: true }} />);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    rerender(<Wrapped card={{ pinned: true, selection: null }} />);
    resize(1600);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    expect(screen.getByTestId('side-left')).toBeTruthy();
    expect(localStorage.getItem('archlens-card-pinned')).toBe('true');
  });

  it('fixado só fica fixado com 760 px de diagrama ao lado; senão flutua', async () => {
    const u = userEvent.setup();
    // trilho 44 + lateral 300 + cartão 360 + 760 de diagrama = 1464
    setWidth(1463);
    render(<Wrapped card={{ pinned: true, selection: 'x' }} />);
    expect(screen.getByTestId('side-left')).toBeTruthy();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    resize(1464);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    resize(1280);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    // fechar a lateral esquerda devolve espaço: 1280 - 44 - 360 = 876
    await u.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    // sem lateral, o limite é 1164
    resize(1163);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
  });

  it('fixado mas flutuando pela largura: o convite sozinho não aparece', () => {
    setWidth(1280);
    render(<Wrapped card={{ pinned: true, selection: null }} />);
    expect(screen.getByTestId('side-left')).toBeTruthy();
    expect(screen.queryByTestId('side-right')).toBeNull();
  });

  it('fixar, soltar e cruzar a largura não remontam o cartão (o texto digitado fica)', () => {
    setWidth(1600);
    const W = (q: { pinned: boolean }) => (
      <Shell leftContent={{ chat: null, views: null, tree: null }} rightContent={<input aria-label="campo" />} card={{ pinned: q.pinned, selection: 'x' }}><p>centro</p></Shell>
    );
    const { rerender } = render(<W pinned={false} />);
    const field = screen.getByLabelText('campo') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'digitado' } });
    rerender(<W pinned />);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    expect(screen.getByLabelText('campo')).toBe(field);
    resize(1000);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
    resize(1600);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('pinned');
    rerender(<W pinned={false} />);
    expect(screen.getByLabelText('campo')).toBe(field);
    expect(field.value).toBe('digitado');
  });

  it('aviso sem seleção mostra o cartão', () => {
    setWidth(1600);
    render(<Wrapped card={{ pinned: false, selection: null, notice: true }} />);
    expect(screen.getByTestId('side-right').dataset.mode).toBe('floating');
  });

  it('janela estreita com a esquerda fechada: ao alargar continua fechada', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    await u.keyboard('{Control>}b{/Control}');
    expect(screen.queryByTestId('side-left')).toBeNull();
    resize(1000);
    resize(1400);
    expect(screen.queryByTestId('side-left')).toBeNull();
  });

  it('sem trilho direito', () => {
    setWidth(1600);
    render(<Wrapped />);
    expect(screen.queryByRole('button', { name: 'Detalhes' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Painel direito' })).toBeNull();
  });

  it('clicar no ícone ativo da faixa recolhe o lado', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    await u.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(screen.queryByTestId('side-left')).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Conversa e histórico' }));
    expect(within(screen.getByTestId('side-left')).getByText('conversa')).toBeTruthy();
  });

  it('a faixa tem Árvore, Visões e Conversa, cada uma com a sua aba', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    const rail = screen.getByRole('navigation', { name: 'Painel esquerdo' });
    const names = ['Árvore da arquitetura', 'Visões', 'Conversa e histórico'];
    expect(within(rail).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(names);
    for (const [name, text] of [[names[2], 'conversa'], [names[1], 'visões'], [names[0], 'árvore']]) {
      await u.click(within(rail).getByRole('button', { name }));
      expect(visibleTabs()).toEqual([text]);
      expect(within(rail).getAllByRole('button').filter((b) => b.className === 'on').map((b) => b.getAttribute('aria-label'))).toEqual([name]);
    }
  });

  it('sem preferência guardada, abre a Árvore; com valor desconhecido também', () => {
    setWidth(1600);
    render(<Wrapped />).unmount();
    localStorage.setItem('archlens-left', 'gaveta');
    localStorage.setItem('archlens-left-last', 'gaveta');
    render(<Wrapped />);
    expect(visibleTabs()).toEqual(['árvore']);
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    expect(screen.queryByTestId('side-left')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    expect(visibleTabs()).toEqual(['árvore']);
  });

  it('a preferência guardada vale, inclusive a de lateral fechada; Ctrl+B reabre a última aba', () => {
    setWidth(1600);
    localStorage.setItem('archlens-left', 'views');
    const { unmount } = render(<Wrapped />);
    expect(visibleTabs()).toEqual(['visões']);
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    unmount();
    render(<Wrapped />);
    expect(screen.queryByTestId('side-left')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    expect(visibleTabs()).toEqual(['visões']);
  });

  it('chatRequest, viewsRequest e treeRequest abrem a aba pedida, mesmo com a lateral fechada', () => {
    setWidth(1600);
    localStorage.setItem('archlens-left', 'null');
    const W = (q: { chatRequest?: number; viewsRequest?: number; treeRequest?: number }) => (
      <Shell leftContent={{ chat: <p>conversa</p>, views: <p>visões</p>, tree: <p>árvore</p> }} rightContent={null} card={{ pinned: false, selection: null }} {...q}><p>centro</p></Shell>
    );
    const { rerender } = render(<W />);
    expect(screen.queryByTestId('side-left')).toBeNull();
    rerender(<W treeRequest={1} />);
    expect(visibleTabs()).toEqual(['árvore']);
    rerender(<W treeRequest={1} viewsRequest={1} />);
    expect(visibleTabs()).toEqual(['visões']);
    rerender(<W treeRequest={2} viewsRequest={1} />);
    expect(visibleTabs()).toEqual(['árvore']);
    rerender(<W treeRequest={2} viewsRequest={1} chatRequest={1} />);
    expect(visibleTabs()).toEqual(['conversa']);
  });

  it('a árvore não é remontada ao trocar de aba, fechar a lateral ou apresentar', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    const { rerender } = render(<Wrapped />);
    const tree = screen.getByText('árvore');
    await u.click(screen.getByRole('button', { name: 'Visões' }));
    await u.click(screen.getByRole('button', { name: 'Visões' }));
    rerender(<Wrapped presenting />);
    rerender(<Wrapped />);
    await u.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(screen.getByText('árvore')).toBe(tree);
    expect(visibleTabs()).toEqual(['árvore']);
  });

  it('presenting esconde laterais, faixas e barra do topo', () => {
    setWidth(1600);
    render(<Wrapped presenting />);
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(screen.queryByTestId('topbar')).toBeNull();
    expect(screen.getByText('centro')).toBeTruthy();
  });

  it('progress mostra a barra, o status e Cancelar', async () => {
    setWidth(1600);
    let canceled = 0;
    const { rerender } = render(
      <Shell leftContent={{ chat: null, views: null, tree: null }} rightContent={null} card={{ pinned: false, selection: null }} status="Base · Inicial" progress={{ label: 'Contexto: Loja', onCancel: () => { canceled++; } }}><p>centro</p></Shell>,
    );
    expect(screen.getByRole('progressbar', { name: 'Carregando' })).toBeTruthy();
    expect(document.querySelector('.status')!.textContent).toBe('Carregando “Contexto: Loja”…');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(canceled).toBe(1);
    rerender(<Shell leftContent={{ chat: null, views: null, tree: null }} rightContent={null} card={{ pinned: false, selection: null }} status="Base · Inicial" progress={null}><p>centro</p></Shell>);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
    expect(document.querySelector('.status')!.textContent).toBe('Base · Inicial');
  });

  it('a barra de cima não tem Agrupar tudo', () => {
    setWidth(1600);
    render(<Wrapped />);
    expect(screen.queryByRole('button', { name: /grupar tudo/ })).toBeNull();
  });

  it('botão de tema troca data-theme e grava archlens-gui-theme (não o tema do diagrama)', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    const before = document.documentElement.dataset.theme;
    expect(before === 'light' || before === 'dark').toBe(true);
    const btn = screen.getByRole('button', { name: `Tema da interface: ${before === 'dark' ? 'escuro' : 'claro'}` });
    expect(btn.getAttribute('title')).not.toMatch(/barra do diagrama/);
    await u.click(btn);
    const after = document.documentElement.dataset.theme;
    expect(after).toBe(before === 'light' ? 'dark' : 'light');
    expect(localStorage.getItem('archlens-gui-theme')).toBe(after);
    expect(localStorage.getItem('archlens-theme')).toBeNull();
    expect(screen.getByRole('button', { name: `Tema da interface: ${after === 'dark' ? 'escuro' : 'claro'}` })).toBeTruthy();
  });
});

describe('Shell, Início', () => {
  it('é o primeiro da faixa, diz quando está ativo e não mexe na lateral', async () => {
    setWidth(1600);
    let went = 0;
    const W = (p: { active: boolean }) => (
      <Shell leftContent={{ chat: <p>conversa</p>, views: <p>visões</p>, tree: <p>árvore</p> }} rightContent={null} card={{ pinned: false, selection: null }} home={{ active: p.active, onHome: () => { went++; } }}><p>centro</p></Shell>
    );
    const { rerender } = render(<W active />);
    const rail = screen.getByRole('navigation', { name: 'Painel esquerdo' });
    expect([...rail.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Início', 'Árvore da arquitetura', 'Visões', 'Conversa e histórico']);
    const home = screen.getByRole('button', { name: 'Início' });
    expect(home.getAttribute('aria-current')).toBe('page');
    await userEvent.click(home);
    expect(went).toBe(1);
    expect(visibleTabs()).toEqual(['árvore']);
    rerender(<W active={false} />);
    expect(home.getAttribute('aria-current')).toBeNull();
  });
});

describe('Shell, modo Planejar', () => {
  const W = (p: { planEnabled?: boolean; mode?: 'browse' | 'plan' }) => (
    <Shell leftContent={{ chat: <p>conversa</p>, views: <p>visões</p>, tree: <p>árvore</p> }} rightContent={<p>detalhes</p>} card={{ pinned: true, selection: 'x' }} planEnabled={p.planEnabled} mode={p.mode} onMode={() => {}}>
      <p>centro</p>
    </Shell>
  );

  it('Navegar | Planejar aparece só com o planejamento ligado', () => {
    setWidth(1600);
    const r = render(<W />);
    expect(screen.queryByRole('button', { name: 'Planejar' })).toBeNull();
    r.unmount();
    render(<W planEnabled />);
    expect(screen.getByRole('button', { name: 'Navegar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Planejar' })).toBeTruthy();
  });

  it('no modo Planejar some o painel lateral e fica só o centro', () => {
    setWidth(1600);
    render(<W planEnabled mode="plan" />);
    expect(screen.queryByTestId('side-left')).toBeNull();
    expect(screen.queryByTestId('side-right')).toBeNull();
    expect(screen.getByText('centro')).toBeTruthy();
  });

  it('barra do topo mostra a marca do archlens antes do nome', () => {
    setWidth(1600);
    render(<Wrapped />);
    const mark = screen.getByTestId('topbar').querySelector('svg[data-mark="archlens"]')!;
    expect(mark).toBeTruthy();
    expect(mark.nextElementSibling?.textContent).toBe('archlens');
  });

  const brand = { name: 'Acme', logo: '/api/brand/logo', logoDark: '/api/brand/logo-dark' };
  const WithBrand = (p: { theme: 'light' | 'dark'; brand?: typeof brand }) => (
    <Shell leftContent={{ chat: <p>c</p>, views: <p>v</p>, tree: <p>t</p> }} rightContent={<p>d</p>} card={{ pinned: false, selection: null }} theme={p.theme} brand={p.brand}><p>centro</p></Shell>
  );

  it('com brand mostra o logo da empresa, o traço e archlens discreto', () => {
    setWidth(1600);
    render(<WithBrand theme="light" brand={brand} />);
    const bar = screen.getByTestId('topbar');
    const img = bar.querySelector('img.brand-logo') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/brand/logo');
    expect(img.alt).toBe('Acme');
    expect(bar.querySelector('.brand-sep')).toBeTruthy();
    expect(bar.querySelector('.brand-product')?.textContent).toBe('archlens');
    expect(bar.querySelector('svg[data-mark="archlens"]')).toBeNull();
  });

  it('no tema escuro usa logoDark', () => {
    setWidth(1600);
    const { rerender } = render(<WithBrand theme="dark" brand={brand} />);
    expect(screen.getByTestId('topbar').querySelector('img.brand-logo')?.getAttribute('src')).toBe('/api/brand/logo-dark');
    rerender(<WithBrand theme="dark" brand={{ logo: '/api/brand/logo' } as typeof brand} />);
    expect(screen.getByTestId('topbar').querySelector('img.brand-logo')?.getAttribute('src')).toBe('/api/brand/logo');
    expect(screen.getByTestId('topbar').querySelector('img.brand-logo')?.getAttribute('alt')).toBe('Logo da empresa');
  });

  it('logo que não carrega volta à marca do archlens', () => {
    setWidth(1600);
    render(<WithBrand theme="light" brand={brand} />);
    const bar = screen.getByTestId('topbar');
    fireEvent.error(bar.querySelector('img.brand-logo')!);
    expect(bar.querySelector('img.brand-logo')).toBeNull();
    expect(bar.querySelector('svg[data-mark="archlens"]')).toBeTruthy();
    expect(bar.querySelector('b')?.textContent).toBe('archlens');
  });

  it('sem brand mostra a marca do archlens', () => {
    setWidth(1600);
    render(<WithBrand theme="light" />);
    const bar = screen.getByTestId('topbar');
    expect(bar.querySelector('img.brand-logo')).toBeNull();
    expect(bar.querySelector('svg[data-mark="archlens"]')).toBeTruthy();
  });
});
