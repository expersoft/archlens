import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Catalog, ElementEntry, Held, Notation, OtherElement, Palette } from '../api';
import { LAYER_VAR } from '../labels';
import { NO_NAME } from './EditCard';
import { HeldList } from './Held';
import { choicesAnywhere, choicesAt, choicesOf, holders, layersOf, otherNotation, typeName, type Choice, type Holder } from './palette';
import { Symbol } from './Symbol';
import type { CreateOp } from './useNodeEdit';

export interface NewCardProps {
  /** `from` null: no node to begin from; then `about` is what the open view is of. */
  palette: Palette; from: ElementEntry | null; about?: ElementEntry | null; notation: Notation; catalog: Catalog;
  busy: boolean; wait?: string; error: string | null; held: Held[]; also: OtherElement[];
  /** The ids made; none when the name was left out or refused. */
  onCreate(op: CreateOp): Promise<string[]>;
  /** One was made, and it was the last one. */
  onDone(id: string, name: string): void;
  onCancel(): void; onDirty(d: boolean): void; onOpen(id: string): void; onForget(): void;
}

const NO_UNIT = '';
const keyOf = (x: Choice) => `${x.type}|${x.tags ?? ''}|${x.kind}|${x.place.parent ?? ''}`;
const HOLDER = { softwareSystem: 'o sistema', container: 'o contêiner' };
const byName = (a: ElementEntry, b: ElementEntry) => a.name.localeCompare(b.name, 'pt-BR');

