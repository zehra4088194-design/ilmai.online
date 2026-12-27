import { requireUserPage } from '@/lib/auth';
import { getAvailableCredits } from '@/lib/credits';
import { MobileTopBar } from '@/components/chat/AppShell';
import { PricingContent } from '@/components/billing/PricingContent';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plans & credits' };

export default async function Page({ searchParams }: { searchParams: Promise<{ cycle?: string; checkout?: string }> }) {
  const { profile } = await requireUserPage();
  const [{ cycle, checkout }, availableCredits] = await Promise.all([searchParams, getAvailableCredits(profile.id)]);
  return <>
    <MobileTopBar title="Plans & credits" />
    <div className="public-site min-h-0 flex-1 overflow-y-auto">
      {checkout === 'complete' && <p role="status" className="mx-auto my-3 max-w-xl rounded-xl border border-border p-4 text-center text-sm">Returned from checkout. Membership updates after verified payment; refresh your account to check the current tier.</p>}
      <PricingContent cycle={cycle} account={{ tier: profile.plan, availableCredits }} />
    </div>
  </>;
}
