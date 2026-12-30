import { createPortal } from 'react-dom';
import { useModal } from '../modal';
import { Markdown } from '../plan/Markdown';
import { useStoredState } from '../store';

/** The report of the plan, as a formatted page or as its text. */
export function PlanDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const [raw, setRaw] = useStoredState<boolean>('archlens-plan-report-raw', false);
  const modal = useModal(onClose);
  return createPortal(
    <div className="apply-veil">
      <div className="apply-dialog plan-dialog" role="dialog" aria-modal="true" aria-label="Plano" tabIndex={-1} {...modal}>
        <div className="toolbar">
          <h2>Plano</h2>
          <div className="seg" role="group" aria-label="Mostrar o plano como">
            <button type="button" className={!raw ? 'on' : ''} aria-pressed={!raw} onClick={() => setRaw(false)}>Formatado</button>
            <button type="button" className={raw ? 'on' : ''} aria-pressed={raw} onClick={() => setRaw(true)}>Texto</button>
          </div>
          <button type="button" onClick={onClose}>Fechar</button>
        </div>
        {raw ? <pre className="preview-report">{text}</pre> : <Markdown className="preview-report md" text={text} />}
      </div>
    </div>, document.body);
}
