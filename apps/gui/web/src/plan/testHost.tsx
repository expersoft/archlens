import { useEffect, useRef } from 'react';
import { PlanView as Screen, type PlanViewProps } from './PlanView';
import { useDraft, type DraftOwner } from '../draft/useStore';
import type { Quota } from '../api';

type Props = Omit<PlanViewProps, 'owner'> & { base: string; onApplied?: () => void; onQuota?: (q: Quota) => void; onOwner?: (o: DraftOwner) => void };

/** For the tests: Planejar over a draft of its own, as the App mounts it. `onOwner`: hands the draft over, for what Navegar does with it. */
export function PlanView({ base, onApplied, onQuota, onOwner, ...props }: Props) {
  const owner = useDraft(base, true, { applied: () => onApplied?.(), quota: (q) => onQuota?.(q) });
  const hand = useRef(onOwner);
  hand.current = onOwner;
  useEffect(() => { if (owner) hand.current?.(owner); }, [owner]);
  return owner && <Screen key={base} owner={owner} {...props} />;
}
