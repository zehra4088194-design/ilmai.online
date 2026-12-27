import 'server-only';
import { createHmac } from 'node:crypto';

export const ONLINE_CHECKOUT_PLAN = /^student-(pro|elite)-(monthly|annual)$/;
export function onlineBridgeEnabled(secret = process.env.ONLINE_CHECKOUT_BRIDGE_SECRET || '') {
  return /^[a-fA-F0-9]{64}$/.test(secret);
}
export function signedCheckoutHeaders(secret: string, token: string, planId: string, timestamp = String(Date.now())) {
  return {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token,
    'x-ilmai-checkout-time': timestamp,
    'x-ilmai-checkout-signature': createHmac('sha256', Buffer.from(secret,'hex'))
      .update(`online-checkout-v1\n${timestamp}\n${token}\n${planId}`).digest('hex'),
  };
}
export function trustedOnlineCheckoutUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const u = new URL(value);
    const id = u.searchParams.get('transaction_id');
    if (u.origin !== 'https://ilmai.study' || u.pathname !== '/checkout' || u.username || u.password ||
        !id || !/^txn_[a-zA-Z0-9]{16,64}$/.test(id) || u.searchParams.get('source') !== 'online') return null;
    const safe = new URL('https://ilmai.study/checkout');
    safe.searchParams.set('transaction_id', id);
    safe.searchParams.set('source','online');
    return safe.toString();
  } catch { return null; }
}
