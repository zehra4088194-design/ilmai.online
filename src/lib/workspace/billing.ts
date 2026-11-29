import 'server-only';
import { chargeCredits } from '@/lib/credits';
import { logUsage } from '@/lib/usage';
import { audit } from './manager';
import type { WorkspaceDeps, WorkspaceRow } from './types';

/**
 * Charges accrued-but-unpaid compute time. The idempotency key is derived from the workspace id and its cumulative
 * compute seconds, so retries, cron overlap or double calls can never charge the same period twice.
 * The rate comes from admin config (credits_per_compute_minute); 0 means usage is tracked but nothing is charged.
 */
export async function settleCompute(deps: WorkspaceDeps, w: WorkspaceRow, isAdmin: boolean): Promise<WorkspaceRow['usage']> {
  const unpaid = Number(w.usage?.unpaidComputeSeconds ?? 0);
  const rate = deps.cfg.creditsPerComputeMinute;
  if (unpaid <= 0) return w.usage;
  const next = { ...w.usage, unpaidComputeSeconds: 0 };
  if (rate <= 0 || isAdmin) { await deps.db.from('workspaces').update({ usage: next }).eq('id', w.id); return next; }
  const credits = Math.ceil(unpaid / 60) * rate;
  try {
    await chargeCredits(w.user_id, credits, 'workspace:compute', `workspace-compute:${w.id}:${Number(w.usage?.computeSeconds ?? 0)}`);
    next.creditsCharged = Number(w.usage?.creditsCharged ?? 0) + credits;
    await logUsage({ userId: w.user_id, kind: 'workspace', creditsUsed: credits, usageDetails: { workspaceId: w.id, computeSeconds: unpaid } });
  } catch (e) {
    // Out of credits (or a transient failure): keep the unpaid balance so it is settled later; never silently forgive or double-charge.
    await audit(deps, w.user_id, w.id, 'settle_failed', { message: e instanceof Error ? e.message.slice(0, 200) : 'unknown', credits });
    return w.usage;
  }
  await deps.db.from('workspaces').update({ usage: next }).eq('id', w.id);
  return next;
}
