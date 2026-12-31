import { useState } from 'react';
import type { ChangeOrigin, LinkRef, PlanPreviewResult, PreviewChange } from '../api';
import { MARK_CLASS, MARK_WORD } from '../mark';
import { fieldLabel, fieldTitle, fieldValue } from './fields';
import { lockText, type Lock } from './lock';
import { Questions } from './Questions';
import { UndoIcon } from '../icons';

const ORIGIN_LABEL = { chat: 'chat', tela: 'tela', ambos: 'chat · tela' } as const;
const ORIGIN_TITLE = { chat: 'Veio do chat', tela: 'Editado na tela', ambos: 'Do chat e editado na tela' } as const;

function Origin({ o }: { o: ChangeOrigin | 'ambos' | undefined }) {
  if (!o) return null;
  return <span className={`origin ${o}`} title={ORIGIN_TITLE[o]}>{ORIGIN_LABEL[o]}</span>;
}

type OnUndo = (id: string, field: string) => void;
type OnUnlink = (link: LinkRef) => void;
interface ItemProps { c: PreviewChange; selected: boolean; onPick?: (id: string) => void; onUndo?: OnUndo; onUnlink?: OnUnlink; locked?: Lock }

function UndoButton({ what, locked, run }: { what: string; locked?: Lock; run(): void }) {
  return <button type="button" className="undo" disabled={!!locked} title={locked ? lockText(locked) : undefined} onClick={run}><UndoIcon size={14} /> Desfazer {what}</button>;
}
const Undo = ({ id, field, what, onUndo, locked }: { id: string; field: string; what: string; onUndo?: OnUndo; locked?: Lock }) =>
  (onUndo ? <UndoButton what={what} locked={locked} run={() => onUndo(id, field)} /> : null);

const plural = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** What a removal takes along: it comes back with it, so it has no undoing of its own. */
function Along({ name, list }: { name: string; list: PreviewChange[] }) {
  const [open, setOpen] = useState(false);
  const rels = list.filter((x) => x.kind === 'relationship').length, els = list.length - rels;
  const said = [els && plural(els, 'elemento', 'elementos'), rels && plural(rels, 'relação', 'relações')].filter(Boolean).join(' e ');
  return (
    <div className="chg-along">
      <button type="button" className="linkish" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{list.length === 1 ? 'Sai' : 'Saem'} junto {said}</button>
      {open && <ul aria-label={`Sai junto com ${name}`}>{list.map((x) => <li key={`${x.kind}/${x.id}`}>{x.name}</li>)}</ul>}
    </div>
  );
}

function Change({ c, along = [], docs, selected, onPick, onUndo, onUnlink, locked }: ItemProps & { along?: PreviewChange[]; /** Its documentation is in the list too, with its own undoing. */ docs?: boolean }) {
  const target = c.kind === 'element' ? c.id : null;
  const undo = c.undo ?? [], fields = c.fields ?? [];
  // to make and to remove are one thing: what was typed in it goes along
  const whole = ['remove', 'create'].find((f) => undo.includes(f));
  const own = (f: string) => !whole && undo.includes(f);
  const rest = whole ? [] : undo.filter((f) => !fields.some((x) => x.field === f) && !(f === 'doc' && docs));
  const with_ = { id: c.id, onUndo, locked };
  return (
    <li className={`chg ${MARK_CLASS[c.sign]}${selected ? ' sel' : ''}`}>
      <div className="chg-head">
        <b aria-label={MARK_WORD[c.sign]}>{c.sign}</b>
        {target && onPick
          ? <button type="button" className="chg-name" title="Mostrar no diagrama" onClick={() => onPick(target)}>{c.name}</button>
          : <span className="chg-name">{c.name}</span>}
        <Origin o={c.origin} />
        {whole && <Undo {...with_} field={whole} what={whole === 'remove' ? 'a exclusão' : 'a criação'} />}
        {c.link && onUnlink && <UndoButton what={c.sign === '−' ? 'a exclusão' : 'a ligação'} locked={locked} run={() => onUnlink(c.link!)} />}
      </div>
      {c.type && <div className="t">{c.type}</div>}
      {c.description && <p className="chg-desc">{c.description}</p>}
      {fields.length > 0 && (
        <dl className="chg-fields">
          {fields.map((f) => (
            <div key={f.field}>
              <dt>{fieldTitle(f.field)}{f.origin && c.origin === 'ambos' && <> <Origin o={f.origin} /></>}{own(f.field) && <Undo {...with_} field={f.field} what={fieldLabel(f.field)} />}</dt>
              <dd><span className="before">{fieldValue(f.field, f.before)}</span> → <span className={`after${f.after === '—' && f.field.startsWith('properties.') ? ' removed' : ''}`}>{fieldValue(f.field, f.after)}</span></dd>
            </div>
          ))}
        </dl>
      )}
      {rest.length > 0 && onUndo && <div className="chg-undo">{rest.map((f) => <Undo key={f} {...with_} field={f} what={fieldLabel(f)} />)}</div>}
      {along.length > 0 && <Along name={c.name} list={along} />}
    </li>
  );
}

