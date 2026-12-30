// The conversation of the base on screen: the draft's for who plans, the query's for who only asks.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Catalog, PlanRequest, Quota, ViewData } from '../api';
import { CHANGE, isChange } from '../changeView';
import { questionOf, type Reply } from '../draft/conversation';
import { useStore, type DraftOwner } from '../draft/useStore';
import type { Navigation } from '../nav/useNavigation';
import type { Source } from '../source';
import { createAskConversation, type AskConversation } from './askConversation';
import type { ChatProps } from './Chat';

const SPEC_MAX = 20_000, NODES_MAX = 5_000;

/** What is on screen, as the agent reads it. */
export function screenOf(nav: Pick<Navigation, 'step'>, source: Source | null, selected: string | null): PlanRequest['screen'] {
  const { step } = nav;
  const view = step && !step.failed ? step.view : null;
  const spec = view && (isChange(step!.asked) ? { ...CHANGE, notation: view.spec.notation } : view.spec);
  // the boxes of a map are units of the base, but for "Sem unidade"
  const nodes = Object.keys((view?.data as ViewData | null | undefined)?.nodes ?? {}).filter((id) => !view?.summary || view.summary.units.some((u) => u.id === id && u.spec));
  return {
    ...(source ? { showing: source.showing } : {}),
    ...(spec && JSON.stringify(spec).length <= SPEC_MAX ? { spec } : {}),
    ...(nodes.length ? { nodes: nodes.slice(0, NODES_MAX) } : {}),
    ...(selected ? { selected } : {}),
  };
}

/** Where the person was: how many times they navigated, and the element chosen. */
export interface Moment { moved: number; selected: string | null }

export interface TalkProps {
  base: string | null;
  owner: DraftOwner | null;
  /** Only questions are answered: the query's conversation serves. */
  asking: boolean;
  maxHistory: number;
  catalog: Catalog | null;
  at(): Moment;
  quota(q: Quota): void;
  /** `at`: as it was when the message left; `question`: the one it answers. */
  onReply(r: Reply, question: string, at: Moment): void;
}

export function useTalk({ base, owner, asking, maxHistory, ...rest }: TalkProps) {
  const now = useRef(rest);
  now.current = rest;
  const [query, setQuery] = useState<{ base: string; talk: AskConversation } | null>(null);
  useEffect(() => {
    if (!base || !asking) return undefined;
    const nameOf = (id: string) => now.current.catalog?.elements.find((e) => e.id === id)?.name ?? id;
    const talk = createAskConversation(base, { quota: (q) => now.current.quota(q), nameOf }, maxHistory);
    setQuery({ base, talk });
    return () => { talk.close(); setQuery(null); };
  }, [base, asking, maxHistory]);
  const own = asking ? null : owner; // a draft may be edited on screen with nobody to change it here
  const store = own ? own.session : asking && query?.base === base ? query.talk : null;
  const chat = useStore<{ chat: ChatProps['chat'] }>(store)?.chat ?? [];
  const talk = own ? own.conversation : store ? query!.talk.conversation : null;

  const sent = useRef<Moment>({ moved: 0, selected: null });
  useEffect(() => talk?.onReply((r: Reply, id: number) => now.current.onReply(r, questionOf(store!.get().chat, id), sent.current)), [talk, store]);
  const conversation = useMemo((): ChatProps['conversation'] | null => {
    if (!talk) return null;
    const left = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { sent.current = now.current.at(); fn(...a); };
    return { ...talk, send: left(talk.send), choose: left(talk.choose), ...(own ? { answer: left(own.conversation.answer) } : {}) };
  }, [talk, own]);
  return { chat, conversation };
}
