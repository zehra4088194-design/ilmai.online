import type { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { refreshUsdPkrRate } from '@/lib/exchange-rate';
import { cleanupAbandonedUploads } from '@/lib/staging-cleanup';

export const dynamic = 'force-dynamic';

/**
 * Daily housekeeping for ilmai.online (keep the existing Coolify schedule):
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://ilmai.online/api/cron/daily-credits
 * The daily FREE credit top-up now runs ONCE for both apps in ilmai.study (/api/cron/wallet-daily); this route no longer
 * grants credits (running both would be harmless - one top-up per user per day - but pointless).
 */
export async function GET(req: NextRequest) {
  if (!env.cronSecret || req.headers.get('authorization') !== `Bearer ${env.cronSecret}`)
    return Response.json({ error: 'Unauthorized' }, { status: 401 });

  let stagingCleanup: { scanned: number; deleted: number; failed: number; olderThanHours: number } | { error: string };
  try { stagingCleanup = await cleanupAbandonedUploads(); }
  catch (cleanupError) {
    stagingCleanup = { error: cleanupError instanceof Error ? cleanupError.message : 'Staging cleanup failed' };
    console.warn('[staging-cleanup] Scheduled cleanup failed:', stagingCleanup.error);
  }

  let exchangeRate: { status: string; rate?: number; fetchedRate?: number | null; error?: string };
  try {
    const rate = await refreshUsdPkrRate();
    exchangeRate = { status: 'success', rate: rate.usdToPkr, fetchedRate: rate.fetchedRate };
  } catch (rateError) {
    exchangeRate = {
      status: env.exchangeRateApiKey ? 'fallback' : 'not_configured',
      error: rateError instanceof Error ? rateError.message : 'Could not refresh USD/PKR rate.',
    };
    console.warn('Daily USD/PKR refresh skipped:', exchangeRate.error);
  }
  return Response.json({ topped_up: 'handled by ilmai.study /api/cron/wallet-daily', exchangeRate, stagingCleanup });
}
