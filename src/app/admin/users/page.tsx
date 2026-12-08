import { adminClient, studyDb } from '@/lib/supabase/admin';
import { PageHead } from '@/components/admin/AdminShell';
import { UsersAdmin, type AdminUser } from '@/components/admin/UsersAdmin';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? '').trim().replace(/[%,()]/g, '');
  let query = adminClient().from('profiles').select('id,email,full_name,is_banned,created_at').order('created_at', { ascending: false }).limit(200);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
  const { data: profiles, error: profilesError } = await query;
  if (profilesError) throw profilesError;
  const ids = (profiles ?? []).map((p: { id: string }) => p.id);
  const [study, wallet] = ids.length
    ? await Promise.all([
        studyDb().from('profiles').select('id,subscription_tier,role').in('id', ids),
        adminClient().schema('wallet').from('balances').select('user_id,balance,frozen').in('user_id', ids),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (study.error) throw study.error;
  if (wallet.error) throw wallet.error;
  const tierById = new Map((study.data ?? []).map((r: { id: string; subscription_tier: string; role: string }) => [r.id, r]));
  const balById = new Map((wallet.data ?? []).map((r: { user_id: string; balance: number; frozen: boolean }) => [r.user_id, r]));
  const data = (profiles ?? []).map((p: { id: string; email: string | null; full_name: string | null; is_banned: boolean; created_at: string }) => {
    const st = tierById.get(p.id);
    const tier = String(st?.subscription_tier ?? 'FREE').toLowerCase();
    const balance = balById.get(p.id);
    return { ...p, plan: tier === 'pro' || tier === 'elite' ? tier : 'free', role: st?.role === 'admin' ? 'admin' : 'user',
      credits_balance: Number(balance?.balance ?? 0), is_banned: p.is_banned, wallet_frozen: Boolean(balance?.frozen) };
  });
  return (
    <>
      <PageHead title="Users & credits" sub="Users of ilmai.online. Billing, plans and shared-wallet controls are managed in ilmai.study admin. This page can suspend Online access only.">
        <form className="flex gap-2"><input name="q" defaultValue={q} className="input !w-64" placeholder="Search name or email…" /><button className="btn-primary">Search</button></form>
      </PageHead>
      <UsersAdmin key={q} initial={(data ?? []) as AdminUser[]} />
    </>
  );
}
