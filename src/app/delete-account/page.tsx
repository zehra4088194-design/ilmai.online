import Link from 'next/link';
import { Mail, ShieldCheck, Trash2 } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { AccountDeletionRequest } from '@/components/AccountDeletionRequest';
import { deletionContactEmail, deletionMailto } from '@/lib/account-deletion';
import { createClient } from '@/lib/supabase/server';

export const metadata = {
  title: 'Delete account | Ilm AI Online',
  description: 'Request deletion of your Ilm AI Online account and associated personal data, even without signing in.',
};
export const dynamic = 'force-dynamic';

export default async function Page() {
  const contact = deletionContactEmail(process.env.PRIVACY_CONTACT_EMAIL);
  let verifiedEmail: string | null = null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user?.email_confirmed_at && data.user.email) verifiedEmail = data.user.email;
  } catch {
    // The public email request option remains available during auth outages.
  }

  return <main className="min-h-dvh bg-background">
    <header className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-5">
      <Logo /><Link href="/privacy" className="btn-outline text-sm">Privacy policy</Link>
    </header>
    <article className="mx-auto max-w-2xl space-y-6 px-5 pb-14 pt-7">
      <div className="space-y-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10 text-danger"><Trash2 aria-hidden className="h-6 w-6" /></div>
        <h1 className="text-3xl font-extrabold tracking-tight">Delete your Ilm AI account</h1>
        <p className="leading-relaxed text-muted-foreground">Ilm AI Online (Android app and ilmai.online website). Request permanent deletion of your account and associated personal data. You do not need to install the app or sign in to send an email request.</p>
      </div>
      <section aria-labelledby="request-heading" className="card space-y-4 p-5 sm:p-6">
        <h2 id="request-heading" className="text-xl font-bold">Request account deletion</h2>
        {verifiedEmail ? <AccountDeletionRequest email={verifiedEmail} /> : <div className="space-y-2">
          <p className="text-sm text-muted-foreground">If you can access your account, sign in to submit a verified account request online.</p>
          <Link className="btn-outline w-full" href="/login?next=%2Fdelete-account">Sign in to request deletion</Link>
        </div>}
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="font-semibold">Request by email — no sign-in needed</h3>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>Open the email request below or write to <strong className="break-all text-foreground">{contact}</strong> from your account&apos;s email address, if possible.</li>
            <li>Use the subject “Ilm AI account deletion request”, include your account email, and ask to delete the account and associated data.</li>
            <li>Send the email. Support will confirm ownership, explain any linked-account or billing implications, and process the request. Never send passwords, verification codes or payment credentials.</li>
          </ol>
          <a href={deletionMailto(contact)} className="btn-primary w-full !py-3"><Mail aria-hidden className="h-4 w-4" />Request deletion by email</a>
          <p className="text-xs text-muted-foreground">If no email app opens, copy the address above and send the request using your email provider. Clicking the email button does not send a request automatically.</p>
        </div>
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="font-bold">What happens to your data</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>Account and profile details, settings, saved conversations, messages, projects, uploaded files, generated content and other personal data associated with your account are included in the deletion request.</li>
          <li>Ilm AI Online and Ilm AI Study share authentication and wallet records. Support will confirm the impact on both services, subscriptions and any shared school or college records before completing deletion.</li>
          <li>Uninstalling the app, signing out or cancelling a plan does not delete the account. If a recurring subscription is active, follow the billing cancellation instructions as part of the deletion process to prevent future charges.</li>
        </ul>
      </section>
      <section className="card space-y-3 p-5">
        <div className="flex items-center gap-2"><ShieldCheck aria-hidden className="h-5 w-5 text-primary" /><h2 className="font-bold">Data that may be retained</h2></div>
        <p className="text-sm leading-relaxed text-muted-foreground">We may keep necessary payment, tax, dispute, fraud-prevention and security records for the period required by applicable obligations. Backup copies may remain until the applicable backup retention cycle expires. Support will explain the applicable records and retention period when processing your request; these exceptions do not keep your account active.</p>
        <p className="text-sm leading-relaxed text-muted-foreground">After verified deletion is completed, the removed account and data cannot be recovered. You will receive confirmation from support. See our <Link href="/privacy" className="font-semibold text-primary hover:underline">Privacy Policy</Link> for more details.</p>
      </section>
      <Link href="/contact" className="text-sm font-semibold text-primary hover:underline">Contact support</Link>
    </article>
  </main>;
}
