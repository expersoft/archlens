import type { Quota } from '../api';
import { Chat } from '../chat/Chat';
import { useDraft, useStore, type DraftOwner } from '../draft/useStore';
import { useChanges } from '../draft/useChanges';
import { ChangesPanel } from '../right/ChangesPanel';
import { hasChanges } from './draftStore';
import { useEffect } from 'react';

function Parts({ owner }: { owner: DraftOwner }) {
  const { session, conversation, applying } = owner;
  const { draft, chat, rev, lock } = useStore(session);
  useEffect(() => { void session.open(); }, [session]);
  const read = useChanges({ session, rev, changes: hasChanges(draft), baseRev: 0, step: undefined, stamp: null });
  return (
    <>
      <Chat chat={chat} conversation={conversation} screen={() => ({})} onOpenView={() => {}} onOpenElement={() => {}} onRefresh={() => void applying.refresh()} canPlan locked={lock} />
      <ChangesPanel base={session.base} session={session} applying={applying} result={read.result} error={read.error} lock={lock} mayApply selected={null} onPick={() => {}} onOpenView={() => {}} />
    </>
  );
}

/** For the tests: the conversation and Mudanças over one draft, as the App puts them. */
export function Planning({ base, onApplied, onQuota }: { base: string; onApplied?: () => void; onQuota?: (q: Quota) => void }) {
  const owner = useDraft(base, true, { applied: () => onApplied?.(), quota: (q) => onQuota?.(q) });
  return owner && <Parts key={base} owner={owner} />;
}