/** A new element from this one: what fits here comes first, and the place comes filled in. */
export function NewCard({ palette, from, about = null, notation, catalog, busy, wait, error, held, also, onCreate, onDone, onCancel, onDirty, onOpen, onForget }: NewCardProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLSelectElement>(null);
  const near = from ?? about;
  const [first] = useState(() => (from ? choicesAt(palette, from, notation, catalog) : choicesAnywhere(palette, about, notation, catalog)));
  /** Null: what fits here, in C4; a layer: its types. */
  const [layer, setLayer] = useState<string | null>(notation === 'archimate' ? first[0].layer : null);
  const [picked, setPicked] = useState<Choice>(first[0]);
  const [unit, setUnit] = useState(first.find((x) => !x.place.parent)?.place.group ?? (near?.type === 'grouping' ? near.id : near?.unit) ?? NO_UNIT);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [empty, setEmpty] = useState(false);
  /** Inside whom, as the person said: a container goes in a system, a component in a container. */
  const [inside, setInside] = useState<Partial<Record<Holder, string>>>({});
  const [nowhere, setNowhere] = useState(false);
  const [made, setMade] = useState<string[]>([]);
  /** Whether the last one asked for goes on to another. */
  const more = useRef(false);

  const stop = busy || !!wait;
  const list = layer === null || (notation === 'archimate' && layer === first[0].layer) ? first : choicesOf(palette, layer, {});
  const nameOf = (x?: string | null) => catalog.elements.find((e) => e.id === x)?.name;
  const units = catalog.elements.filter((e) => e.type === 'grouping' && e.change !== '−').sort(byName);
  const { within } = picked;
  const places = within ? holders(catalog, within) : [];
  const parent = (within && inside[within]) ?? picked.place.parent;
  const inUnit = nameOf(parent ? catalog.elements.find((e) => e.id === parent)?.unit : null);
  const where = parent && !within ? `Dentro de ${nameOf(parent) ?? parent}${inUnit ? `, na unidade ${inUnit}` : ''}. ` : '';

  const typed = (n: string, t: string) => { setName(n); setText(t); setEmpty(false); onDirty(!!(n || t)); if (n !== name) onForget(); };
  const toLayer = (l: string) => { setLayer(l); setPicked((notation === 'archimate' && l === first[0].layer ? first : choicesOf(palette, l, {}))[0]); };
  const create = async (another: boolean, distinct?: boolean) => {
    if (stop) return;
    const n = name.trim();
    if (!n) { setEmpty(true); input.current?.focus(); return; }
    if (within && !places.some((e) => e.id === parent)) { setNowhere(true); pick.current?.focus(); return; }
    more.current = another;
    const ids = await onCreate({
      op: 'create', names: [n], type: picked.type, ...(picked.tags ? { tags: picked.tags } : {}),
      ...(parent ? { parent } : unit ? { group: unit } : {}), ...(text.trim() ? { description: text.trim() } : {}), ...(distinct ? { distinct } : {}),
    });
    if (!ids.length) return;
    onDirty(false);
    if (!another) { onDone(ids[0], n); return; }
    setMade((m) => [...m, n]); setName(''); setText('');
    input.current?.focus();
  };
  const enter = (e: KeyboardEvent) => e.key === 'Enter' && !e.nativeEvent.isComposing;
  const problem = empty ? NO_NAME : error;
  return (
    <form className="card-form" onSubmit={(e) => { e.preventDefault(); void create(false); }}>
      <label htmlFor={`${id}n`}>Nome</label>
      <input
        ref={input} id={`${id}n`} value={name} autoComplete="off" readOnly={busy} aria-invalid={empty || undefined} aria-describedby={problem ? `${id}e` : undefined}
        onChange={(e) => typed(e.target.value, text)} onKeyDown={(e) => { if (enter(e)) { e.preventDefault(); void create(false); } }}
      />
      {problem && <p id={`${id}e`} className="card-err" role="alert">{problem}</p>}
      {held.some((h) => h.name === name.trim()) && <HeldList held={held} verb="criar" busy={stop} onOpen={onOpen} onDistinct={() => void create(more.current, true)} />}
      {also.map((o) => <p key={o.id} className="card-note">Também existe {o.name} ({typeName(palette, o.type)}).</p>)}
      {layer !== null && (
        <>
          <label htmlFor={`${id}l`}>Camada</label>
          <select id={`${id}l`} value={layer} onChange={(e) => toLayer(e.target.value)}>{layersOf(palette).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </>
      )}
      <fieldset className="card-types">
        <legend>Tipo</legend>
        <div>
          {list.map((x) => (
            <label key={keyOf(x)} style={{ '--c': `var(--${LAYER_VAR[x.layer] ?? 'oth'})`, '--cs': `var(--${LAYER_VAR[x.layer] ?? 'oth'}-s)` } as React.CSSProperties}>
              <input type="radio" name={`${id}t`} checked={keyOf(x) === keyOf(picked)} onChange={() => { setPicked(x); setNowhere(false); }} /><Symbol icon={x.icon} />{x.label}
            </label>
          ))}
        </div>
        {layer === null && <button type="button" className="linkish" onClick={() => toLayer(near && layersOf(palette).some(([l]) => l === near.layer) ? near.layer : 'business')}>Mais tipos</button>}
      </fieldset>
      {within && (
        <>
          <label htmlFor={`${id}w`}>Dentro de</label>
          <select
            ref={pick} id={`${id}w`} value={places.some((e) => e.id === parent) ? parent : ''} aria-invalid={nowhere || undefined} aria-describedby={nowhere ? `${id}x` : undefined}
            onChange={(e) => { setInside({ ...inside, [within]: e.target.value }); setNowhere(false); }}
          >
            <option value="">Escolha {HOLDER[within]}</option>
            {places.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {nowhere && <p id={`${id}x`} className="card-err" role="alert">Escolha {HOLDER[within]} em que ele fica.</p>}
        </>
      )}
      {!parent && !within && (
        <>
          <label htmlFor={`${id}u`}>Unidade</label>
          <select id={`${id}u`} value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value={NO_UNIT}>Nenhuma</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </>
      )}
      <p className="card-note">{`${where}${otherNotation(picked, layer === null ? notation : 'archimate')}`}</p>
      <label htmlFor={`${id}d`}>Descrição (opcional)</label>
      <textarea id={`${id}d`} rows={2} value={text} readOnly={busy} onChange={(e) => typed(name, e.target.value)} onKeyDown={(e) => { if (enter(e) && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void create(false); } }} />
      {made.length > 0 && <p className="card-note" role="status">Criados agora: {made.join(', ')}</p>}
      {wait && <p className="card-note" role="status">{wait}</p>}
      <div className="card-acts">
        <button type="button" onClick={onCancel}>{made.length ? 'Fechar' : 'Cancelar'}</button>
        <button type="button" disabled={stop} onClick={() => void create(true)}>Criar e adicionar outro</button>
        <button type="submit" className="primary" disabled={stop}>{busy ? 'Guardando…' : 'Criar'}</button>
      </div>
    </form>
  );
}
