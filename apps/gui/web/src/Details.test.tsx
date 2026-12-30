import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getDoc: vi.fn() }));

import { Details, type DetailsProps } from './Details';
import { getDoc, type Action, type Card, type ViewEdge, type ViewNode } from './api';

const card: Card = {
  element: { id: 'tele.api', name: 'API de Agendamento', type: 'application-component', kind: 'container', typeLabel: 'Application Component', c4Label: 'Container', status: 'active', technology: 'REST', description: 'Agenda', aliases: ['api'] },
  parent: { id: 'tele', name: 'Plataforma de Teleconsulta', type: 'application-component' },
  children: [{ id: 'tele.api.x', name: 'Filho X', type: 'application-component' }],
  outgoing: {}, incoming: {}, properties: {},
  sources: [{ kind: 'doc', ref: 'adr-1', excerpt: 'trecho citado' }],
  rounds: [{ id: 'r1', date: '2026-01-01', summary: 'primeira', how: ['scan'] }],
};
const node: ViewNode = { name: 'API de Agendamento', typeLabel: 'Application Component', c4Label: 'Container', layer: 'application', technology: 'REST', role: 'supporter', distance: 1 };
const edges: ViewEdge[] = [
  { id: 'e1', from: 'tele.api', to: 'tele.app', type: 'serving', technology: 'REST', help: { sentence: 'Sentença vinda do viewData, serve App do Paciente.' } },
  { id: 'e2', from: 'x', to: 'y', type: 'serving', help: { sentence: 'Alheia ao nó.' } },
];
const props = { nodeId: 'tele.api', onPick: () => {}, onSelectInView: () => {}, onGlossary: () => {} };

