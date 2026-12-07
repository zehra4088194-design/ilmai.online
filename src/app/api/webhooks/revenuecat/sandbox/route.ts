import { handle, json } from '@/lib/http';
import { inspectSandboxEvent, readLimitedWebhookBody, verifySandboxAuthorization } from '@/lib/revenuecat-sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Dedicated non-settling test receiver; never use the production purchase webhook here. */
export const POST = handle(async (req: Request) => {
  verifySandboxAuthorization(req.headers.get('authorization'), process.env.REVENUECAT_SANDBOX_WEBHOOK_SECRET);
  const result = inspectSandboxEvent(await readLimitedWebhookBody(req), process.env.REVENUECAT_TEST_APP_ID);
  return json(result, { headers: { 'Cache-Control': 'no-store' } });
});
