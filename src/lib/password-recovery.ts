import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import type { Session } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

const PROOF = 'ilmai-online-password-recovery';
const REQUEST = 'ilmai-online-password-recovery-request';
const RESET_TTL = 15 * 60;
const REQUEST_TTL = 60 * 60;
const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' };
type Purpose = 'request' | 'verified';
function sign(purpose: Purpose, subject: string, expires: number) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Recovery unavailable');
  return createHmac('sha256', secret).update(JSON.stringify(['online-recovery-v1', purpose, subject, expires])).digest('hex');
}
export function recoveryProof(purpose: Purpose, subject: string, now = Date.now()) {
  const expiry = Math.floor(now / 1000) + (purpose === 'verified' ? RESET_TTL : REQUEST_TTL);
  return `${expiry}.${sign(purpose, subject, expiry)}`;
}
export function validRecoveryProof(purpose: Purpose, subject: string, proof: string | undefined, now = Date.now()) {
  const m = /^(\d{10})\.([0-9a-f]{64})$/.exec(proof ?? '');
  if (!subject || !m || Number(m[1]) <= Math.floor(now / 1000)) return false;
  try { return timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(purpose, subject, Number(m[1])), 'hex')); }
  catch { return false; }
}
export function sessionSubject(session: Session | null, userId: string): string | null {
  if (!session || session.user.id !== userId) return null;
  try {
    const claims = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString('utf8'));
    if (claims.sub !== userId || typeof claims.session_id !== 'string' || !claims.session_id) return null;
    return JSON.stringify([userId, claims.session_id]);
  } catch { return null; }
}
function verifierSubject(all: {name:string;value:string}[]) {
  const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split('.')[0];
  const prefix = `sb-${project}-auth-token-code-verifier`;
  const relevant = all.filter(({ name }) => name === prefix || (name.startsWith(prefix+'.') && /^\d+$/.test(name.slice(prefix.length+1)))).sort((a,b) => a.name.localeCompare(b.name));
  return relevant.length ? JSON.stringify(relevant.map(({name,value})=>[name,value])) : null;
}
export async function markRecoveryRequest() {
  const store = await cookies();
  const subject = verifierSubject(store.getAll());
  if (!subject) throw new Error('Recovery unavailable');
  store.set(REQUEST, recoveryProof('request', subject), {...cookieOptions,maxAge:REQUEST_TTL});
}
export async function hasRecoveryRequest() {
  const store = await cookies();
  const subject = verifierSubject(store.getAll());
  return subject !== null && validRecoveryProof('request',subject,store.get(REQUEST)?.value);
}
export async function clearRecoveryRequest() {
  (await cookies()).set(REQUEST,'',{...cookieOptions,maxAge:0});
}
export async function markVerifiedRecovery(session: Session | null, userId: string) {
  const subject = sessionSubject(session,userId);
  if (!subject) return false;
  const store = await cookies();
  store.set(PROOF,recoveryProof('verified',subject),{...cookieOptions,maxAge:RESET_TTL});
  return true;
}
export async function clearVerifiedRecovery() {
  (await cookies()).set(PROOF,'',{...cookieOptions,maxAge:0});
}
export async function hasVerifiedRecovery(supabase: Awaited<ReturnType<typeof createClient>>) {
  const store = await cookies();
  const proof = store.get(PROOF)?.value;
  if (!proof) return false;
  // getUser validates the current JWT with GoTrue before trusting its session ID.
  const { data: {user}, error } = await supabase.auth.getUser();
  if (error || !user) return false;
  const { data: {session} } = await supabase.auth.getSession();
  const subject = sessionSubject(session,user.id);
  return subject !== null && validRecoveryProof('verified',subject,proof);
}
