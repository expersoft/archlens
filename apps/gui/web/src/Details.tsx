import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Action, Card, RelRef, ViewEdge, ViewNode } from './api';
import { DocTab } from './DocTab';
import { lifeLabel } from './edit/life';
import type { LineAsk } from './edit/useLine';
import type { NodeAct } from './edit/NodeBar';
import { ChevronDownIcon, ChevronRightIcon, EditIcon, LinkIcon, MoreIcon, TrashIcon } from './icons';
import { LAYER_VAR, layerLabel, typeLine } from './labels';
import { mainChart } from './mainChart';
import { NodeCard } from './NodeCard';

export interface DetailsProps {
  card: Card | null;
  /** O nó na visão atual, ou null quando o elemento não está nela. */
  viewNode: ViewNode | null;
  /**
   * O elemento está na visão aberta: com false, o cartão diz "Não aparece nesta visão" no lugar das seções da visão.
   * Sem ele (na página inicial, sem visão aberta), nem as seções da visão nem o aviso.
   */
  inView?: boolean;
  /** Botões no cabeçalho colorido (o App põe o alfinete e o ×). */
  headerActions?: ReactNode;
  /** Sem seleção, mostra o convite (padrão); false quando o cartão só está aberto para um aviso. */
  invite?: boolean;
  viewEdges: ViewEdge[];
  nodeId: string | null;
  onPick: (id: string) => void;
  /** Seleciona na visão (e no diagrama) o outro nó de uma relação. */
  onSelectInView: (id: string) => void;
  onGlossary: () => void;
  base?: string | null;
  /** A base guarda documentação dos nós? Com `false`, o cartão Documentação diz que não; sem valor, ele não aparece. */
  docsEnabled?: boolean;
  /** Camada ArchiMate do nó, para a cor do cabeçalho; sem ela vem do nó na visão ou do cartão. */
  layer?: string;
  /** Quem pode editar troca o conteúdo dos cartões Propriedades e Documentação pelos editores. */
  slots?: { properties?: ReactNode; doc?: ReactNode };
  /** Botões na barra de título dos cartões editáveis ("Editar"). */
  actions?: { properties?: ReactNode; doc?: ReactNode };
  /** O cartão com um editor aberto: fica aberto e não recolhe (o texto não confirmado não some). */
  editing?: 'properties' | 'doc' | null;
  /** O que edita o próprio elemento: o lápis junto do nome, o ciclo de vida e a exclusão. */
  edits?: { wait?: string; /** Uma unidade não se liga. */ unit?: boolean; onOpen: (kind: NodeAct) => void };
  /** O cartão de edição aberto aqui, quando a visão não mostra o elemento. */
  editCard?: ReactNode;
  /** Abre o cartão de uma relação: de uma linha da visão ou, sem ela, de tudo o que liga os dois. */
  onLine?: (line: LineAsk) => void;
  /** Gráficos do elemento (as ações do menu do nó); mostra a seção "Gráficos". */
  charts?: { actions: Action[]; onOpen: (a: Action) => void };
}

const ROLES: Record<string, string> = {
  supporter: 'Suporte', dependent: 'Dependente', both: 'Suporte e dependente', anchor: 'Âncora',
};
const CAP = 5;

/** Lista que mostra 5 itens e "Mostrar mais N". */
function Capped({ items, empty }: { items: ReactNode[]; empty?: string }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return empty ? <p className="muted">{empty}</p> : null;
  const shown = all ? items : items.slice(0, CAP);
  return (
    <>
      <ul>{shown}</ul>
      {items.length > CAP && (
        <button type="button" className="linkish" onClick={() => setAll((v) => !v)}>
          {all ? 'Mostrar menos' : `Mostrar mais ${items.length - CAP}`}
        </button>
      )}
    </>
  );
}

interface ChartRow { action: Action; label: string; sub?: Action[] }

/** O principal vem primeiro; dentro de um grupo, sai de lá com um rótulo que se entende sozinho. */
function chartRows(actions: Action[]): ChartRow[] {
  const main = mainChart(actions);
  const rest = actions.flatMap((a): ChartRow[] => {
    if (a === main?.action) return [];
    const sub = a.sub?.filter((s) => s !== main?.action);
    return a === main?.group && !sub?.length ? [] : [{ action: a, label: a.label, sub }];
  });
  if (!main) return rest;
  const { action, group, name } = main;
  return [{ action, label: group ? `${name}: ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}` : name }, ...rest];
}

