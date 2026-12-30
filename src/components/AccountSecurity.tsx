'use client';

import { useRef, useState } from 'react';
import { KeyRound, Loader2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { authAppOrigin, authCallbackPath } from '@/lib/auth-redirect';
import { finishCaptchaAttempt } from '@/lib/captcha-attempt';
import { TurnstileCaptcha, isTurnstileEnabled } from '@/components/TurnstileCaptcha';

export function AccountSecurity({ accountId, email }: { accountId: string; email: string | null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const [resetNonce, setResetNonce] = useState(0);
  const inFlight = useRef(false);

  async function sendChangeLink(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || sent || !email || (isTurnstileEnabled && !captchaToken)) return;
    inFlight.current = true;
    setBusy(true); setError(null);
    let captchaSent = false;
    let succeeded = false;
    try {
      const auth = createClient().auth;
      const { data, error } = await auth.getUser();
      if (error || data.user?.id !== accountId || !data.user.email_confirmed_at ||
          data.user.email?.toLowerCase() !== email.toLowerCase()) {
        throw new Error('Please sign in again with your verified account.');
      }
      captchaSent = isTurnstileEnabled;
      const result = await auth.resetPasswordForEmail(data.user.email, {
        redirectTo: `${authAppOrigin(location.origin)}${authCallbackPath('/reset-password')}`,
        ...(isTurnstileEnabled ? { captchaToken } : {}),
      });
      if (result.error) throw new Error('Unable to send a password change email. Please try again later.');
      succeeded = true;
      setSent(true);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to send a password change email.');
    } finally {
      inFlight.current = false;
      setBusy(false);
      finishCaptchaAttempt({
        sent: captchaSent, succeeded,
        clear: () => setCaptchaToken(''),
        reset: () => setResetNonce((value) => value + 1),
      });
    }
  }

  return <>
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2"><KeyRound aria-hidden className="h-4 w-4 text-primary" /><p className="text-sm font-semibold">Change password</p></div>
      <p className="text-xs leading-relaxed text-muted-foreground">Verify your email first, then choose and confirm your new password. This changes the password for your shared Ilm AI Online and Study account, including email sign-in for Google-linked accounts.</p>
      {sent ? <p role="status" className="rounded-lg bg-accent p-3 text-sm text-accent-foreground">Check your inbox and spam folder for the password change link. Open it in this browser to choose your new password.</p> : open ? (
        <form onSubmit={sendChangeLink} aria-busy={busy} className="space-y-3">
          <p className="break-all text-sm">Send to <strong>{email}</strong></p>
          {isTurnstileEnabled && <TurnstileCaptcha action="password_reset" onToken={setCaptchaToken} resetNonce={resetNonce} />}
          {error && <p role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy || !email || (isTurnstileEnabled && !captchaToken)}>
              {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}Send password change email
            </button>
            <button type="button" className="btn-outline" disabled={busy} onClick={() => { setOpen(false); setError(null); setCaptchaToken(''); }}>Cancel</button>
          </div>
        </form>
      ) : <button type="button" className="btn-outline" disabled={!email} onClick={() => setOpen(true)}>Change password</button>}
      {!email && <p className="text-xs text-muted-foreground">A verified account email is needed. <Link href="/forgot-password" className="text-primary hover:underline">Recover account access</Link>.</p>}
    </div>
    <div className="rounded-xl border border-danger/30 p-3">
      <div className="flex items-center gap-2"><Trash2 aria-hidden className="h-4 w-4 text-danger" /><p className="text-sm font-semibold">Delete account</p></div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Request permanent deletion of your account and associated data. Review the consequences for your shared account before submitting.</p>
      <Link className="btn-outline mt-3 border-danger/40 text-danger" href="/delete-account">Delete account</Link>
    </div>
  </>;
}
