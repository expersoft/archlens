import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AskOption, PlanRequest, RepoAttach } from '../api';
import { CallFooter } from '../CallFooter';
import type { Conversation } from '../draft/conversation';
import { CloseIcon, PlusIcon, SendIcon, TrashIcon } from '../icons';
import { behindText, REFRESH } from '../plan/behind';
import type { ChatMsg, ChatView } from '../plan/draftStore';
import { LOCKED_SAVE, type Lock } from '../plan/lock';
import { NotesReview } from '../plan/NotesReview';
import { spokenText } from '../plan/replyText';
import { Answer } from './Answer';

// The server's rule (cleanRepoUrl): any http(s) userinfo and ssh user:pass are credentials; a bare ssh user is not.
const CREDENTIAL = 'a URL do repositório não pode ter credencial embutida; use o token do ambiente (.env)';
const hasCredential = (url: string) => {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)@/i.exec(url);
  return !!m && (m[1].toLowerCase() !== 'ssh' || m[2].includes(':'));
};
type Repo = { url: string; ref?: string; commit?: string };
/** url@ref, else url@commit (short). */
const repoLabel = (r: Repo) => (r.ref ? `${r.url}@${r.ref}` : r.commit ? `${r.url}@${r.commit.slice(0, 7)}` : r.url);

const CLEAR_PENDING = 'Há decisão ou notas esperando resposta nesta conversa. Limpar mesmo assim? O rascunho continua.';
/** Typed in the composer, clears the conversation like the button. */
const CLEAR_CMD = /^\/(clear|limpar)$/i;

export interface ChatProps {
  chat: ChatMsg[];
  conversation: Pick<Conversation, 'send' | 'choose' | 'cancel' | 'clear'> & Partial<Pick<Conversation, 'answer' | 'notes'>>;
  /** What is on screen now, which goes along with a message. */
  screen(): PlanRequest['screen'];
  onOpenView(v: ChatView, msg: ChatMsg): void;
  onOpenElement(id: string): void;
  /** Updates the saved files a message says are behind the base. */
  onRefresh?(): void;
  /** False: another tab is on screen. */
  visible?: boolean;
  /** Nobody answers: no composer, and why. */
  off?: string;
  /** Why only questions are answered, for who could plan. */
  planOff?: string;
  canPlan: boolean;
  /** The draft's repository: attaching another one is off (one repository per draft). */
  repo?: Repo | null;
  /** A screen edit being written ('save') makes sending wait; a round does not: writing again cancels it. */
  locked?: Lock;
  /** Written for the person to finish and send; another `n` is another one. */
  written?: { text: string; n: number };
  /** Shown above the composer. */
  notice?: ReactNode;
}

