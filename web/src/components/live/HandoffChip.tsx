import type { HandoffStatus } from '@shared/api-types';
import { handoffChipInfo } from '../../pages/live/handoff';
import { StatusPill } from '../StatusPill';

/** Where a transfer to a coordinator stands; renders nothing when the call was never transferred. */
export function HandoffChip({ status }: { status: HandoffStatus | null | undefined }) {
  const info = handoffChipInfo(status);
  if (info === null) return null;
  return <StatusPill tone={info.tone}>{info.label}</StatusPill>;
}
