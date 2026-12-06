import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { requireAdminApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
// Online can suspend access to Online only. Study owns global wallet freezes,
// manual grants, deductions, roles and subscription status.
const Body = z.object({ id: z.string().uuid(), is_banned: z.boolean() }).strict();
export const PATCH = handle(async (req: NextRequest) => {
  const { user } = await requireAdminApi();
  const body = await req.json();
  if (body && typeof body === 'object' && ['creditsDelta', 'credits_balance', 'plan', 'role', 'frozen'].some((key) => Object.prototype.hasOwnProperty.call(body, key))) {
    throw new HttpError(403, 'Shared billing and wallet controls are managed in ilmai.study.', 'billing_managed_in_study');
  }
  const { id, is_banned } = Body.parse(body);
  if (id === user.id && is_banned) throw new HttpError(400, "You can't ban yourself");
  const { error } = await adminClient().from('profiles').update({ is_banned }).eq('id', id);
  if (error) throw error;
  return json({ ok: true });
});
