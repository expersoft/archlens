import { useState } from 'react';
import type { AskOption, Quota } from './api';
import { CallFooter } from './CallFooter';
import { Answer } from './chat/Answer';
import { QuotaNotice } from './QuotaNotice';
import type { Turn } from './question';

export interface ConversationProps {
  turns: Turn[];
  enabled: boolean;
  model?: string;
  /** Why a configured search is off (e.g. the missing key variable). */
  offReason?: string;
  quota?: Quota;
  onAsk: (q: string) => void;
  onChoose: (turn: Turn, id: string) => void;
  onOpen: (turn: Turn) => void;
}

const optionLabel = (o: AskOption) => [o.name, o.typeLabel ?? o.type].filter(Boolean).join(' · ');

function TurnView({ turn, onChoose, onOpen }: { turn: Turn; onChoose: ConversationProps['onChoose']; onOpen: ConversationProps['onOpen'] }) {
  const { result } = turn;
  return (
    <li className="turn" data-status={turn.status}>
      <p className="q">{turn.question}</p>
      {turn.status === 'running' && <p className="meta">{turn.stage ? `${turn.stage}…` : 'pensando…'}</p>}
      {turn.status === 'canceled' && <p className="meta">cancelada</p>}
      {turn.error && <p className="err" role="alert">{turn.error}</p>}
      {turn.warning && <p className="warn">{turn.warning}</p>}
      {result?.kind === 'clarify' && (
        <div className="clarify">
          <p>{result.question ?? 'Qual deles?'}</p>
          {result.options.map((o) => (
            <button key={o.id} type="button" onClick={() => onChoose(turn, o.id)}>{optionLabel(o)}</button>
          ))}
        </div>
      )}
      {result?.kind === 'none' && !turn.warning && <p className="meta">Nada encontrado.</p>}
      {result?.kind === 'element' && <p className="meta">Elemento aberto nos detalhes.</p>}
      {turn.answer && <Answer a={turn.answer} />}
      {(turn.view || turn.markdown) && (
        <div className="acts">
          {turn.view && <button type="button" onClick={() => onOpen(turn)}>Abrir visão</button>}
          {turn.markdown && (
            <button type="button" onClick={() => { void navigator.clipboard?.writeText(turn.markdown!); }}>Copiar markdown</button>
          )}
        </div>
      )}
      {turn.call && <CallFooter call={turn.call} />}
    </li>
  );
}

export function Conversation({ turns, enabled, model, offReason, quota, onAsk, onChoose, onOpen }: ConversationProps) {
  const [text, setText] = useState('');
  return (
    <div className="conversation">
      {turns.length > 0 && (
        <ol className="turns" aria-label="Turnos">
          {turns.map((t) => <TurnView key={t.id} turn={t} onChoose={onChoose} onOpen={onOpen} />)}
        </ol>
      )}
      <QuotaNotice quota={quota} />
      <div className="askbox">
        <textarea
          aria-label="Pergunta"
          rows={2}
          value={text}
          disabled={!enabled}
          placeholder={enabled ? 'Pergunte sobre a arquitetura…' : undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            const q = text.trim();
            if (!q) return;
            setText('');
            onAsk(q);
          }}
        />
        {enabled
          ? <span className="hint" title={model ? `via ${model}` : undefined}>Pergunte o que sustenta um produto, o que depende de um sistema ou o que mudou.</span>
          : <span className="hint" title={offReason}>A busca por nome funciona. Para fazer perguntas em texto livre, quem administra precisa ligar um modelo de linguagem.</span>}
      </div>
    </div>
  );
}
