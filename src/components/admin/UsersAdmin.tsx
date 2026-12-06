'use client';
import { useState } from 'react';
import { Ban } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { api } from '@/lib/client-api';
import { useToast } from '@/components/providers';
import { fmtDate, fmtNum } from '@/lib/utils';

export type AdminUser = { id: string; email: string | null; full_name: string | null; role: 'user' | 'admin'; plan: 'free' | 'pro' | 'elite'; credits_balance: number; is_banned: boolean; wallet_frozen: boolean; created_at: string };

export function UsersAdmin({ initial }: { initial: AdminUser[] }) {
  const [users, setUsers] = useState(initial);
  const toast = useToast();

  async function patch(id: string, p: { is_banned: boolean }) {
    const prev = users;
    setUsers((us) => us.map((u) => (u.id === id ? { ...u, ...p } : u)));
    try { await api('/api/admin/users', 'PATCH', { id, ...p }); toast('Saved', 'ok'); }
    catch (e) { setUsers(prev); toast(e instanceof Error ? e.message : 'Failed', 'err'); }
  }

  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2.5">User</th><th className="px-3">Plan</th><th className="px-3">Role</th><th className="px-3">Wallet AI credits</th><th className="px-3">Billing controls</th><th className="px-4 text-center">Suspended</th></tr></thead>
          <tbody className="divide-y divide-border">
            {users.map((u) => (
              <tr key={u.id} className={u.is_banned ? 'bg-danger/5' : ''}>
                <td className="px-4 py-2.5"><p className="flex items-center gap-1.5 font-semibold">{u.full_name || '—'}{u.is_banned && <Ban className="h-3.5 w-3.5 text-danger" />}</p><p className="text-xs text-muted-foreground">{u.email} · joined {fmtDate(u.created_at)}</p></td>
                <td className="px-3 text-xs font-semibold uppercase">{u.plan}</td>
                <td className="px-3 text-xs">{u.role}</td>
                <td className="px-3 font-bold">{fmtNum(u.credits_balance)}</td>
                <td className="px-3">
                  <a href="https://ilmai.study/admin/billing-plans" className="text-xs font-semibold text-primary underline">Manage in Study</a>
                  {u.wallet_frozen && <p className="text-xs text-danger">Shared wallet frozen</p>}
                </td>
                <td className="px-4 text-center"><Switch checked={u.is_banned} onChange={(v) => patch(u.id, { is_banned: v })} label="Suspend Online only" /></td>
              </tr>
            ))}
            {users.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">No users found</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