/** Follows the conversation as it grows, and stays put while an older part of it is being read or redrawn. */
function useFollow(chat: ChatMsg[], visible: boolean) {
  const end = useRef<HTMLLIElement>(null);
  /** What came while the tab was hidden, where nothing scrolls. */
  const due = useRef(true);
  const last = chat.at(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message, or the last one changing, is what scrolls
  useEffect(() => { due.current = true; }, [last?.id, last?.status, last?.stage]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message, the last one changing, or the tab coming into sight
  useEffect(() => {
    if (!visible || !due.current) return;
    due.current = false;
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [last?.id, last?.status, last?.stage, visible]);
  return end;
}

export function Chat(p: ChatProps) {
  const { chat, conversation, locked } = p;
  const end = useFollow(chat, p.visible !== false);
  return (
    <div className="conversation plan-chat">
      {p.planOff && <p className="warn plan-notice" role="status">Aqui só dá para perguntar: {p.planOff}.</p>}
      <ul className="turns" aria-label="Mensagens">
        {chat.map((m) => <Message key={m.id} m={m} p={p} running={chat.some((x) => x.status === 'running')} saving={locked === 'save'} />)}
        <li ref={end} aria-hidden="true" />
      </ul>
      {p.notice}
      {p.off ? <div className="askbox"><p className="hint">{p.off}</p></div>
        : <Composer {...p} onClear={() => conversation.clear(() => window.confirm(CLEAR_PENDING))} />}
    </div>
  );
}

const optionType = (o: AskOption) => o.typeLabel ?? o.type;

function Message({ m, p, running, saving }: { m: ChatMsg; p: ChatProps; running: boolean; saving: boolean }) {
  const { conversation: c } = p;
  const wait = saving ? LOCKED_SAVE : undefined;
  if (m.role === 'user') return <li className="turn user"><p className="q">{m.text}</p></li>;
  const text = m.item ? '' : spokenText(m);
  return (
    <li className="turn assistant">
      {text && <p>{text}</p>}
      {m.view && <p className="view-title">{m.view.title}</p>}
      {!!m.pending && <p className="note">{m.pending === 1 ? 'Inclui 1 item do rascunho, ainda não aplicado.' : `Inclui ${m.pending} itens do rascunho, ainda não aplicados.`}</p>}
      {m.answer && <Answer a={m.answer} />}
      {(m.view || m.markdown) && (
        <div className="acts">
          {m.view && <button type="button" onClick={() => p.onOpenView(m.view!, m)}>Abrir visão</button>}
          {m.markdown && <button type="button" onClick={() => { void navigator.clipboard?.writeText(m.markdown!); }}>Copiar markdown</button>}
        </div>
      )}
      {m.element && <div className="acts"><button type="button" onClick={() => p.onOpenElement(m.element!.id)}>Ver detalhes de {m.element.name}</button></div>}
      {m.options && (
        <div className="acts">
          {m.options.map((o) => (
            <button key={o.id} type="button" className={m.chosen === o.id ? 'on' : undefined} disabled={!!m.chosen || saving} title={wait} onClick={() => c.choose(m, o, p.screen())}>
              {o.name}{optionType(o) && <> <span className="t">{optionType(o)}</span></>}
            </button>
          ))}
        </div>
      )}
      {m.item && (
        <div className="clarify">
          <p>{m.item.question}</p>
          <p className="note">Recomendo <b>{m.item.recommendation}</b>{m.item.reason ? `: ${m.item.reason}` : ''}</p>
          <div className="acts">
            {m.item.options.map((o) => (
              <button key={o} type="button" className={o === m.item!.recommendation ? 'on' : undefined} disabled={m.answered !== undefined || saving} title={m.answered === undefined ? wait : undefined} onClick={() => c.answer?.(m, o)}>{o}</button>
            ))}
          </div>
          {m.answered !== undefined && <p className="meta">respondida: {m.answered}</p>}
        </div>
      )}
      {m.suggested && (
        <div className="acts">
          {m.suggested.map((v, i) => <button key={i} type="button" onClick={() => p.onOpenView(v, m)}>Abrir visão: {v.title}</button>)}
        </div>
      )}
      {m.notes && (
        <NotesReview overview={m.notes.overview} notes={m.notes.notes} state={m.notesState} busy={m.status === 'running'} error={m.error}
          onApprove={(n) => c.notes?.(m, n)} onSkip={() => c.notes?.(m, null)} />
      )}
      {m.status === 'running' && <p className="meta">{m.stage ?? 'pensando'}…</p>}
      {m.status === 'running' && !m.notes && (
        <div className="acts"><button type="button" aria-label="Cancelar a resposta" onClick={(e) => { const chat = e.currentTarget.closest('.plan-chat'); c.cancel(); chat?.querySelector('textarea')?.focus(); }}>Cancelar</button></div>
      )}
      {m.status === 'canceled' && <p className="meta">cancelada</p>}
      {m.error && !m.notes && <p className="err" role="alert">{m.error}</p>}
      {m.warning && <p className="warn">{m.warning}</p>}
      {!!m.behind?.length && (
        <div className="behind">
          <p className="note">{behindText(m.behind)}</p>
          <div className="acts"><button type="button" disabled={running || saving} title={wait} onClick={() => p.onRefresh?.()}>{REFRESH}</button></div>
        </div>
      )}
      {m.call && <CallFooter call={m.call} />}
    </li>
  );
}

function Composer({ chat, conversation, screen, canPlan, repo, locked, visible, written, onClear }: ChatProps & { onClear(): void }) {
  const saving = locked === 'save';
  const [text, setText] = useState('');
  const [form, setForm] = useState<{ url: string; ref: string; error?: string } | null>(null);
  const [attach, setAttach] = useState<RepoAttach | null>(null);
  // It grows with its text (the CSS caps it at half the screen, then it scrolls).
  const box = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height is measured again when the text changes, or the tab comes into sight: hidden, all measures zero
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [text, visible]);
  const took = useRef(0);
  useEffect(() => {
    if (!written || !visible || took.current === written.n) return;
    took.current = written.n;
    setText((t) => (t.trim() ? `${t.trimEnd()}\n${written.text}` : written.text));
    box.current?.focus();
  }, [written, visible]);

  const submit = () => {
    const t = text.trim();
    if (saving || (!t && !attach)) return;
    setText('');
    if (!attach && CLEAR_CMD.test(t)) { onClear(); return; }
    setAttach(null);
    const message = t || `Leia o repositório ${attach!.url}`;
    conversation.send({ message, ...(attach ? { attach } : {}), screen: screen() }, attach ? `${message}\n(anexo: ${repoLabel(attach)})` : message);
  };
  const confirmAttach = () => {
    const url = form?.url.trim();
    if (!form || !url) return;
    // refused here, so the credential never reaches the conversation (nor the model through the history)
    if (hasCredential(url)) { setForm({ ...form, error: CREDENTIAL }); return; }
    const ref = form.ref.trim();
    setAttach({ url, ...(ref ? { ref } : {}) });
    setForm(null);
  };
  const field = (key: 'url' | 'ref', label: string, placeholder: string) => form && (
    <input aria-label={label} placeholder={placeholder} value={form[key]} autoFocus={key === 'url'}
      onChange={(e) => setForm({ ...form, [key]: e.target.value, error: undefined })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmAttach(); } }} />
  );

  return (
    <div className="askbox">
      <div className="attach">
        {canPlan && (
          <button type="button" aria-label="Anexar repositório" title={repo ? 'um repositório por rascunho: aplique ou descarte o atual' : 'Anexar um repositório por URL git'}
            disabled={!!repo || !!attach} onClick={() => setForm(form ? null : { url: '', ref: '' })}><PlusIcon size={14} /> Repositório</button>
        )}
        {repo && <span className="chip" title="repositório do rascunho">{repoLabel(repo)}</span>}
        <button type="button" className="clear" aria-label="Limpar conversa" title={canPlan ? 'Limpar a conversa (o rascunho continua)' : 'Limpar a conversa'} disabled={!chat.length} onClick={onClear}><TrashIcon size={14} /> Limpar</button>
        {!repo && attach && (
          <span className="chip">{repoLabel(attach)} <button type="button" className="link" aria-label="Remover anexo" onClick={() => setAttach(null)}><CloseIcon size={12} /></button></span>
        )}
      </div>
      {form && !repo && (
        <div className="attach-form">
          {field('url', 'URL do repositório', 'https://… ou git@host:caminho')}
          {field('ref', 'Ref (opcional)', 'branch, tag ou commit')}
          <button type="button" disabled={!form.url.trim()} onClick={confirmAttach}>Anexar</button>
          {form.error && <p className="err" role="alert">{form.error}</p>}
        </div>
      )}
      <div className="compose">
        <textarea
          ref={box}
          aria-label="Mensagem"
          rows={3}
          value={text}
          placeholder={canPlan ? 'Pergunte ou peça uma mudança…' : 'Pergunte sobre a arquitetura…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
        />
        <button type="button" className="send" aria-label="Enviar" title={saving ? LOCKED_SAVE : 'Enviar (Enter)'} disabled={saving || (!text.trim() && !attach)} onClick={submit}><SendIcon size={16} /></button>
      </div>
      <span className="hint">Enter envia, Shift+Enter quebra a linha. Uma mensagem nova cancela a resposta em andamento.</span>
    </div>
  );
}
