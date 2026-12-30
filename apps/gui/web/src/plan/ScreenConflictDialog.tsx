import { useState } from 'react';
import type { PropValue, ScreenConflict } from '../api';
import { lockText, type Lock } from './lock';

const SHOWN_MAX = 200;
/** A value as one short line (a doc can be 100 KB). */
function brief(v: PropValue | null): string {
  if (v === null || v === undefined) return '—';
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > SHOWN_MAX ? `${t.slice(0, SHOWN_MAX)}…` : t;
}

const PROP = 'properties.';
/** The field as the user knows it: "propriedade <k>" or "documentação". */
const FIELDS: Record<string, string> = { doc: 'documentação', name: 'nome', description: 'descrição', status: 'ciclo de vida', remove: 'exclusão', 'remove-chat': 'exclusão', create: 'criação' };
export const fieldLabel = (field: string) => (Object.hasOwn(FIELDS, field) ? FIELDS[field] : field.startsWith(PROP) ? `propriedade ${field.slice(PROP.length)}` : field);

export interface ScreenConflictDialogProps {
  conflict: ScreenConflict;
  nodeName: string;
  onChoose: (choice: 'mine' | 'theirs') => void;
  /** Um turno do chat está rodando (true ou 'chat') ou uma edição está sendo gravada ('save'): responder agora seria sobrescrito. */
  locked?: Lock;
}

const names = (list: { name: string }[]) => brief(list.map((t) => t.name).join(', '));
/** What each answer leaves, in a line. */
function sides(c: ScreenConflict): { mine?: string; theirs: string } {
  switch (c.kind) {
    case 'removed-there': return { mine: `Não exclui; ficam as suas mudanças em ${names(c.touches)}`, theirs: 'Exclui, e as suas mudanças ali saem' };
    case 'removed-here': return { mine: `Exclui, sem o que o chat propõe em ${names(c.touches)}`, theirs: 'Desfaz a sua exclusão' };
    case 'taken': return { theirs: `Desfaz a criação: "${c.name}" já é de ${c.by.name}` };
    case 'orphan': return { theirs: `Desfaz a criação: "${c.missing}" não existe mais` };
    default: return { mine: brief(c.mine), theirs: brief(c.theirs) };
  }
}

/** The chat wants another value for a field edited on screen: keep yours (default) or take the chat's. */
export function ScreenConflictDialog({ conflict, nodeName, onChoose, locked }: ScreenConflictDialogProps) {
  const { mine, theirs } = sides(conflict);
  const [choice, setChoice] = useState<'mine' | 'theirs'>(mine === undefined ? 'theirs' : 'mine');
  return (
    <div className="screen-conflict" role="dialog" aria-label="O chat quer mudar algo que você editou">
      <h3>O chat quer mudar algo que você editou</h3>
      <p><b>{nodeName}</b> · {fieldLabel(conflict.field)}</p>
      <fieldset>
        {mine !== undefined && <div>
          <label><input type="radio" name="screen-conflict" checked={choice === 'mine'} onChange={() => setChoice('mine')} />Manter o seu</label>
          <span className="val">{mine}</span>
        </div>}
        <div>
          <label><input type="radio" name="screen-conflict" checked={choice === 'theirs'} onChange={() => setChoice('theirs')} />Usar o do chat</label>
          <span className="val">{theirs}</span>
        </div>
      </fieldset>
      <div className="acts"><button type="button" className="on" disabled={!!locked} title={locked ? lockText(locked) : undefined} onClick={() => onChoose(choice)}>Confirmar</button></div>
    </div>
  );
}
