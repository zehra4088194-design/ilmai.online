import { NativeVerification } from '@/components/NativeVerification';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ilm AI security verification', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const action = q.action;
  const flow = q.flow;
  const nonce = q.nonce;
  if ((action !== 'login' && action !== 'signup' && action !== 'password_reset') ||
      (flow !== 'email' && flow !== 'google') || (flow === 'google' && action === 'password_reset') ||
      typeof nonce !== 'string' || !/^[0-9a-f-]{36}$/i.test(nonce)) {
    return <main className="p-6"><h1 className="text-xl font-bold">Invalid security check</h1><p>Open verification from the Ilm AI app.</p></main>;
  }
  const signupEnabled = action !== 'signup' || (await getSettings()).signups_enabled;
  return <NativeVerification action={action} flow={flow} nonce={nonce} signupEnabled={signupEnabled} />;
}
