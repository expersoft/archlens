import { useState, type ReactNode } from 'react';
import type { PropValue, ScreenConflict } from '../api';
import { fieldLabel, fieldValue } from './fields';
import { lockText, type Lock } from './lock';

const SHOWN_MAX = 200;
/** A value as one short line (a doc can be 100 KB). */
function brief(v: PropValue | null): string {
  if (v === null || v === undefined) return '—';
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > SHOWN_MAX ? `${t.slice(0, SHOWN_MAX)}…` : t;
}

export interface ScreenConflictDialogProps {
  conflict: ScreenConflict;
  nodeName: string;
  onChoose: (choice: 'mine' | 'theirs') => void;
  /** Another name for the element whose name was taken. */
  onRename?: (name: string) => void;
  /** How many there are, this one the first. */
  of?: number;
  /** What came of the last name tried. */
  children?: ReactNode;
  /** Um turno do chat está rodando (true ou 'chat') ou uma edição está sendo gravada ('save'): responder agora seria sobrescrito. */
  locked?: Lock;
}

type Touched = Extract<ScreenConflict, { kind: 'removed-here' | 'removed-there' }>['touches'];
const DOES = { change: 'mudar', create: 'criar', link: 'ligar' } as const;
const plural = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** "mudar 1 e criar 2 elementos": the noun once, when both are of elements. */
function wants(touches: Touched): string {
  const of = (w: keyof typeof DOES) => touches.filter((t) => t.what === w).length;
  const change = of('change'), create = of('create'), link = of('link');
  const elements = change && create ? `mudar ${change} e criar ${plural(create, 'elemento', 'elementos')}`
    : change ? `mudar ${plural(change, 'elemento', 'elementos')}` : create ? `criar ${plural(create, 'elemento', 'elementos')}` : '';
  return [elements, link && `criar ${plural(link, 'relação', 'relações')}`].filter(Boolean).join(' e ');
}

const ACCESS: Record<string, string> = { read: 'lê', write: 'grava', readwrite: 'lê e grava' };
const PART = { description: 'descrição', technology: 'tecnologia', accessType: 'acesso' } as const;
/** What the person did in what the chat removes. */
function did(touches: Touched): string {
  const links = touches.filter((t) => t.what === 'link').length, rest = touches.length - links;
  return [rest && `mudou ${plural(rest, 'coisa', 'coisas')}`, links && `criou ${plural(links, 'relação', 'relações')}`].filter(Boolean).join(' e ');
}

/** What happened, and what each answer leaves, in a line; without `mine` there is only one way out. */
function told(c: ScreenConflict, node: string): { title: string; about?: string; mine?: string; theirs: string } {
  switch (c.kind) {
    case 'removed-here': return { title: `Você excluiu ${node}; o chat quer ${wants(c.touches)} nele`, mine: 'Exclui, sem o que o chat propõe', theirs: 'Desfaz a sua exclusão' };
    case 'removed-there': return { title: `O chat quer excluir ${node}, e você ${did(c.touches)} nele`, mine: 'Não exclui; ficam as suas mudanças', theirs: 'Exclui, e as suas mudanças ali saem' };
    case 'taken': return { title: `O nome ${c.name} já é de ${c.by.name} na base`, theirs: '' };
    case 'orphan': return { title: `${c.name} ficou sem lugar: ${c.missing} não existe mais na base`, theirs: '' };
    case 'link-removed': return { title: `Você excluiu a ligação ${c.name}; o chat quer mantê-la`, mine: 'Exclui a ligação', theirs: 'Desfaz a sua exclusão' };
    case 'link-differs': {
      const value = (v: string) => (c.part === 'accessType' ? ACCESS[v] ?? v : brief(v));
      return { title: `Você e o chat criaram a ligação ${c.name}, com ${PART[c.part]} diferente`, mine: value(c.mine), theirs: value(c.theirs) };
    }
    case 'link-refused': return { title: `${c.name}: ${c.why}`, theirs: '' };
    default: return { title: 'O chat quer mudar algo que você editou', about: fieldLabel(c.field), mine: fieldValue(c.field, brief(c.mine)), theirs: fieldValue(c.field, brief(c.theirs as PropValue | null)) };
  }
}

/** What the draft cannot settle by itself: the person's, or the chat's; for a name taken, another name or none. */
export function ScreenConflictDialog({ conflict, nodeName, onChoose, onRename, of = 1, locked, children }: ScreenConflictDialogProps) {
  const { title, about, mine, theirs } = told(conflict, nodeName);
  const [choice, setChoice] = useState<'mine' | 'theirs'>('mine');
  const [name, setName] = useState(conflict.kind === 'taken' ? conflict.name : '');
  const wait = { disabled: !!locked, title: locked ? lockText(locked) : undefined };
  const touches = conflict.kind === 'removed-here' || conflict.kind === 'removed-there' ? conflict.touches : [];
  const renames = conflict.kind === 'taken' && !conflict.sameId && onRename;
  const same = !name.trim() || (conflict.kind === 'taken' && name.trim() === conflict.name);
  return (
    <div className="screen-conflict" role="dialog" aria-label={title}>
      <h3>{title}</h3>
      {of > 1 && <p className="meta">1 de {of}</p>}
      {about && <p><b>{nodeName}</b> · {about}</p>}
      {touches.length > 0 && <ul>{touches.map((t, i) => <li key={i}>{t.name}{conflict.kind === 'removed-here' && `: ${DOES[t.what]}`}</li>)}</ul>}
      {mine !== undefined ? (
        <>
          <fieldset>
            <div>
              <label><input type="radio" name="screen-conflict" checked={choice === 'mine'} onChange={() => setChoice('mine')} />Manter o seu</label>
              <span className="val">{mine}</span>
            </div>
            <div>
              <label><input type="radio" name="screen-conflict" checked={choice === 'theirs'} onChange={() => setChoice('theirs')} />Usar o do chat</label>
              <span className="val">{theirs}</span>
            </div>
          </fieldset>
          <div className="acts"><button type="button" className="on" {...wait} onClick={() => onChoose(choice)}>Confirmar</button></div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (renames && !same && !locked) renames(name.trim()); }}>
          {renames && <label>Outro nome <input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>}
          {children}
          <div className="acts">
            <button type="button" {...wait} onClick={() => onChoose('theirs')}>{conflict.kind === 'link-refused' ? 'Desfazer' : 'Desfazer a criação'}</button>
            {renames && <button type="submit" className="on" {...wait} disabled={!!locked || same}>Renomear</button>}
          </div>
        </form>
      )}
    </div>
  );
}
