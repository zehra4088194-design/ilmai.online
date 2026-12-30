'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, Mail } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { finishCaptchaAttempt } from '@/lib/captcha-attempt';
import { TurnstileCaptcha, isTurnstileEnabled } from '@/components/TurnstileCaptcha';
import { createClient } from '@/lib/supabase/client';
import { safeAuthRedirect } from '@/lib/auth-redirect';
import { requestSignupConfirmation, verifySignupCode } from '@/lib/signup-confirmation';

const RESEND_DELAY_SECONDS = 60;

export function SignupConfirmation({ email, next, onBack }: { email: string; next: string; onBack: () => void }) {
  const router = useRouter();
  const destination = safeAuthRedirect(next);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'verify' | 'resend' | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(RESEND_DELAY_SECONDS);
  const [resendOpen, setResendOpen] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetNonce, setCaptchaResetNonce] = useState(0);

  // The original tab can be revisited after confirming the email in another tab.
  // Only continue if the server confirms the signed-in user matches this request.
  useEffect(() => {
    let active = true;
    async function checkSession() {
      if (inFlight.current || document.visibilityState === 'hidden') return;
      try {
        const auth = createClient().auth;
        // Avoid calling getUser without a local session: some Auth clients clear
        // the PKCE verifier on a missing-session error, breaking the email link.
        const { data: sessionData } = await auth.getSession();
        if (!active || !sessionData.session) return;
        const { data, error } = await auth.getUser();
        if (active && !inFlight.current && !error && data.user?.email?.toLowerCase() === email.toLowerCase()) {
          router.replace(destination);
          router.refresh();
        }
      } catch {
        // A missing/expired session should leave the confirmation screen available.
      }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') void checkSession(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    void checkSession();
    return () => {
      active = false;
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [email, destination, router]);

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((remaining) => Math.max(remaining - 1, 0)), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy('verify'); setError(null); setNotice(null);
    try {
      await verifySignupCode(email, code);
      setCode('');
      router.replace(destination);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify your code. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function resend(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || seconds > 0 || !resendOpen) return;
    if (isTurnstileEnabled && !captchaToken) {
      setError('Please complete the security check first.');
      return;
    }
    inFlight.current = true;
    setBusy('resend'); setError(null); setNotice(null);
    let succeeded = false;
    try {
      await requestSignupConfirmation(email, destination, location.origin, isTurnstileEnabled ? captchaToken : undefined);
      succeeded = true;
      setCode('');
      setResendOpen(false);
      setSeconds(RESEND_DELAY_SECONDS);
      setNotice('If confirmation is still needed, a new email will be sent. Use the latest code or link.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request another email. Please try again later.');
    } finally {
      inFlight.current = false;
      setBusy(null);
      finishCaptchaAttempt({
        sent: isTurnstileEnabled, succeeded,
        clear: () => setCaptchaToken(''),
        reset: () => setCaptchaResetNonce((value) => value + 1),
      });
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <section className="glass w-full max-w-md rounded-3xl p-7 shadow-soft sm:p-9">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <Logo />
          <Mail aria-hidden="true" className="mt-2 h-10 w-10 text-primary" />
          <h1 className="text-2xl font-extrabold tracking-tight">Verify your email</h1>
          <p className="text-sm text-muted-foreground">If your address needs confirmation, check your inbox and spam folder for an email sent to</p>
          <p className="max-w-full break-all font-semibold">{email}</p>
          <p className="text-sm text-muted-foreground">Enter the verification code from your email, or use its confirmation link. Older emails may contain only a link.</p>
        </div>

        <form onSubmit={verify} className="space-y-3" aria-busy={busy === 'verify'}>
          <label className="block space-y-2 text-sm font-medium">
            Verification code
            <input className="input text-center text-lg tracking-widest" name="verification-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" minLength={6} maxLength={10} placeholder="000000" value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 10))} required disabled={!!busy} />
          </label>
          <button type="submit" className="btn-primary w-full !py-3" disabled={!!busy || !/^\d{6,10}$/.test(code)}>
            {busy === 'verify' && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
            Verify code
          </button>
        </form>

        {error && <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
        {notice && <p role="status" className="mt-3 rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">{notice}</p>}

        <div className="mt-4 space-y-3">
          {resendOpen ? (
            <form onSubmit={resend} className="space-y-3" aria-busy={busy === 'resend'}>
              {isTurnstileEnabled && <TurnstileCaptcha action="signup" onToken={setCaptchaToken} resetNonce={captchaResetNonce} />}
              <button type="submit" className="btn-outline w-full !py-3" disabled={!!busy || seconds > 0 || (isTurnstileEnabled && !captchaToken)}>
                {busy === 'resend' && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
                Send another confirmation email
              </button>
              <button type="button" className="w-full text-sm text-muted-foreground hover:underline" disabled={!!busy} onClick={() => { setResendOpen(false); setCaptchaToken(''); setError(null); }}>Cancel resend</button>
            </form>
          ) : (
            <button type="button" className="btn-outline w-full !py-3" disabled={!!busy || seconds > 0} onClick={() => { setResendOpen(true); setError(null); setNotice(null); }}>
              {seconds > 0 ? `Resend code in ${seconds}s` : 'Resend code'}
            </button>
          )}
          <p className="text-center text-sm text-muted-foreground">Already registered or verified? Sign in using your original method, including Google.</p>
          <Link className="btn-outline w-full !py-3" href={`/login?next=${encodeURIComponent(destination)}`}>Continue to sign in</Link>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm">
            <Link className="text-primary hover:underline" href="/forgot-password">Forgot password?</Link>
            <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={!!busy} onClick={onBack}>Use a different email</button>
          </div>
        </div>
      </section>
    </main>
  );
}
