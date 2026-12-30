import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Shell } from './Shell';

function setWidth(w: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
}
type Props = ComponentProps<typeof Shell>;
const sides: Props['leftContent'] = { tree: <p>árvore</p>, views: <p>visões</p>, history: <p>passos</p> };
const Wrapped = (p: Partial<Props>) => <Shell leftContent={sides} rightContent={<p>coluna</p>} onToggleRight={() => {}} {...p}><p>centro</p></Shell>;
const left = () => screen.queryByTestId('side-left');
/** As abas à mostra na lateral esquerda (a da árvore fica montada, escondida). */
const visibleTabs = () => ['passos', 'visões', 'árvore'].filter((t) => { const el = screen.queryByText(t); return !!el && !el.closest('[hidden]'); });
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
      <Shell leftContent={sides} rightContent={null} onToggleRight={() => {}} onSearch={() => {}} {...p}><p>centro</p></Shell>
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
    const open = () => ['Histórico', 'Visões', 'Árvore da arquitetura'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-expanded'));
    expect(open()).toEqual(['false', 'false', 'true']);
    await userEvent.click(screen.getByRole('button', { name: 'Visões' }));
    expect(open()).toEqual(['false', 'true', 'false']);
    await userEvent.click(screen.getByRole('button', { name: 'Visões' }));
    expect(open()).toEqual(['false', 'false', 'false']);
  });

  it('Ctrl+B a esquerda, Ctrl+Alt+B e Ctrl+Shift+B a direita, Ctrl+K a busca', () => {
    setWidth(1600);
    const right = vi.fn();
    render(<Wrapped onToggleRight={right} onSearch={() => {}} />);
    const press = (code: string, more = {}) => fireEvent.keyDown(window, { code, ctrlKey: true, ...more });
    press('KeyB');
    expect(left()).toBeNull();
    press('KeyB');
    expect(left()).toBeTruthy();
    expect(right).not.toHaveBeenCalled();
    press('KeyB', { altKey: true });
    press('KeyB', { shiftKey: true });
    expect(right).toHaveBeenCalledTimes(2);
    press('KeyK');
    expect(document.activeElement).toBe(screen.getByLabelText('Buscar'));
  });

  it('não há seletor de modo; o que vem da direita e do centro é mostrado', () => {
    setWidth(1600);
    render(<Wrapped />);
    expect(screen.queryByRole('group', { name: 'Modo' })).toBeNull();
    expect(screen.getByText('coluna')).toBeTruthy();
    expect(screen.getByText('centro')).toBeTruthy();
  });

  it('clicar no ícone ativo da faixa recolhe o lado; em outro, troca', async () => {
    setWidth(1600);
    render(<Wrapped />);
    await userEvent.click(screen.getByRole('button', { name: 'Árvore da arquitetura' }));
    expect(left()).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Histórico' }));
    expect(visibleTabs()).toEqual(['passos']);
  });

  it('janela estreita na montagem: a esquerda começa fechada, sem mudar o que ficou guardado', () => {
    setWidth(1000);
    render(<Wrapped />);
    expect(left()).toBeNull();
    resize(1600);
    expect(visibleTabs()).toEqual(['árvore']);
  });

  it('a aba guardada chat vale como Árvore', () => {
    setWidth(1600);
    localStorage.setItem('archlens-left', '"chat"');
    localStorage.setItem('archlens-left-last', '"chat"');
    render(<Wrapped />);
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
    expect(left()).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
    expect(visibleTabs()).toEqual(['visões']);
  });

  it('viewsRequest e treeRequest abrem a aba pedida, mesmo com a lateral fechada', () => {
    setWidth(1600);
    localStorage.setItem('archlens-left', 'null');
    const { rerender } = render(<Wrapped />);
    expect(left()).toBeNull();
    rerender(<Wrapped treeRequest={1} />);
    expect(visibleTabs()).toEqual(['árvore']);
    rerender(<Wrapped treeRequest={1} viewsRequest={1} />);
    expect(visibleTabs()).toEqual(['visões']);
    rerender(<Wrapped treeRequest={2} viewsRequest={1} />);
    expect(visibleTabs()).toEqual(['árvore']);
  });

  it('atalho re-despachado no window (vindo do iframe) alterna a lateral', () => {
    setWidth(1600);
    render(<Wrapped />);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: '∫', ctrlKey: true })); });
    expect(screen.queryByTestId('side-left')).toBeNull();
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

  it('a faixa tem Árvore, Visões e Histórico, cada uma com a sua aba', async () => {
    setWidth(1600);
    const u = userEvent.setup();
    render(<Wrapped />);
    const rail = screen.getByRole('navigation', { name: 'Painel esquerdo' });
    const names = ['Árvore da arquitetura', 'Visões', 'Histórico'];
    expect(within(rail).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(names);
    for (const [name, text] of [[names[2], 'passos'], [names[1], 'visões'], [names[0], 'árvore']]) {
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
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByTestId('topbar')).toBeNull();
    expect(screen.getByText('centro')).toBeTruthy();
  });

  it('progress mostra a barra, o status e Cancelar', async () => {
    setWidth(1600);
    let canceled = 0;
    const { rerender } = render(
      <Shell leftContent={sides} rightContent={null} onToggleRight={() => {}} status="Base · Inicial" progress={{ label: 'Contexto: Loja', onCancel: () => { canceled++; } }}><p>centro</p></Shell>,
    );
    expect(screen.getByRole('progressbar', { name: 'Carregando' })).toBeTruthy();
    expect(document.querySelector('.status')!.textContent).toBe('Carregando “Contexto: Loja”…');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(canceled).toBe(1);
    rerender(<Shell leftContent={sides} rightContent={null} onToggleRight={() => {}} status="Base · Inicial" progress={null}><p>centro</p></Shell>);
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
      <Shell leftContent={sides} rightContent={null} onToggleRight={() => {}} home={{ active: p.active, onHome: () => { went++; } }}><p>centro</p></Shell>
    );
    const { rerender } = render(<W active />);
    const rail = screen.getByRole('navigation', { name: 'Painel esquerdo' });
    expect([...rail.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Início', 'Árvore da arquitetura', 'Visões', 'Histórico']);
    const home = screen.getByRole('button', { name: 'Início' });
    expect(home.getAttribute('aria-current')).toBe('page');
    await userEvent.click(home);
    expect(went).toBe(1);
    expect(visibleTabs()).toEqual(['árvore']);
    rerender(<W active={false} />);
    expect(home.getAttribute('aria-current')).toBeNull();
  });
});

describe('Shell, marca', () => {
  it('barra do topo mostra a marca do archlens antes do nome', () => {
    setWidth(1600);
    render(<Wrapped />);
    const mark = screen.getByTestId('topbar').querySelector('svg[data-mark="archlens"]')!;
    expect(mark).toBeTruthy();
    expect(mark.nextElementSibling?.textContent).toBe('archlens');
  });

  const brand = { name: 'Acme', logo: '/api/brand/logo', logoDark: '/api/brand/logo-dark' };
  const WithBrand = (p: { theme: 'light' | 'dark'; brand?: typeof brand }) => (
    <Shell leftContent={sides} rightContent={null} onToggleRight={() => {}} theme={p.theme} brand={p.brand}><p>centro</p></Shell>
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
