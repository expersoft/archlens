import { useStore } from '../draft/useStore';
import { CloseIcon } from '../icons';
import { said } from './Held';
import type { CreateQueue } from './queue';

/** The names that did not go in, each with why and what can be done. Under the tree, so it is there after the row of creation is gone. */
export function NotCreated({ queue, onOpen }: { queue: CreateQueue; onOpen(id: string): void }) {
  const { held, error } = useStore(queue);
  const n = held.length + (error?.names.length ?? 0);
  return (
    <div className={n ? 'not-created' : undefined}>
      <p role="status">{n ? `${n} não ${n === 1 ? 'criado' : 'criados'}` : ''}</p>
      {n > 0 && (
        <ul className="held">
          {!!error?.names.length && (
            <li>
              <span>{error.names.join(', ')}: {error.text}</span>
              <span className="held-acts">
                <button type="button" className="linkish" onClick={() => queue.retry()}>Tentar de novo</button>
                <button type="button" className="linkish" onClick={() => queue.dismiss()}>Desistir</button>
              </span>
            </li>
          )}
          {held.map((h, i) => (
            <li key={`${i}/${h.name}`}>
              <span>{said(h)}</span>
              <span className="held-acts">
                <button type="button" className="linkish" aria-label={`Abrir ${h.of.name}`} onClick={() => onOpen(h.of.id)}>Abrir</button>
                {h.why === 'alike' && <button type="button" className="linkish" onClick={() => queue.insist(h.name)}>É outro, criar</button>}
                <button type="button" className="linkish x" aria-label={`Tirar ${h.name} da lista`} title="Tirar da lista" onClick={() => queue.dismiss(h.name)}><CloseIcon size={12} /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
