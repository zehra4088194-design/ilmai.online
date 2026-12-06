import { json } from '@/lib/http';

/**
 * ilmai.online no longer has its own billing. Plans, checkout, Paddle/PayPro webhooks and subscriptions live in
 * ilmai.study. Old endpoints answer 410 Gone so a stray webhook or an old client fails loudly instead of silently
 * creating a second billing path. (Original code: archive/legacy-billing.)
 */
export function legacyBillingGone() {
  return json({ error: 'Billing moved to ilmai.study. Use the pricing page.', code: 'billing_moved' }, 410);
}
