import { NextResponse } from 'next/server';
import { requireUserApi } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { ONLINE_CHECKOUT_PLAN, onlineBridgeEnabled, signedCheckoutHeaders, trustedOnlineCheckoutUrl } from '@/lib/online-checkout';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const reply = (status: number, error: string) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** Authenticated Online web only. Don't use native bearer sessions to start Paddle payments. */
export async function POST(req: Request) {
  if (req.headers.get('origin') !== 'https://ilmai.online' ||
      (req.headers.has('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin') ||
      req.headers.has('authorization')) return reply(403, 'Checkout is available from the Online website only.');
  const secret = process.env.ONLINE_CHECKOUT_BRIDGE_SECRET || '';
  if (!onlineBridgeEnabled(secret)) return reply(503, 'Shared checkout is temporarily unavailable.');
  let planId: string;
  try {
    const raw = await req.text();
    if (raw.length > 512) return reply(400, 'Invalid plan.');
    const body = JSON.parse(raw);
    if (!body || typeof body.planId !== 'string' || Object.keys(body).length !== 1 || !ONLINE_CHECKOUT_PLAN.test(body.planId)) return reply(400, 'Invalid plan.');
    planId = body.planId;
  } catch { return reply(400, 'Invalid plan.'); }
  try {
    const { user, profile } = await requireUserApi();
    if (user.is_anonymous || !user.email || !user.email_confirmed_at) return reply(401, 'Sign in with a verified account.');
    if (profile.plan !== 'free') return reply(409, 'A paid membership is already active.');
    const supabase = await createClient();
    const { data: { session }, error } = await supabase.auth.getSession();
    // getSession supplies the token only after requireUserApi verified the exact user with Auth.
    if (error || !session || session.user.id !== user.id || !session.access_token) return reply(401, 'Please sign in to Online again.');
    const upstream = await fetch('https://ilmai.study/api/payments/online-checkout', {
      method:'POST', cache:'no-store', redirect:'error', signal: AbortSignal.timeout(20_000),
      headers:signedCheckoutHeaders(secret,session.access_token,planId), body:JSON.stringify({planId}),
    });
    if (!upstream.ok) return reply(upstream.status === 409 ? 409 : 503, upstream.status === 409 ? 'A paid membership is already active.' : 'Shared checkout could not start. Try again.');
    const data = await upstream.json();
    const url = trustedOnlineCheckoutUrl(data.url);
    if (!url) return reply(502, 'Invalid checkout response.');
    return NextResponse.json({ url }, { headers:{ 'Cache-Control':'private, no-store' } });
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) return reply(status, 'Please sign in to Online with an active account.');
    return reply(503, 'Shared checkout could not start. Try again.');
  }
}
