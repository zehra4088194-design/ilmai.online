import 'server-only';
import { redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { createClient, getBearerToken } from '@/lib/supabase/server';
import { adminClient, studyDb } from '@/lib/supabase/admin';
import { explicitFree } from '@/lib/ad-eligibility';
import { env } from '@/lib/env';
import { HttpError } from '@/lib/http';

export type Plan = 'free' | 'pro' | 'elite';
export type Profile = {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  role: 'user' | 'admin';
  plan: Plan;
  credits_balance: number;
  is_banned: boolean;
  preferred_model: string | null;
  language: string;
  audience: 'student' | 'teacher';
  grade: string | null;
  created_at: string;
  /** Only trigger-created signups start with a null dismissal timestamp. */
  pricing_dismissed_at: string | null;
  onboarding_source: 'existing' | 'signup' | 'recovered';
  preferences: Record<string, unknown>;
};

export const isAdminProfile = (p: Pick<Profile, 'role' | 'email'>) =>
  p.role === 'admin' || (!!p.email && env.adminEmails.includes(p.email.toLowerCase()));

/** Returns the signed-in user + profile, or null. */
export async function getAuth(): Promise<{ user: User; profile: Profile; isAdmin: boolean; adCandidate: boolean } | null> {
  const supabase = await createClient();
  // Web requests use the cookie session; native mobile requests supply a Supabase JWT.
  // getUser(token) verifies the JWT with Supabase Auth rather than trusting decoded claims.
  const bearer = await getBearerToken();
  const { data: { user }, error: userError } = bearer
    ? await supabase.auth.getUser(bearer)
    : await supabase.auth.getUser();
  if (userError || !user) return null;

  const db = adminClient();
  // online.profiles = this app's per-user settings. Plan/role come from ilmai.study (public.profiles), credits from the shared wallet.
  const result = await db.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (result.error) throw new HttpError(503, 'Could not load your account. Please try again.', 'profile_unavailable');
  let profile = result.data;
  if (!profile) {
    // The RPC verifies auth.users, serializes concurrent recovery and makes sure the shared wallet exists (signup credits granted once).
    // Missing profiles are first visits of accounts created on ilmai.study, or recoveries - never inferred to be new signups.
    const recovery = await db.rpc('ensure_user_profile', { p_user: user.id }).single();
    if (recovery.error || !recovery.data) throw new HttpError(503, 'Could not restore your account. Please try again.', 'profile_unavailable');
    profile = recovery.data;
  }
  const [study, wallet] = await Promise.all([
    studyDb().from('profiles').select('id, subscription_tier, role, subscription_expires_at, sponsored_institution_name').eq('id', user.id).maybeSingle(),
    db.schema('wallet').rpc('get_credit_balances', { p_user: user.id }),
  ]);
  if (study.error || wallet.error) throw new HttpError(503, 'Could not load your account. Please try again.', 'profile_unavailable');
  const tier = String(study.data?.subscription_tier ?? 'FREE').toLowerCase();
  // Null expiry represents a deliberately non-expiring grant (including admins).
  // A dated grant is valid only until the verified server-side expiry.
  const expires = study.data?.subscription_expires_at;
  const entitlementCurrent = expires == null || (Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now());
  const w = (wallet.data ?? null) as { walletBalance?: number; frozen?: boolean } | null;
  profile = {
    ...profile,
    plan: (entitlementCurrent && (tier === 'pro' || tier === 'elite') ? tier : 'free') as Plan,
    role: study.data?.role === 'admin' ? 'admin' : 'user',
    credits_balance: Number(w?.walletBalance ?? 0),
    // a frozen wallet (set when an admin suspends the account) blocks spending too
    is_banned: Boolean(profile.is_banned) || Boolean(w?.frozen),
  };
  const isAdmin = isAdminProfile(profile as Profile);
  const adCandidate = !isAdmin && !user.is_anonymous && !!user.email &&
    !env.adminEmails.includes(user.email.toLowerCase()) &&
    result.data?.id === user.id && result.data.is_banned === false &&
    explicitFree(user.id, study.data, wallet.data);
  return { user, profile: profile as Profile, isAdmin, adCandidate };
}

/** For pages / layouts: redirects to /login when signed out. */
export async function requireUserPage() {
  const a = await getAuth();
  if (!a) redirect('/login');
  if (a.profile.is_banned) redirect('/login?banned=1');
  return a;
}

export async function requireAdminPage() {
  const a = await requireUserPage();
  if (!a.isAdmin) redirect('/chat');
  return a;
}

/** For API routes: throws HttpError. */
export async function requireUserApi() {
  const a = await getAuth();
  if (!a) throw new HttpError(401, 'Please sign in', 'unauthenticated');
  if (a.profile.is_banned) throw new HttpError(403, 'Your account is suspended', 'banned');
  return a;
}

export async function requireAdminApi() {
  const a = await requireUserApi();
  if (!a.isAdmin) throw new HttpError(403, 'Admins only', 'forbidden');
  return a;
}