describe('Details', () => {
  beforeEach(() => { vi.mocked(getDoc).mockReset(); vi.mocked(getDoc).mockResolvedValue({ text: 'Texto do nó' }); });

  it('mostra Nesta visão e Na base, a frase da relação e o chip de tecnologia', async () => {
    render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} />);
    expect(screen.getByText('Nesta visão')).toBeTruthy();
    expect(screen.getByText('Na base')).toBeTruthy();
    expect(screen.getByText(edges[0].help!.sentence!)).toBeTruthy();
    expect(screen.queryByText('Alheia ao nó.')).toBeNull();
    expect(screen.getAllByText('REST').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /Fontes e rodadas/ }));
    expect(screen.getByText(/“trecho citado”/)).toBeTruthy();
    expect(screen.getByText('scan')).toBeTruthy();
  });

  it('cada relação tem o seu botão, ao lado do que a segue: a linha da visão ou, sem ela, os dois', async () => {
    const onLine = vi.fn(), onSelectInView = vi.fn();
    const edits = { wait: undefined, onOpen: () => {} } as unknown as DetailsProps['edits'];
    const { rerender } = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} onLine={onLine} onSelectInView={onSelectInView} />);
    const see = () => screen.getByRole('button', { name: /^Ver a ligação: / });
    see().focus();
    await userEvent.keyboard('{Enter}');
    expect(onLine).toHaveBeenLastCalledWith({ edge: 'e1' });
    expect(onSelectInView).not.toHaveBeenCalled();
    const far: Card = { ...card, incoming: { serving: [{ id: 'z', name: 'Z', sentence: 'Z serve API.' }] } };
    rerender(<Details {...props} card={far} viewNode={null} inView={false} viewEdges={[]} onLine={onLine} edits={edits} />);
    await userEvent.click(see());
    expect(onLine).toHaveBeenLastCalledWith({ between: ['z', 'tele.api'], sentence: 'Z serve API.' });
    rerender(<Details {...props} card={far} viewNode={null} inView={false} viewEdges={[]} onLine={onLine} />);
    expect(screen.queryByRole('button', { name: /^Ver a ligação: / })).toBeNull();
  });

  it('a rodada diz quem a gravou; a sem autor não ganha elemento nenhum', async () => {
    const rounds = [{ id: 'r1', date: '2026-01-01', summary: 'primeira', how: [] }, { id: 'r2', date: '2026-01-02', summary: 'segunda', how: [], author: 'Ana Souza' }];
    render(<Details {...props} card={{ ...card, rounds }} viewNode={node} inView viewEdges={edges} />);
    await userEvent.click(screen.getByRole('button', { name: /Fontes e rodadas/ }));
    const [first, second] = ['primeira', 'segunda'].map((t) => screen.getByText(new RegExp(t)).closest('li')!);
    expect(second.textContent).toBe('2026-01-02 segunda por Ana Souza');
    expect(first.innerHTML).toBe('<b>2026-01-01</b> primeira');
  });

  it('clicar no pai chama onPick; clicar na relação seleciona o outro nó; glossário', async () => {
    const onPick = vi.fn(); const onSel = vi.fn(); const onGl = vi.fn();
    render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} onPick={onPick} onSelectInView={onSel} onGlossary={onGl} />);
    await userEvent.click(screen.getByRole('button', { name: /Na base/ }));
    await userEvent.click(screen.getByText('Plataforma de Teleconsulta'));
    expect(onPick).toHaveBeenCalledWith('tele');
    await userEvent.click(screen.getByText(edges[0].help!.sentence!));
    expect(onSel).toHaveBeenCalledWith('tele.app');
    await userEvent.click(screen.getByText('Como ler as relações?'));
    expect(onGl).toHaveBeenCalled();
  });

  it('pelo teclado, relações, pai e filhos são botões: Enter e Espaço fazem o mesmo que o clique', async () => {
    const onPick = vi.fn(); const onSel = vi.fn();
    const { rerender } = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} onPick={onPick} onSelectInView={onSel} />);
    await userEvent.click(screen.getByRole('button', { name: /Na base/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Filhos/ }));
    screen.getByRole('button', { name: `${edges[0].help!.sentence} REST` }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onSel.mock.calls).toEqual([['tele.app']]);
    screen.getByRole('button', { name: 'Plataforma de Teleconsulta' }).focus();
    await userEvent.keyboard(' ');
    screen.getByRole('button', { name: 'Filho X' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onPick.mock.calls).toEqual([['tele'], ['tele.api.x']]);
    const out = { serving: [{ id: 'z', name: 'Z', sentence: 'API serve Z.', technology: 'gRPC' }] };
    rerender(<Details {...props} card={{ ...card, outgoing: out }} viewNode={null} inView={false} viewEdges={[]} onPick={onPick} />);
    screen.getByRole('button', { name: 'API serve Z. gRPC' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenLastCalledWith('z');
  });

  it('seguir uma relação leva o foco ao título do novo elemento; seleção vinda de fora não puxa o foco', async () => {
    const at = (id: string) => <><input aria-label="fora" /><Details {...props} nodeId={id} card={null} viewNode={{ ...node, name: id }} inView viewEdges={edges} /></>;
    const { rerender } = render(at('tele.api'));
    rerender(at('x'));
    expect(document.activeElement).toBe(document.body);
    rerender(at('tele.api'));
    screen.getByRole('button', { name: /serve App do Paciente/ }).focus();
    await userEvent.keyboard('{Enter}');
    rerender(at('tele.app'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'tele.app' }));
    // recusada (editor aberto): a seleção não mudou; a próxima, vinda de outro lugar, deixa o foco onde está
    await userEvent.click(screen.getByRole('button', { name: /serve App do Paciente/ }));
    screen.getByLabelText('fora').focus();
    rerender(at('tele.api'));
    expect(document.activeElement).toBe(screen.getByLabelText('fora'));
  });

  it('sem viewNode não mostra Nesta visão', () => {
    render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} />);
    expect(screen.queryByText('Nesta visão')).toBeNull();
    expect(screen.getByText('API de Agendamento')).toBeTruthy();
  });

  it('Camada em pt-BR e a linha de tipo com rótulos, não identificadores', () => {
    const { unmount } = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} />);
    expect(screen.getByText('Aplicação')).toBeTruthy();
    expect(screen.queryByText('application')).toBeNull();
    unmount();
    const { container } = render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} />);
    const type = container.querySelector('header .np-type')!;
    expect(type.textContent).toBe('Componente de aplicação, contêiner no C4');
    expect(container.querySelector('.np-chip')).toBeNull();
    expect(screen.queryByText(/application-component/)).toBeNull();
  });

  it('relações de saída e de entrada iguais não repetem a chave', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = { id: 'tele.app', name: 'App', sentence: 'mesma' };
    render(<Details {...props} card={{ ...card, outgoing: { serving: [r] }, incoming: { serving: [r] } }} viewNode={null} inView={false} viewEdges={[]} />);
    expect(screen.getAllByText('mesma')).toHaveLength(2);
    expect(err.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    err.mockRestore();
  });

  it('mostra as propriedades do cartão; sem propriedades não há cartão', () => {
    const withProps: Card = { ...card, properties: { squad: 'Checkout', canais: ['web', 'app'] } };
    const { unmount } = render(<Details {...props} card={withProps} viewNode={null} inView={false} viewEdges={edges} />);
    expect(screen.getByText('Propriedades')).toBeTruthy();
    expect(screen.getByText('squad')).toBeTruthy();
    expect(screen.getByText('Checkout')).toBeTruthy();
    expect(screen.getByText('web, app')).toBeTruthy();
    unmount();
    render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} />);
    expect(screen.queryByText('Propriedades')).toBeNull();
  });

  it('cabeçalho usa a cor da camada', () => {
    const { container, unmount } = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} />);
    const head = container.querySelector('.np-head') as HTMLElement;
    expect(head.style.background).toContain('var(--app)');
    expect(head.style.borderBottom).toContain('var(--app-s)');
    unmount();
    const c2 = render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} layer="strategy" />);
    expect((c2.container.querySelector('.np-head') as HTMLElement).style.background).toContain('var(--str)');
  });

  it('cartões na ordem da spec', () => {
    const full: Card = { ...card, properties: { a: '1' }, outgoing: { serving: [{ id: 'x', name: 'X', sentence: 's' }] } };
    const { container } = render(<Details {...props} card={full} viewNode={node} inView viewEdges={edges} base="b" docsEnabled />);
    const titles = [...container.querySelectorAll('.np-title')].map((t) => t.textContent);
    expect(titles).toEqual(['Propriedades', 'Documentação', 'Nesta visão', 'Relações na visão', 'Na base', 'Filhos', 'Fontes e rodadas']);
    const c2 = render(<Details {...props} card={full} viewNode={null} inView={false} viewEdges={edges} base="b" docsEnabled />);
    expect([...c2.container.querySelectorAll('.np-title')].map((t) => t.textContent))
      .toEqual(['Propriedades', 'Documentação', 'Relações', 'Na base', 'Filhos', 'Fontes e rodadas']);
  });

  it('lista com 14 relações mostra 5 e "Mostrar mais 9"', async () => {
    const many: ViewEdge[] = Array.from({ length: 14 }, (_, i) => ({ id: `m${i}`, from: 'tele.api', to: `o${i}`, type: 'serving', help: { sentence: `rel ${i}` } }));
    render(<Details {...props} card={card} viewNode={node} inView viewEdges={many} />);
    expect(screen.getAllByText(/^rel \d+$/)).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar mais 9' }));
    expect(screen.getAllByText(/^rel \d+$/)).toHaveLength(14);
  });

  it('cartão recolhido continua recolhido ao trocar de nó', async () => {
    const view = { card, viewNode: node, viewEdges: edges, inView: true };
    const { rerender } = render(<Details {...props} {...view} />);
    expect(screen.getByText(edges[0].help!.sentence!)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Relações na visão/ }));
    expect(screen.queryByText(edges[0].help!.sentence!)).toBeNull();
    rerender(<Details {...props} {...view} nodeId="outro" />);
    expect(screen.queryByText(edges[0].help!.sentence!)).toBeNull();
    expect(screen.getByRole('button', { name: /Relações na visão/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('dois cartões recolhidos continuam recolhidos ao trocar de nó', async () => {
    const withProps: Card = { ...card, properties: { squad: 'Checkout' } };
    const view = { card: withProps, viewNode: node, viewEdges: edges, inView: true };
    const { rerender } = render(<Details {...props} {...view} />);
    await userEvent.click(screen.getByRole('button', { name: /Propriedades/ }));
    await userEvent.click(screen.getByRole('button', { name: /Nesta visão/ }));
    rerender(<Details {...props} {...view} nodeId="outro" />);
    expect(screen.getByRole('button', { name: /Propriedades/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: /Nesta visão/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('base JSON: o cartão Documentação diz por que não há texto; antes de o elemento chegar, não diz nada', () => {
    const view = { viewNode: null, inView: false, viewEdges: edges, base: 'b' };
    const { rerender } = render(<Details {...props} {...view} card={null} docsEnabled={false} />);
    expect(screen.queryByText('Documentação')).toBeNull();
    rerender(<Details {...props} {...view} card={card} docsEnabled={false} />);
    expect(screen.getByRole('button', { name: 'Documentação' })).toBeTruthy();
    expect(screen.getByText('Esta base não guarda documentação. Só as bases em Markdown ou gbrain guardam.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Editar/ })).toBeNull();
    expect(getDoc).not.toHaveBeenCalled();
    rerender(<Details {...props} {...view} card={card} />);
    expect(screen.queryByText('Documentação')).toBeNull();
  });

  it('documentação só é buscada com o cartão aberto', async () => {
    localStorage.setItem('archlens-node-card:doc', 'false');
    render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} base="b" docsEnabled />);
    expect(getDoc).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Documentação/ }));
    expect(await screen.findByText('Texto do nó')).toBeTruthy();
    expect(getDoc).toHaveBeenCalledWith('b', 'tele.api');
  });

  it('o cartão da documentação acompanha a troca de nó', async () => {
    const view = { card, viewNode: null, viewEdges: edges, inView: false, base: 'b', docsEnabled: true };
    const { rerender } = render(<Details {...props} {...view} />);
    await screen.findByText('Texto do nó');
    rerender(<Details {...props} {...view} nodeId="outro" card={null} />);
    expect(getDoc).toHaveBeenLastCalledWith('b', 'outro');
  });

  it('slots trocam o conteúdo de Propriedades e Documentação; actions vão ao título', () => {
    render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} base="b" docsEnabled
      slots={{ properties: <div>editor de props</div>, doc: <div>editor de doc</div> }}
      actions={{ doc: <button type="button">Editar</button> }} />);
    expect(screen.getByText('editor de props')).toBeTruthy();
    expect(screen.getByText('editor de doc')).toBeTruthy();
    expect(getDoc).not.toHaveBeenCalled();
    const docCard = screen.getByText('editor de doc').closest('.np-card') as HTMLElement;
    expect(within(docCard).getByRole('button', { name: 'Editar' })).toBeTruthy();
  });

  it('fora da visão', () => {
    const { container, unmount } = render(<Details {...props} card={card} viewNode={null} inView={false} viewEdges={edges} />);
    expect(screen.getByText('Não aparece nesta visão')).toBeTruthy();
    expect(screen.queryByText('Nesta visão')).toBeNull();
    expect(container.querySelector('header h2')?.textContent).toBe('API de Agendamento');
    unmount();
    render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} />);
    expect(screen.queryByText('Não aparece nesta visão')).toBeNull();
  });

  it('sem nodeId mostra o convite', () => {
    render(<Details {...props} nodeId={null} card={null} viewNode={null} inView={false} viewEdges={[]} />);
    expect(screen.getByText('Clique num elemento do diagrama para ver o que ele é e com quem se relaciona.')).toBeTruthy();
  });

  it('invite={false} sem nodeId não mostra o convite', () => {
    render(<Details {...props} nodeId={null} card={null} viewNode={null} inView={false} viewEdges={[]} invite={false} headerActions={<button type="button">Fechar o cartão</button>} />);
    expect(screen.queryByText('Clique num elemento do diagrama para ver o que ele é e com quem se relaciona.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fechar o cartão' })).toBeTruthy();
  });

  it('headerActions aparecem dentro do header', () => {
    const { container } = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges}
      headerActions={<button type="button">Fechar o cartão</button>} />);
    const header = container.querySelector('header') as HTMLElement;
    expect(within(header).getByRole('button', { name: 'Fechar o cartão' })).toBeTruthy();
  });

  describe('Gráficos', () => {
    const contexto = { label: 'Contexto (C4)', spec: { level: 'context' }, main: true as const };
    const camadas = { label: 'Ver em ArchiMate (camadas)', spec: { viewpoint: 'layered' } };
    const todos = { label: 'Todos (3)', spec: { traverse: 'supporters' } };
    const dados = { label: 'Dados (1)', spec: { types: ['data-object'] } };
    const matriz = { label: 'Matriz de dependência', spec: { viewpoint: 'impact' }, matrix: true };
    const depende = { label: 'Do que depende (3)', sub: [todos, dados] };
    const section = (container: HTMLElement) => container.querySelector('[data-card="charts"]') as HTMLElement;
    const names = (container: HTMLElement) => [...section(container).querySelectorAll('.np-card-b button')].map((b) => b.textContent);
    const show = (actions: Action[], onOpen: (a: Action) => void = () => {}, extra: Partial<DetailsProps> = {}) =>
      render(<Details {...props} card={{ ...card, properties: { dono: 'time' } }} viewNode={null} viewEdges={[]} charts={{ actions, onOpen }} {...extra} />);

    beforeEach(() => localStorage.clear());

    it('é a primeira seção, com o principal primeiro e destacado; escolher chama onOpen com a ação', async () => {
      const onOpen = vi.fn();
      const { container } = show([camadas, contexto, matriz], onOpen);
      expect(container.querySelector('.np-cards > section')!.getAttribute('data-card')).toBe('charts');
      expect(within(section(container)).getByText('Gráficos')).toBeTruthy();
      expect(names(container)).toEqual(['Contexto (C4)', 'Ver em ArchiMate (camadas)', 'Matriz de dependência']);
      const first = screen.getByRole('button', { name: 'Contexto (C4)' });
      expect(first.classList.contains('main')).toBe(true);
      expect(screen.getByRole('button', { name: 'Matriz de dependência' }).classList.contains('main')).toBe(false);
      await userEvent.click(first);
      expect(onOpen).toHaveBeenCalledWith(contexto);
      await userEvent.click(screen.getByRole('button', { name: 'Matriz de dependência' }));
      expect(onOpen).toHaveBeenLastCalledWith(matriz);
    });

    it('uma ação com sub mostra as dela no lugar (aria-expanded) sem chamar onOpen', async () => {
      const onOpen = vi.fn();
      const { container } = show([contexto, depende], onOpen);
      const group = screen.getByRole('button', { name: 'Do que depende (3)' });
      expect(group.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('button', { name: 'Dados (1)' })).toBeNull();
      await userEvent.click(group);
      expect(group.getAttribute('aria-expanded')).toBe('true');
      expect(onOpen).not.toHaveBeenCalled();
      expect(names(container)).toEqual(['Contexto (C4)', 'Do que depende (3)', 'Todos (3)', 'Dados (1)']);
      await userEvent.click(screen.getByRole('button', { name: 'Dados (1)' }));
      expect(onOpen).toHaveBeenCalledWith(dados);
      await userEvent.click(group);
      expect(screen.queryByRole('button', { name: 'Dados (1)' })).toBeNull();
    });

    it('principal dentro de um sub: vem primeiro, abre direto, e o grupo fica para as outras', async () => {
      const onOpen = vi.fn();
      const main = { ...todos, main: true as const };
      const { container } = show([camadas, { ...depende, sub: [main, dados] }], onOpen);
      expect(names(container)).toEqual(['Do que depende: todos (3)', 'Ver em ArchiMate (camadas)', 'Do que depende (3)']);
      const first = screen.getByRole('button', { name: 'Do que depende: todos (3)' });
      expect(first.classList.contains('main')).toBe(true);
      await userEvent.click(first);
      expect(onOpen).toHaveBeenCalledWith(main);
      await userEvent.click(screen.getByRole('button', { name: 'Do que depende (3)' }));
      expect(names(container)).toEqual(['Do que depende: todos (3)', 'Ver em ArchiMate (camadas)', 'Do que depende (3)', 'Dados (1)']);
    });

    it('grupo que só tinha o principal não aparece; ação sem visão fica desabilitada', () => {
      const { container } = show([{ label: 'Quem depende (1)', sub: [{ label: 'Todos (1)', spec: {}, main: true }] }, { label: 'Sem visão' }]);
      expect(names(container)).toEqual(['Quem depende: todos (1)', 'Sem visão']);
      expect((screen.getByRole('button', { name: 'Sem visão' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('o grupo aberto fecha ao trocar de elemento', async () => {
      const { rerender } = show([depende]);
      await userEvent.click(screen.getByRole('button', { name: 'Do que depende (3)' }));
      rerender(<Details {...props} nodeId="outro" card={null} viewNode={null} viewEdges={[]} charts={{ actions: [depende], onOpen: () => {} }} />);
      expect(screen.getByRole('button', { name: 'Do que depende (3)' }).getAttribute('aria-expanded')).toBe('false');
    });

    it('sem charts, sem ações ou sem elemento a seção não existe', () => {
      const semCharts = render(<Details {...props} card={card} viewNode={node} inView viewEdges={edges} />);
      expect(section(semCharts.container)).toBeNull();
      semCharts.unmount();
      const vazio = show([]);
      expect(section(vazio.container)).toBeNull();
      vazio.unmount();
      show([contexto], undefined, { nodeId: null });
      expect(screen.queryByText('Gráficos')).toBeNull();
    });
  });
});
