// Scripted provider for tests: replays canned replies in order.
import type { Conversation, Message, OpenOptions, Provider, Reply } from './providers.ts';

/** A reply, an error to throw, or a function that makes the reply from what was sent. In JSON mode a reply may come without `calls`. */
type Canned = Partial<Reply>;
export type Turn = Canned | Error | ((input: Message) => Canned | Promise<Canned>);
export interface ScriptedProvider extends Provider { seen: (OpenOptions & { input: Message })[] }

export function scripted(turns: Turn[], { tools = true }: { tools?: boolean } = {}): ScriptedProvider {
  const queue = [...turns];
  const seen: ScriptedProvider['seen'] = [];
  return {
    name: 'scripted', model: 'scripted', tools, seen,
    open({ system, tools: toolDefs }: OpenOptions): Conversation {
      return {
        async send(input) {
          seen.push({ system, tools: toolDefs, input });
          if (!queue.length) throw new Error('scripted: sem resposta');
          const turn = queue.shift()!;
          if (turn instanceof Error) throw turn;
          return (typeof turn === 'function' ? turn(input) : turn) as Reply;
        },
      };
    },
  };
}
