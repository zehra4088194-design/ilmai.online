import { redirect } from 'next/navigation';
import { requireUserPage } from '@/lib/auth';

export const dynamic = 'force-dynamic';

// Plans, billing history and checkout are on ilmai.study now; this app only shows the pricing page.
export default async function Page() {
  await requireUserPage();
  redirect('/pricing');
}
