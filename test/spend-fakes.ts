import type { OutboundGate, SpendStatus } from '../src/calls/spend-guard.js';

/** A guard with a fixed decision, for tests that are not about the spend guard. */
export function fixedGuard(allowed = true): OutboundGate {
  const status: SpendStatus = {
    outboundAllowed: allowed,
    reason: allowed ? null : 'budget_reached',
    balanceUsd: allowed ? 25 : 5,
    spentUsd: allowed ? 0 : 20,
    stopAtSpentUsd: 15,
    lastCheckedAt: null,
  };
  return { outboundAllowed: () => Promise.resolve(allowed), status: () => status };
}
