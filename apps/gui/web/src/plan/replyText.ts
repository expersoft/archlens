import type { AskOption, PlanReply } from '../api';
import type { ChatMsg } from './draftStore';

const viewLine = (title: string) => `Visão: ${title}`;
const elementLine = ({ id, name }: { id: string; name: string }) => `Elemento: ${name} (${id})`;
const optionLine = (o: AskOption) => `- ${o.name} (${o.id})`;

/** What an answer says in the conversation, which is also what the agent gets of it in the history. Notes have their own review. */
export function replyText(reply: PlanReply): string {
  const after = (text: string | undefined, line: string) => (text ? `${text}\n${line}` : line);
  switch (reply.kind) {
    case 'text': return reply.text;
    case 'question': return reply.question;
    case 'decision': return reply.item.question;
    case 'view': return after(reply.text, viewLine(reply.title));
    case 'element': return after(reply.text, elementLine(reply));
    case 'clarify': return [reply.question, ...reply.options.map(optionLine)].join('\n');
    default: return '';
  }
}

/** The words of a message, without the lines `replyText` adds for what the screen shows in its own way. */
export function spokenText({ text, view, element, options }: ChatMsg): string {
  const shown = new Set([...(view ? [viewLine(view.title)] : []), ...(element ? [elementLine(element)] : []), ...(options ?? []).map(optionLine)]);
  return shown.size ? text.split('\n').filter((l) => !shown.has(l)).join('\n') : text;
}