const LINE_CLASS = { ' ': 'same', '-': 'del', '+': 'add' } as const;

function DocChange({ c, selected, onPick, onUndo, locked }: ItemProps) {
  const [open, setOpen] = useState(false);
  const added = c.lines?.added ?? (c.diff ?? []).filter((l) => l.sign === '+').length;
  const removed = c.lines?.removed ?? (c.diff ?? []).filter((l) => l.sign === '-').length;
  return (
    <li className={`chg ${MARK_CLASS[c.sign]}${selected ? ' sel' : ''}`}>
      <div className="chg-head">
        <b aria-label={MARK_WORD[c.sign]}>{c.sign}</b>
        {onPick
          ? <button type="button" className="chg-name" title="Mostrar no diagrama" onClick={() => onPick(c.id)}>{c.name}</button>
          : <span className="chg-name">{c.name}</span>}
        <Origin o={c.origin} />
        {c.undo?.includes('doc') && <Undo id={c.id} field="doc" what="documentação" onUndo={onUndo} locked={locked} />}
      </div>
      <button type="button" className="doc-sum" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {`+${added} −${removed} linhas · ${open ? 'ocultar' : 'ver'} diferença`}
      </button>
      {open && (
        <pre className="doc-diff">
          {(c.diff ?? []).map((l, i) => <span key={i} className={`ln ${LINE_CLASS[l.sign]}`}>{`${l.sign} ${l.line}`}</span>)}
        </pre>
      )}
    </li>
  );
}

/** What the draft changes, as text, and the questions still open. */
export function DeltaPanel({ result, selected, onPick, onUndo, onUnlink, onAnswer, locked }: { result: PlanPreviewResult | null; selected?: string | null; onPick?: (id: string) => void; onUndo?: OnUndo; onUnlink?: OnUnlink; onAnswer?: (key: string, resolution: string) => void; locked?: Lock }) {
  if (!result) return <p className="meta delta-empty">Nada planejado ainda.</p>;
  const elements = result.changes.filter((c) => c.kind === 'element');
  const relations = result.changes.filter((c) => c.kind === 'relationship');
  // what goes along with a removal is told in it
  const inside = (c: PreviewChange) => !!c.with && elements.some((x) => x.id === c.with && !x.with);
  const ownElements = elements.filter((c) => !inside(c)), ownRelations = relations.filter((c) => !inside(c));
  const docs = result.changes.filter((c) => c.kind === 'doc');
  return (
    <div className="delta-panel">
      <p className="meta">{result.summary}</p>
      {!result.changes.length && <p className="meta">O delta não muda nada na base.</p>}
      {elements.length > 0 && (
        <section>
          <h3>Elementos ({elements.length})</h3>
          <ul aria-label="Elementos alterados">{ownElements.map((c) => <Change key={c.id} c={c} along={result.changes.filter((x) => x.with === c.id && inside(x))} docs={docs.some((d) => d.id === c.id)} selected={c.id === selected} onPick={onPick} onUndo={onUndo} locked={locked} />)}</ul>
        </section>
      )}
      {ownRelations.length > 0 && (
        <section>
          <h3>Relações ({ownRelations.length})</h3>
          <ul aria-label="Relações alteradas">{ownRelations.map((c) => <Change key={c.id} c={c} selected={!!selected && !!c.ends?.includes(selected)} onUnlink={onUnlink} locked={locked} />)}</ul>
        </section>
      )}
      {docs.length > 0 && (
        <section>
          <h3>Documentação ({docs.length})</h3>
          <ul aria-label="Documentação alterada">{docs.map((c) => <DocChange key={c.id} c={c} selected={c.id === selected} onPick={onPick} onUndo={onUndo} locked={locked} />)}</ul>
        </section>
      )}
      <Questions questions={result.questions} lock={locked} onAnswer={onAnswer} />
    </div>
  );
}
