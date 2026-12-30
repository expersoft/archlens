import type { PreviewQuestion } from '../api';
import { lockText, type Lock } from './lock';

/** What each answer of the plan does; the ones that take a text have no button. */
const ANSWER: Record<string, string> = { keep: 'Manter o da base', take: 'Usar o proposto', same: 'É o mesmo', different: 'É outro', yes: 'Confirmar', no: 'Não fazer' };
const known = (o: string) => Object.hasOwn(ANSWER, o);

/** The questions the plan still asks, answered here without a model. */
export function Questions({ questions, lock, onAnswer }: { questions: PreviewQuestion[]; lock: Lock; onAnswer?(key: string, resolution: string): void }) {
  if (!questions.length) return null;
  return (
    <section>
      <h3>Perguntas abertas ({questions.length})</h3>
      <ul aria-label="Perguntas abertas" className="delta-questions">
        {questions.map((q) => {
          const answers = onAnswer ? q.options.filter(known) : [];
          return (
            <li key={q.key}>
              {q.question}
              {q.assumed && <span className="meta">Assumido: {known(q.assumed) ? ANSWER[q.assumed] : q.assumed}</span>}
              {answers.length > 0 ? (
                <div className="acts">{answers.map((o) => <button key={o} type="button" disabled={!!lock} title={lock ? lockText(lock) : undefined} onClick={() => onAnswer!(q.key, o)}>{ANSWER[o]}</button>)}</div>
              ) : <span className="meta">Responda na Conversa.</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
