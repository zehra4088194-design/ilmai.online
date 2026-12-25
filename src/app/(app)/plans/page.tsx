import { requireUserPage } from '@/lib/auth';
import { getAvailableCredits } from '@/lib/credits';
import { MobileTopBar } from '@/components/chat/AppShell';
import { PricingContent } from '@/components/billing/PricingContent';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plans & credits' };

export default async function Page({ searchParams }: { searchParams: Promise<{ cycle?: string }> }) {
  const { profile } = await requireUserPage();
  const [{ cycle }, availableCredits] = await Promise.all([searchParams, getAvailableCredits(profile.id)]);
  return <>
    <MobileTopBar title="Plans & credits" />
    <div className="public-site min-h-0 flex-1 overflow-y-auto">
      <PricingContent cycle={cycle} account={{ tier: profile.plan, availableCredits }} />
    </div>
  </>;
}
