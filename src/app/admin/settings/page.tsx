import { getSettings } from '@/lib/settings';
import { PageHead } from '@/components/admin/AdminShell';
import { SettingsAdmin } from '@/components/admin/SettingsAdmin';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function Page() {
  return (
    <>
      <PageHead title="Settings" sub="App switches, feature limits and the AI's system prompt." />
      <SettingsAdmin initial={await getSettings()} billingUrl={`${env.studyAppUrl}/admin/billing-plans`} />
    </>
  );
}
