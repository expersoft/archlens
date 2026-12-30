import type { PlanReply } from '../api';

/** What an answer says in the conversation, which is also what the agent gets of it in the history. Notes have their own review. */
export function replyText(reply: PlanReply): string {
  const after = (text: string | undefined, line: string) => (text ? `${text}\n${line}` : line);
  switch (reply.kind) {
    case 'text': return reply.text;
    case 'question': return reply.question;
    case 'decision': return reply.item.question;
    case 'view': return after(reply.text, `Visão: ${reply.title}`);
    case 'element': return after(reply.text, `Elemento: ${reply.name} (${reply.id})`);
    case 'clarify': return [reply.question, ...reply.options.map((o) => `- ${o.name} (${o.id})`)].join('\n');
    default: return '';
  }
}