/** Um botão por ação; a que tem `sub` abre as dela ali mesmo. */
function Charts({ actions, onOpen }: NonNullable<DetailsProps['charts']>) {
  const [open, setOpen] = useState<string | null>(null);
  const row = ({ action, label, sub }: ChartRow) => (
    <li key={label}>
      {sub ? (
        <button type="button" className="np-chart" aria-expanded={open === label} onClick={() => setOpen(open === label ? null : label)}>
          {open === label ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          {label}
        </button>
      ) : (
        <button type="button" className={action.main ? 'np-chart main' : 'np-chart'} disabled={!action.spec && !action.matrix} onClick={() => onOpen(action)}>{label}</button>
      )}
      {sub && open === label && <ul>{sub.map((a) => row({ action: a, label: a.label, sub: a.sub }))}</ul>}
    </li>
  );
  return <ul className="np-charts">{chartRows(actions).map(row)}</ul>;
}

export const INVITE = 'Clique num elemento do diagrama para ver o que ele é e com quem se relaciona.';

export function Details({ card, viewNode: shownNode, inView, headerActions, invite = true, viewEdges, nodeId, onPick, onSelectInView, onGlossary, base, docsEnabled, layer, slots, actions, editing, charts, edits, editCard, onLine }: DetailsProps) {
  // Seguir uma relação troca o cartão, e o botão que tinha o foco some: o teclado continua no título do novo elemento.
  const title = useRef<HTMLHeadingElement>(null);
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (followed.current === nodeId && document.activeElement === document.body) title.current?.focus();
    followed.current = null;
  }, [nodeId]);
  const follow = (id: string, pick: (id: string) => void, text: ReactNode) => (
    <button type="button" className="go" onClick={() => { followed.current = id; pick(id); }}>{text}</button>
  );
  const see = (what: string, line: LineAsk) => onLine && <button type="button" className="np-line" aria-label={`Ver a ligação: ${what}`} title="Ver a ligação" onClick={() => onLine(line)}><MoreIcon size={14} /></button>;
  if (!nodeId) {
    return (
      <div className="dp">
        {headerActions && <header className="np-head np-head-empty"><div className="np-head-row"><span className="np-sp" /><div className="np-head-actions">{headerActions}</div></div></header>}
        {invite && <p className="muted np-invite">{INVITE}</p>}
      </div>
    );
  }
  const viewNode = inView ? shownNode : null;
  const e = card?.element;
  const rels = viewNode ? viewEdges.filter((x) => x.from === nodeId || x.to === nodeId) : [];
  const relList = (dir: 'out' | 'in', groups: Record<string, RelRef[]> | undefined) =>
    Object.entries(groups ?? {}).flatMap(([t, l]) => l.map((r, i) => (
      <li key={`${dir}:${t}:${r.id}:${i}`}>
        {follow(r.id, onPick, <>{r.sentence ?? `${t}: ${r.name}`}{r.technology && <> <span className="chip">{r.technology}</span></>}</>)}
        {edits && see(r.sentence ?? r.name, { between: dir === 'out' ? [nodeId, r.id] : [r.id, nodeId], sentence: r.sentence })}
      </li>
    )));
  const props = Object.entries(card?.properties ?? {});
  const baseRels = card && !viewNode ? [...relList('out', card.outgoing), ...relList('in', card.incoming)] : [];
  const showDoc = !!docsEnabled && !!base;
  const lv = LAYER_VAR[layer ?? viewNode?.layer ?? e?.layer ?? 'other'] ?? 'oth';
  const c4 = viewNode?.c4Label ?? e?.c4Label;
  const typeLabel = viewNode?.typeLabel ?? e?.typeLabel ?? e?.type;
  const status = e?.status ?? 'active';
  const description = viewNode?.description ?? e?.description;
  const relItems = rels.map((r) => {
    const other = r.from === nodeId ? r.to : r.from;
    return (
      <li key={r.id}>
        {follow(other, onSelectInView, <>{r.help?.sentence ?? `${r.type}: ${r.from} → ${r.to}`}{r.technology && <> <span className="chip">{r.technology}</span></>}</>)}
        {see(r.help?.sentence ?? r.type, { edge: r.id })}
      </li>
    );
  });

  return (
    <div className="dp">
      <header className="np-head" style={{ background: `var(--${lv})`, borderBottom: `1.5px solid var(--${lv}-s)` }}>
        <div className="np-head-row">
          <h2 ref={title} tabIndex={-1}>{viewNode?.name ?? e?.name ?? nodeId}</h2>
          {edits && <button type="button" className="np-pen" aria-label="Editar nome e descrição" title={edits.wait ?? 'Editar nome e descrição (F2)'} disabled={!!edits.wait} onClick={() => edits.onOpen('edit')}><EditIcon size={14} /></button>}
          {headerActions && <div className="np-head-actions">{headerActions}</div>}
        </div>
        {(c4 || typeLabel) && <div className="np-type">{typeLine({ typeLabel, c4Label: c4 })}</div>}
        {description && <p>{description}</p>}
        {edits && (
          <div className="np-edits">
            <button type="button" aria-label={`Ciclo de vida: ${lifeLabel(status)}`} title={edits.wait ?? 'Mudar o ciclo de vida'} disabled={!!edits.wait} onClick={() => edits.onOpen('life')}><span className={`dot ${status}`} aria-hidden="true" />{lifeLabel(status)}</button>
            {!edits.unit && <button type="button" title={edits.wait ?? 'Ligar a outro elemento (C)'} disabled={!!edits.wait} onClick={() => edits.onOpen('link')}><LinkIcon size={14} /> Ligar</button>}
            <button type="button" title={edits.wait ?? 'Excluir (Delete)'} disabled={!!edits.wait} onClick={() => edits.onOpen('remove')}><TrashIcon size={14} /> Excluir</button>
          </div>
        )}
      </header>
      {editCard}
      <div className="np-cards" key={nodeId}>
        {!!charts?.actions.length && (
          <NodeCard id="charts" title="Gráficos">
            <Charts {...charts} />
          </NodeCard>
        )}
        {(props.length > 0 || slots?.properties) && (
          <NodeCard id="properties" title="Propriedades" count={props.length} actions={actions?.properties} forceOpen={editing === 'properties'}>
            {slots?.properties ?? (
              <dl>{props.map(([k, v]) => (
                <Fragment key={k}><dt>{k}</dt><dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd></Fragment>
              ))}</dl>
            )}
          </NodeCard>
        )}
        {showDoc && (
          <NodeCard id="doc" title="Documentação" actions={actions?.doc} forceOpen={editing === 'doc'}>
            {slots?.doc ?? <DocTab base={base!} id={nodeId} max title={`Documentação · ${viewNode?.name ?? e?.name ?? nodeId}`} layer={layer ?? viewNode?.layer ?? e?.layer} labels={[c4, typeLabel && `ArchiMate ${typeLabel}`].filter((x): x is string => !!x)} />}
          </NodeCard>
        )}
        {docsEnabled === false && base && card && (
          <NodeCard id="doc" title="Documentação">
            <p className="muted">Esta base não guarda documentação. Só as bases em Markdown ou gbrain guardam.</p>
          </NodeCard>
        )}
        {inView === false && <p className="muted np-out">Não aparece nesta visão</p>}
        {viewNode && (
          <NodeCard id="in-view" title="Nesta visão">
            <dl>
              {viewNode.technology && <><dt>Tecnologia</dt><dd><span className="chip">{viewNode.technology}</span></dd></>}
              {viewNode.layer && <><dt>Camada</dt><dd>{layerLabel(viewNode.layer)}</dd></>}
              {viewNode.role && <><dt>Papel</dt><dd>{ROLES[viewNode.role] ?? viewNode.role}</dd></>}
              {viewNode.distance != null && <><dt>Distância</dt><dd>{viewNode.distance}</dd></>}
            </dl>
          </NodeCard>
        )}
        {viewNode && (
          <NodeCard id="view-rels" title="Relações na visão" count={relItems.length}>
            <Capped items={relItems} empty="Nenhuma relação na visão." />
            <button type="button" className="linkish" onClick={onGlossary}>Como ler as relações?</button>
          </NodeCard>
        )}
        {!viewNode && baseRels.length > 0 && (
          <NodeCard id="base-rels" title="Relações" count={baseRels.length}>
            <Capped items={baseRels} />
          </NodeCard>
        )}
        {card && e && (
          <NodeCard id="base" title="Na base" defaultOpen={false}>
            {!viewNode && e.technology && <p><span className="chip">{e.technology}</span></p>}
            <dl>
              {!!e.aliases?.length && <><dt>Apelidos</dt><dd>{e.aliases.join(', ')}</dd></>}
              {card.parent && <><dt>Pai</dt><dd>{follow(card.parent.id, onPick, card.parent.name)}</dd></>}
              <dt>Id</dt><dd><code>{e.id}</code></dd>
              {e.status && <><dt>Ciclo de vida</dt><dd>{lifeLabel(e.status)}</dd></>}
            </dl>
          </NodeCard>
        )}
        {card && card.children.length > 0 && (
          <NodeCard id="children" title="Filhos" count={card.children.length} defaultOpen={false}>
            <Capped items={card.children.map((c) => <li key={c.id}>{follow(c.id, onPick, c.name)}</li>)} />
          </NodeCard>
        )}
        {card && (!!card.sources?.length || !!card.rounds?.length) && (
          <NodeCard id="sources" title="Fontes e rodadas" count={(card.sources?.length ?? 0) + (card.rounds?.length ?? 0)} defaultOpen={false}>
            {!!card.sources?.length && (
              <><h3>Fontes</h3><ul>{card.sources.map((s, i) => (
                <li key={i}>{s.kind ?? ''}{s.ref ? `: ${s.ref}` : ''}{s.excerpt && <> <span className="muted">“{s.excerpt}”</span></>}</li>
              ))}</ul></>
            )}
            {!!card.rounds?.length && (
              <><h3>Rodadas</h3><ul>{card.rounds.map((r, i) => (
                <li key={i}><b>{r.date ?? r.id ?? ''}</b> {r.summary ?? ''}{r.author && <> <span className="muted">por {r.author}</span></>}{(r.how ?? []).map((h) => <span className="chip" key={h}>{h}</span>)}</li>
              ))}</ul></>
            )}
          </NodeCard>
        )}
      </div>
    </div>
  );
}
