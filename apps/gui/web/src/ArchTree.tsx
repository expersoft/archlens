// A aba Árvore: filtro, seletor de unidade, "o que cruza" e a árvore (padrão `tree` da ARIA). Só as linhas à vista
// vão para o DOM; o que é a árvore está em `tree.ts`.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import type { Catalog, FindHit } from './api';
import { buildTree, filterElements, INITIAL_OPEN, openTo, visibleRows, type Row } from './tree';
import { numberText, typeHint } from './labels';
import { MARK_CLASS, markedName } from './mark';
import { NewRow } from './edit/NewRow';
import { NotCreated } from './edit/NotCreated';
import { RowMenu } from './edit/RowMenu';
import { useRowCreate, type Line, type TreeEdit } from './edit/useRowCreate';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, MoreIcon, PlusIcon } from './icons';

export interface ArchTreeProps {
  catalog: Catalog;
  selected: string | null;
  /** Cada incremento de `n` abre e mostra a pasta `key`. */
  reveal?: { key: string; n: number };
  /** Devolver false recusa a seleção (um editor com texto não confirmado): o clique duplo não abre o gráfico. */
  onSelect: (id: string) => boolean | void;
  onOpen: (id: string) => void;
  /** Dois cliques ou Enter numa pasta: o diagrama do que há nela. `unit`: a unidade escolhida na árvore. */
  onOpenFolder: (key: string, unit: string | null) => void;
  /** F2 or Delete on an element. */
  onEdit?: (id: string, key: string) => void;
  /** Creates and edits by the rows; without it the tree only shows. */
  edit?: TreeEdit;
  onCross: (units: string[]) => void;
  /** As unidades marcadas mudaram. */
  onMarks?: () => void;
  /** Resposta do último cruzamento sem resultado. */
  crossNote?: string | null;
  /** O que a busca do topo achou, quando é mais de um. */
  hits?: FindHit[];
  onHit?: (id: string) => void;
  onClearHits?: () => void;
}

/** A altura de cada linha; a mesma de `.at-row` em styles.css. */
const ROW = 28;
/** Linhas a mais desenhadas acima e abaixo das que se veem. */
const SPARE = 8;
/** Sem medida (antes de desenhar, ou escondida), a altura que se supõe. */
const HEIGHT = 600;

/** A linha da chave; se ela sumiu (pasta fechada), a pasta mais próxima que a contém; senão, a primeira. */
function indexAt(rows: Row[], key: string | null) {
  for (let k = key ?? ''; k; k = k.slice(0, Math.max(0, k.lastIndexOf('/')))) {
    const i = rows.findIndex((r) => r.key === k);
    if (i >= 0) return i;
  }
  return 0;
}

/** Outra base é outra árvore: o que estava aberto, marcado e filtrado começa de novo. */
export function ArchTree(props: ArchTreeProps) {
  // fica fora da árvore que se recria: um `reveal` já atendido não vale de novo na base nova
  const revealed = useRef<number>();
  const { hits, onHit, onClearHits } = props;
  return (
    <>
      {!!hits?.length && (
        <div className="hits-box">
          <ul className="hits" aria-label="Resultados da busca">
            {hits.map((h) => (
              <li key={h.id}><button type="button" data-change={h.change && MARK_CLASS[h.change]} aria-label={markedName(h.name, h.change, typeHint(h))} onClick={() => onHit?.(h.id)}><span className="at-label">{h.name}</span><span className="t">{typeHint(h)}</span><Sign change={h.change} /></button></li>
            ))}
          </ul>
          <button type="button" className="icon" aria-label="Fechar os resultados da busca" title="Fechar os resultados" onClick={onClearHits}><CloseIcon size={14} /></button>
        </div>
      )}
      <Tree key={props.catalog.id} {...props} revealed={revealed} />
    </>
  );
}

/** O sinal do que o rascunho faz; quem não o vê o ouve no nome. */
const Sign = ({ change }: Pick<Row, 'change'>) => (change ? <span className="at-mark" aria-hidden="true">{change}</span> : null);

