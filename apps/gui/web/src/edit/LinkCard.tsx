import { useEffect, useId, useRef, useState } from 'react';
import type { AccessType, LinkChoice, LinkOptions } from '../api';

export interface LinkOp { from: string; to: string; type: string; accessType?: AccessType; description?: string; technology?: string }
export interface LinkCardProps {
  /** Null: on its way. */
  options: LinkOptions | null;
  busy: boolean; wait?: string; error: string | null;
  onLink(op: LinkOp): void;
  onCancel(): void; onDirty(d: boolean): void;
}

/** The options may be read again: the choice is by what it is. */
const twin = (a: LinkChoice, b: LinkChoice | null) => !!b && a.type === b.type && a.accessType === b.accessType && a.from === b.from;
const same = (a: { type: string; from: string; to: string }, b: { type: string; from: string; to: string }) => a.type === b.type && a.from === b.from && a.to === b.to;

/** How the two are linked: phrases first, then every type; it always says what will be written. */
export function LinkCard({ options, busy, wait, error, onLink, onCancel, onDirty }: LinkCardProps) {
  const id = useId();
  const list = useRef<HTMLFieldSetElement>(null);
  const [all, setAll] = useState(false);
  /** Of all the types, the ones that begin in the other end. */
  const [turned, setTurned] = useState(false);
  const [picked, setPicked] = useState<LinkChoice | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState({ description: '', technology: '' });
  /** Asked for already: a second click, or a key held down, asks for nothing. */
  const sent = useRef(false);
  useEffect(() => { if (!busy) sent.current = false; }, [busy, error]);

  const ready = !!options && !options.refused;
  useEffect(() => {
    const now = document.activeElement;
    if (ready && (!now || now === document.body || list.current?.closest('[role=dialog]')?.contains(now))) list.current?.querySelector<HTMLElement>('input:checked')?.focus({ preventScroll: true });
  }, [ready]);

  if (!options || options.refused) {
    return (
      <>
        {options ? <><h3>{options.from.name} → {options.to.name}</h3><p className="card-err" role="alert">{options.refused}</p></>
          : error ? <p className="card-err" role="alert">{error}</p> : <p className="card-note" role="status">Vendo como os dois se ligam…</p>}
        <div className="card-acts"><button type="button" data-autofocus onClick={onCancel}>Cancelar</button></div>
      </>
    );
  }

  const { from, to, phrases, more, now, inside } = options;
  const way = (back: boolean) => more.filter((c) => (c.from !== from.id) === back);
  const shown = all ? way(turned) : phrases;
  const choice: LinkChoice | undefined = shown.find((c) => twin(c, picked)) ?? shown[0];
  const show = (next: LinkChoice[]) => setPicked(next.find((c) => c.type === choice?.type && c.accessType === choice.accessType) ?? next[0] ?? null);
  const there = choice && now.find((n) => same(n, choice));
  const contrary = choice && !there && now.find((n) => same(n, { type: choice.type, from: choice.to, to: choice.from }));
  const stop = busy || !!wait || !choice || !!there;
  const link = () => {
    if (stop || sent.current) return;
    sent.current = true;
    const description = text.description.trim(), technology = text.technology.trim();
    onLink({ from: choice.from, to: choice.to, type: choice.type, ...(choice.accessType ? { accessType: choice.accessType } : {}), ...(description ? { description } : {}), ...(technology ? { technology } : {}) });
  };
  const write = (next: typeof text) => { setText(next); onDirty(!!(next.description || next.technology)); };
  const [inner, outer] = inside === 'from' ? [from, to] : [to, from];
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Enter links from any field of it
    <form
      className="card-form card-link" onSubmit={(e) => { e.preventDefault(); link(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || (e.target as Element).closest('button')) return;
        e.preventDefault();
        if (!e.repeat) link();
      }}
    >
      <h3>{from.name} → {to.name}</h3>
      <fieldset ref={list} className="card-phrases">
        <legend className="sr-only">Como {from.name} se liga a {to.name}</legend>
        {shown.map((c) => (
          <label key={`${c.type}/${c.accessType ?? ''}/${c.from}`}>
            <input type="radio" name={`${id}c`} checked={c === choice} onChange={() => setPicked(c)} />
            <span>{c.phrase}</span> <small>{c.type}{c.rare && ', pouco comum aqui'}</small>
          </label>
        ))}
      </fieldset>
      <div className="card-links">
        {all ? <button type="button" className="linkish" onClick={() => { setAll(false); show(phrases); }}>Menos tipos</button>
          : <button type="button" className="linkish" onClick={() => { const back = !!choice && choice.from !== from.id && way(true).length > 0; setAll(true); setTurned(back); show(way(back)); }}>Mais tipos</button>}
        {all && way(!turned).length > 0 && <button type="button" className="linkish" onClick={() => { setTurned(!turned); show(way(!turned)); }}>Inverter</button>}
        <button type="button" className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>Detalhes (opcional)</button>
      </div>
      {open && (
        <>
          <label htmlFor={`${id}d`}>Descrição</label>
          <input id={`${id}d`} value={text.description} autoComplete="off" readOnly={busy} onChange={(e) => write({ ...text, description: e.target.value })} />
          <label htmlFor={`${id}t`}>Tecnologia</label>
          <input id={`${id}t`} value={text.technology} autoComplete="off" readOnly={busy} onChange={(e) => write({ ...text, technology: e.target.value })} />
        </>
      )}
      {inside && <p className="card-note">{inner.name} está dentro de {outer.name}: algumas visões não desenham esta linha.</p>}
      {there && <p className="card-err" role="status">Essa ligação já existe: {there.sentence}</p>}
      {contrary && <p className="card-note">Já existe a contrária: {contrary.sentence}</p>}
      {choice && !there && <p className="card-write" data-testid="will-write" aria-live="polite">Vai gravar: <b>{choice.sentence}</b> {choice.impact}</p>}
      {error && <p className="card-err" role="alert">{error}</p>}
      {wait && <p className="card-note" role="status">{wait}</p>}
      <div className="card-acts">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary" disabled={stop}>{busy ? 'Guardando…' : 'Ligar'}</button>
      </div>
    </form>
  );
}
