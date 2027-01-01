import { Suspense } from 'react';
import { hasVerifiedRecovery } from '@/lib/password-recovery';
import { PasswordForm } from '@/components/PasswordForm';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Reset password', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const supabase = await createClient();
  const verified = await hasVerifiedRecovery(supabase).catch(() => false);
  return <Suspense><PasswordForm mode={verified ? "update" : "verify"} /></Suspense>;
}