function Tree({ catalog, selected, reveal, onSelect, onOpen, onOpenFolder, onEdit, edit, onCross, onMarks, crossNote, revealed }: ArchTreeProps & { revealed: MutableRefObject<number | undefined> }) {
  const [open, setOpen] = useState(() => new Set(INITIAL_OPEN));
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState('');
  // a árvore e a lista filtrada guardam cada uma a sua linha ativa: ao limpar o filtro, a árvore volta como estava
  const [treeKey, setTreeKey] = useState<string | null>(null);
  const [listKey, setListKey] = useState<string | null>(null);
  const [view, setView] = useState({ top: 0, height: HEIGHT });
  /** Pedido de rolar até a linha ativa: um objeto novo a cada pedido. */
  const [jump, setJump] = useState<{ to: 'top' | 'nearest' } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** A linha do primeiro clique: o duplo só abre o gráfico se cair nela. */
  const clicked = useRef<string | null>(null);
  const prefix = useId();

  // montar a árvore custa caro numa base grande: só quando muda a base ou a unidade
  const bare = !!edit && !catalog.elements.length;
  const full = useMemo(() => buildTree(catalog, null, { scaffold: bare }), [catalog, bare]);
  const units = useMemo(() => full.find((n) => n.key === 'units')?.children ?? [], [full]);
  const unit = units.some((u) => u.id === chosen) ? chosen : '';
  const nodes = useMemo(() => (unit ? buildTree(catalog, unit) : full), [catalog, unit, full]);
  const q = filter.trim();
  const found = useMemo(() => (q ? filterElements(catalog, q, unit) : null), [catalog, q, unit]);
  const create = useRowCreate(edit, catalog, unit, (at) => {
    setOpen((o) => new Set([...o, ...openTo(at)]));
    setTreeKey(at);
    setNaming({});
  });
  /** Asked for the row of creation: it comes into sight, with the focus. */
  const [naming, setNaming] = useState<object | null>(null);
  const placed = create.place(nodes);
  const shown = useMemo(() => visibleRows(placed, open), [placed, open]);
  const rows = found ? found.rows : shown;
  const activeKey = found ? listKey : treeKey;
  const setActive = found ? setListKey : setTreeKey;
  const at = indexAt(rows, activeKey);
  const activeRow = rows[at];
  const { lines, height: total } = create.lines(rows, ROW, !found);
  const lineAt = lines.find((l) => 'row' in l && l.i === at);
  const newLine = lines.find((l) => 'making' in l);
  // na ordem da árvore; unidade que sumiu ou foi aposentada não conta
  const crossing = units.filter((u) => u.status !== 'retired' && marked.has(u.id as string)).map((u) => u.id as string);

  const measure = useCallback(() => {
    const el = box.current;
    if (el) setView({ top: el.scrollTop, height: el.clientHeight || HEIGHT });
  }, []);
  const listed = rows.length > 0;
  /** Por que não há nenhuma linha. */
  const why = listed ? null : found ? 'Nenhum elemento com esse nome.' : unit ? 'Nenhum elemento nesta unidade.' : 'Esta base ainda não tem elementos.';
  // a janela, a lateral ou a aba mudam a altura sem rolagem
  useEffect(() => {
    measure();
    if (!listed || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box.current as HTMLDivElement);
    return () => observer.disconnect();
  }, [listed, measure]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: só um pedido novo rola; a rolagem pela mão não volta à ativa
  useLayoutEffect(() => {
    const el = box.current;
    if (!jump || !el) return;
    const height = el.clientHeight || HEIGHT;
    const y = lineAt?.top ?? 0;
    const top = jump.to === 'top' ? y : Math.min(y, Math.max(view.top, y + ROW - height));
    el.scrollTop = top;
    setView({ top, height });
  }, [jump]);

  // the row of creation: into sight when it opens, and in the same place of the screen when what is above it changes
  const newTop = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a request, or another place of the row, scrolls
  useLayoutEffect(() => {
    const el = box.current, before = newTop.current;
    newTop.current = newLine?.top ?? null;
    if (!el || !newLine || (!naming && before === newLine.top)) return;
    const height = el.clientHeight || HEIGHT, y = newLine.top;
    // with its folder above it, when it opens
    const top = naming || before === null ? Math.min(Math.max(0, y - ROW), Math.max(view.top, y + newLine.height - height)) : Math.max(0, el.scrollTop + y - before);
    el.scrollTop = top;
    setView({ top, height });
    if (naming) { el.querySelector<HTMLInputElement>('.at-new input')?.focus({ preventScroll: true }); setNaming(null); }
  }, [naming, newLine?.top]);

  // depois do efeito de rolagem: o pedido só é atendido com as linhas novas
  // biome-ignore lint/correctness/useExhaustiveDependencies: só um `n` novo abre de novo, mesmo que o objeto mude
  useLayoutEffect(() => {
    if (!reveal || revealed.current === reveal.n) return;
    revealed.current = reveal.n;
    setFilter('');
    setChosen('');
    setOpen((o) => new Set([...o, ...openTo(reveal.key)]));
    setTreeKey(reveal.key);
    setJump({ to: 'top' });
  }, [reveal?.n]);

  const toggle = (row: Row) => {
    setActive(row.key);
    if (!row.expandable) return;
    setOpen((o) => {
      const next = new Set(o);
      if (!next.delete(row.key)) next.add(row.key);
      return next;
    });
  };
  /** O diagrama da pasta, que fica aberta: o primeiro clique do duplo pode tê-la fechado. */
  const openFolder = (row: Row) => {
    setActive(row.key);
    setOpen((o) => (o.has(row.key) ? o : new Set([...o, row.key])));
    onOpenFolder(row.key, unit || null);
  };
  const mark = (id: string) => {
    setMarked((m) => {
      const next = new Set(m);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    onMarks?.();
  };
  /** Um clique: a pasta abre ou fecha; o resto é selecionado. False quando a seleção foi recusada. */
  const pick = (row: Row) => {
    setActive(row.key);
    if (row.id) return onSelect(row.id) !== false;
    toggle(row);
    return true;
  };
  const move = (i: number) => {
    setActive(rows[Math.max(0, Math.min(rows.length - 1, i))].key);
  };

  const below = (key: string) => { const b = document.getElementById(`${prefix}${key}`)?.getBoundingClientRect(); return { x: (b?.left ?? 0) + 24, y: b?.bottom ?? 0 }; };
  const createIn = (row: Row) => { setActive(row.key); create.begin(create.createAt(row), row.label, row.key, below(row.key)); };
  const moreOf = (row: Row) => {
    const items = row.id && edit ? edit.menu(row.id) : [];
    if (items.length) { setActive(row.key); create.openMenu({ at: below(row.key), title: row.label, items }); }
  };
  /** The focus goes back to the tree, at the row it left. */
  const back = (key?: string) => { if (key) setActive(key); box.current?.focus({ preventScroll: true }); };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.target !== ev.currentTarget) return; // of the row of creation
    if (edit && activeRow && (ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey))) { ev.preventDefault(); moreOf(activeRow); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey || !activeRow) return;
    const row = activeRow;
    switch (ev.key) {
      case 'ArrowDown': move(at + 1); break;
      case 'ArrowUp': move(at - 1); break;
      case 'Home': move(0); break;
      case 'End': move(rows.length - 1); break;
      case 'ArrowRight':
        if (row.open) move(at + 1);
        else if (row.expandable) toggle(row);
        break;
      case 'ArrowLeft': {
        if (row.open) { toggle(row); break; }
        // ao pai: a linha de nível menor mais próxima acima
        let up = at - 1;
        while (up >= 0 && rows[up].level >= row.level) up--;
        if (up >= 0) move(up);
        break;
      }
      case 'Enter':
        if (!row.id) { openFolder(row); break; }
        setActive(row.key);
        onOpen(row.id);
        break;
      case ' ':
        pick(row);
        if (row.kind === 'unit' && row.status !== 'retired') mark(row.id as string);
        break;
      case 'Insert':
      case '+':
        if (!edit || found) return;
        ev.preventDefault();
        createIn(row);
        return; // it scrolls by itself
      case 'F2':
      case 'Delete':
      case 'c':
      case 'C':
        if (!row.id || !onEdit) return;
        onEdit(row.id, ev.key);
        break;
      default: return;
    }
    setJump({ to: 'nearest' }); // toda tecla mostra a linha em que agiu, mesmo a que não a troca
    ev.preventDefault();
  };

  // as linhas à vista, mais a folga, a ativa (que o aria-activedescendant aponta) e a de criação (que guarda o texto)
  const top = Math.min(view.top, Math.max(0, total - view.height));
  const drawn = lines.filter((l) => l === lineAt || l === newLine || (l.top + l.height > top - SPARE * ROW && l.top < top + view.height + SPARE * ROW));

  const drawLine = (l: Line) => {
    if ('row' in l) return treeRow(l.i, l.top);
    const style = { top: l.top, paddingLeft: 4 + (l.level - 1) * 14 };
    if ('wait' in l) return <div key={`wait/${l.id}`} role="treeitem" tabIndex={-1} aria-level={l.level} aria-disabled="true" className="at-wait" style={style}><span className="at-label">{l.wait}</span></div>;
    return create.making && edit && (
      <div key={`new/${create.making.offer.at}`} role="treeitem" tabIndex={-1} aria-level={l.level} aria-label="Novo" className="at-new" style={style}>
        <NewRow
          queue={edit.queue} offer={create.making.offer} catalog={catalog} palette={edit.palette} waiting={edit.waiting} start={create.text.current} startType={create.kind.current}
          onText={create.write} onType={(n) => { create.kind.current = n; }} onClose={() => { back(create.making?.from); create.stop(); }}
        />
      </div>
    );
  };

  const act = (row: Row, name: string, icon: ReactNode, run: (row: Row) => void) => (
    <button type="button" tabIndex={-1} aria-label={name} title={name} onMouseDown={(ev) => { ev.preventDefault(); box.current?.focus({ preventScroll: true }); }} onClick={(ev) => { ev.stopPropagation(); clicked.current = null; run(row); }}>{icon}</button>
  );
  const treeRow = (i: number, y: number) => {
    const row = rows[i];
    const retired = row.status === 'retired';
    const tag = [retired && (row.kind === 'unit' ? 'aposentada' : 'aposentado'), row.tag].filter(Boolean).join(', ');
    // no nome e na etiqueta, e não na linha, para o leitor de tela não a ler duas vezes
    const title = row.kind === 'folder' ? `${row.label}: dois cliques abrem o diagrama` : tag ? `${row.label} (${tag})` : row.label;
    const markable = row.kind === 'unit' && !retired;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado é tratado na árvore (aria-activedescendant)
      // biome-ignore lint/a11y/useFocusableInteractive: o foco fica na árvore, não em cada linha
      <div
        key={row.key}
        id={`${prefix}${row.key}`}
        role="treeitem"
        data-link-id={row.id && row.kind !== 'unit' ? row.id : undefined}
        data-change={row.change && MARK_CLASS[row.change]}
        aria-label={markedName(row.label, row.change, tag)}
        className={['at-row', i === at && 'active', row.id && row.id === selected && 'sel'].filter(Boolean).join(' ')}
        style={{ top: y, paddingLeft: 4 + (row.level - 1) * 14 }}
        aria-level={row.level}
        aria-setsize={row.setSize}
        aria-posinset={row.posInSet}
        aria-expanded={row.expandable ? row.open : undefined}
        aria-selected={!!row.id && row.id === selected}
        aria-checked={markable ? marked.has(row.id as string) : undefined}
        // with a finger the gesture scrolls the tree
        onPointerDown={(ev) => { if (row.id && row.kind !== 'unit' && ev.pointerType === 'mouse' && !create.making && !(ev.target as Element).closest('button,input')) edit?.onPull?.(row.id, ev); }}
        // o segundo clique de um duplo não repete o primeiro
        onClick={(ev) => {
          if (ev.detail > 1) return;
          clicked.current = pick(row) ? row.key : null;
        }}
        onDoubleClick={() => { if (clicked.current !== row.key) return; if (row.id) onOpen(row.id); else openFolder(row); }}
      >
        <span
          className="at-tg"
          aria-hidden="true"
          onClick={(ev) => { if (!row.expandable) return; ev.stopPropagation(); clicked.current = null; toggle(row); }}
          onDoubleClick={(ev) => { if (row.expandable) ev.stopPropagation(); }}
        >
          {row.expandable && (row.open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />)}
        </span>
        {row.kind === 'unit' && (
          // para o leitor de tela, quem diz se está marcada é o aria-checked da linha
          <input
            type="checkbox"
            tabIndex={-1}
            aria-hidden="true"
            title={`Marcar ${row.label}`}
            checked={markable && marked.has(row.id as string)}
            disabled={retired}
            onChange={() => { setActive(row.key); mark(row.id as string); }}
            // o foco fica na árvore
            onMouseDown={(ev) => { ev.preventDefault(); box.current?.focus(); }}
            onClick={(ev) => { ev.stopPropagation(); clicked.current = null; }}
            onDoubleClick={(ev) => ev.stopPropagation()}
          />
        )}
        <span className="at-label" title={title}>{row.label}</span>
        {row.count !== undefined && <>{' '}<span className="at-n">{numberText(row.count)}</span></>}
        {tag && <>{' '}<span className="at-tag" title={title}>{tag}</span></>}
        <Sign change={row.change} />
        {edit && <span className="at-acts" onDoubleClick={(ev) => ev.stopPropagation()}>
          {!found && create.createAt(row) && act(row, `Novo em ${row.label}`, <PlusIcon size={14} />, createIn)}
          {row.id && edit.menu(row.id).length > 0 && act(row, `Mais ações de ${row.label}`, <MoreIcon size={14} />, moreOf)}
        </span>}
      </div>
    );
  };

  return (
    <div className="arch-tree">
      <input
        type="search"
        className="xfilter"
        aria-label="Filtrar a árvore"
        placeholder="Filtrar a árvore"
        value={filter}
        onChange={(ev) => { setFilter(ev.target.value); setListKey(null); setJump({ to: 'nearest' }); }}
      />
      {units.length > 0 && (
        <select className="at-unit" aria-label="Unidade" value={unit} onChange={(ev) => { setChosen(ev.target.value); if (create.making) create.stop('Você trocou a unidade.'); setListKey(null); setJump({ to: 'nearest' }); }}>
          <option value="">Todas as unidades</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
      )}
      {crossing.length > 1 && (
        <button type="button" className="at-cross" onClick={() => onCross(crossing)}>Ver o que cruza ({crossing.length} unidades)</button>
      )}
      {/* sempre montada: o leitor de tela só anuncia o texto que muda numa região que já existe */}
      <p className="at-note" role="status">{[crossNote, create.note, why].filter(Boolean).map((text) => <span key={text}>{text}</span>)}</p>
      {listed && (
        <div
          ref={box}
          className="at-tree"
          role="tree"
          aria-label="Árvore da arquitetura"
          tabIndex={0}
          aria-activedescendant={`${prefix}${activeRow.key}`}
          onKeyDown={onKeyDown}
          onScroll={measure}
        >
          <div role="presentation" className="at-rows" style={{ height: total }}>{drawn.map(drawLine)}</div>
        </div>
      )}
      {edit && !found && create.missing(placed).length > 0 && (
        <button
          type="button" className="linkish at-more" aria-haspopup="menu"
          onClick={(ev) => {
            const { left, bottom } = ev.currentTarget.getBoundingClientRect(), at = { x: left, y: bottom };
            create.openMenu({ at, title: 'Criar em', items: create.missing(placed).map((row) => ({ label: row.label, run: () => create.begin(create.createAt(row), row.label, row.key, at) })) });
          }}
        >Outros lugares</button>
      )}
      {edit && <NotCreated queue={edit.queue} catalog={catalog} onOpen={(id) => { onSelect(id); }} />}
      {create.menu && <RowMenu {...create.menu} onClose={() => { back(); create.closeMenu(); }} />}
      {!!found?.rest && <p className="at-note">Mais {numberText(found.rest)} {found.rest === 1 ? 'elemento' : 'elementos'}</p>}
    </div>
  );
}
