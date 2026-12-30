import type { Catalog } from '../api';
import { useStore } from '../draft/useStore';
import { CloseIcon } from '../icons';
import { said } from './Held';
import { whereText } from './places';
import type { CreateQueue } from './queue';

/** The names that did not go in, each with why and what can be done. Under the tree, so it is there after the row of creation is gone. */
export function NotCreated({ queue, catalog, onOpen }: { queue: CreateQueue; catalog: Catalog; onOpen(id: string): void }) {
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
          {held.map((h) => (
            <li key={h.key}>
              <span>{said(h)}</span>
              <span className="held-where">{whereText(h.ask.type, h.ask.offer.place, catalog)}</span>
              <span className="held-acts">
                <button type="button" className="linkish" aria-label={`Abrir ${h.of.name}`} onClick={() => onOpen(h.of.id)}>Abrir</button>
                {h.why === 'alike' && <button type="button" className="linkish" onClick={() => queue.insist(h.key)}>É outro, criar</button>}
                <button type="button" className="linkish x" aria-label={`Tirar ${h.name} da lista`} title="Tirar da lista" onClick={() => queue.dismiss(h.key)}><CloseIcon size={12} /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
