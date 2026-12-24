// A página inicial: as portas para entender a base (pergunta, panorama e unidades, nós, visões). Não pede diagrama.
import { forwardRef, useMemo, useState, type ReactNode, type Ref } from 'react';
import type { Catalog, ViewSpec } from './api';
import { pickInitialView } from './pick';
import { numberText } from './labels';
import { buildTree, doors } from './tree';

export interface HomeProps {
  catalog: Catalog;
  askEnabled: boolean;
  /** Há passos no histórico: o último aberto. */
  back?: { title: string; onBack: () => void };
  onAsk: (q: string) => void;
  onSearch: (q: string) => void;
  onOpenView: (spec: ViewSpec, title: string) => void;
  onOpenUnit: (id: string) => void;
  /** Abre a aba Árvore na pasta. */
  onFolder: (key: string) => void;
  onAllViews: () => void;
}

const MAX_UNITS = 8;
const MAX_VIEWS = 6;
const list = new Intl.ListFormat('pt-BR', { type: 'conjunction' });

/** "5 unidades, 5 ofertas e 17 sistemas", sem o que for zero. */
function totalsOf({ elements }: Catalog) {
  let units = 0;
  let offers = 0;
  let systems = 0;
  for (const e of elements) {
    if (e.type === 'grouping') units++;
    else if (e.type === 'product' || e.type === 'contract') offers++;
    if (e.kind === 'softwareSystem') systems++;
  }
  const count = (n: number, one: string, many: string) => (n ? [`${numberText(n)} ${n === 1 ? one : many}`] : []);
  return list.format([...count(units, 'unidade', 'unidades'), ...count(offers, 'oferta', 'ofertas'), ...count(systems, 'sistema', 'sistemas')]);
}

/** O que a página mostra do catálogo; numa base grande, custa: só quando ele muda. */
function contentOf(catalog: Catalog) {
  const initial = pickInitialView(catalog.views);
  // numa unidade vazia ou aposentada não há o que abrir: ela só conta no total e aparece na árvore
  const closed = new Set(catalog.elements.filter((e) => e.type === 'grouping' && (e.empty || e.status === 'retired')).map((e) => e.id));
  const units = (buildTree(catalog).find((n) => n.key === 'units')?.children ?? []).filter((u) => !closed.has(u.id as string));
  return {
    totals: totalsOf(catalog),
    panorama: initial?.spec.level === 'landscape' ? initial : undefined,
    units,
    folders: doors(catalog),
    views: [...catalog.views.filter((v) => v.saved), ...catalog.views.filter((v) => !v.saved)].slice(0, MAX_VIEWS),
  };
}

function Column({ title, note, more, children }: { title: string; note: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <p>{note}</p>
      <ul className="home-list">{children}</ul>
      {more}
    </section>
  );
}

/** A referência é a do título, que recebe o foco quando o que o tinha some da tela. */
export const Home = forwardRef<HTMLElement, HomeProps>(function Home({ catalog, askEnabled, back, onAsk, onSearch, onOpenView, onOpenUnit, onFolder, onAllViews }, title) {
  const [text, setText] = useState('');
  const { totals, panorama, units, folders, views } = useMemo(() => contentOf(catalog), [catalog]);
  const heading = <h1 ref={title as Ref<HTMLHeadingElement>} tabIndex={-1}>Por onde você quer entender {catalog.name}?</h1>;

  if (!catalog.elements.length) {
    return <div className="home"><div className="home-in">{heading}<p>Esta base ainda não tem elementos.</p></div></div>;
  }
  const field = askEnabled ? 'Pergunte sobre a arquitetura' : 'Buscar elemento pelo nome';
  const starters = catalog.starters ?? [];
  return (
    <div className="home">
      <div className="home-in">
        {back && <button type="button" className="home-link home-back" onClick={back.onBack}>Voltar para {back.title}</button>}
        {heading}
        {totals && <p className="home-totals">{totals}</p>}
        <form
          className="home-ask"
          onSubmit={(ev) => {
            ev.preventDefault();
            const q = text.trim();
            if (!q) return;
            if (askEnabled) { setText(''); onAsk(q); } else onSearch(q);
          }}
        >
          <input type={askEnabled ? 'text' : 'search'} aria-label={field} placeholder={field} value={text} onChange={(ev) => setText(ev.target.value)} />
          <button type="submit" className="primary">{askEnabled ? 'Perguntar' : 'Buscar'}</button>
        </form>
        {starters.length > 0 && (
          <ul className="home-list" aria-label="Perguntas prontas">
            {starters.map((s) => <li key={s.title}><button type="button" onClick={() => onOpenView(s.spec, s.title)}>{s.title}</button></li>)}
          </ul>
        )}
        <div className="home-doors">
          {(panorama || units.length > 0) && (
            <Column
              title="De cima para baixo"
              note="A empresa inteira e cada unidade."
              more={units.length > MAX_UNITS && <button type="button" className="home-link" onClick={() => onFolder('units')}>Ver todas na árvore</button>}
            >
              {panorama && <li><button type="button" onClick={() => onOpenView(panorama.spec, panorama.title)}>Panorama da empresa</button></li>}
              {units.slice(0, MAX_UNITS).map((u) => <li key={u.key}><button type="button" onClick={() => onOpenUnit(u.id as string)}>{u.label}</button></li>)}
            </Column>
          )}
          {folders.length > 0 && (
            <Column title="Pelos nós" note="Siga as dependências, de um elemento ao outro.">
              {folders.map((f) => <li key={f.key}><button type="button" onClick={() => onFolder(f.key)}>{f.label}{' '}<span>{numberText(f.count)}</span></button></li>)}
            </Column>
          )}
          {views.length > 0 && (
            <Column title="Visões prontas" note="Salvas na base ou sugeridas a partir dela." more={<button type="button" className="home-link" onClick={onAllViews}>Ver todas</button>}>
              {views.map((v) => <li key={v.key}><button type="button" onClick={() => onOpenView(v.spec, v.title)}>{v.title}{' '}<span>{v.saved ? 'salva' : 'sugerida'}</span></button></li>)}
            </Column>
          )}
        </div>
      </div>
    </div>
  );
});
