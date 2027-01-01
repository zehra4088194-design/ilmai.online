'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import { Logo } from '@/components/ui/Logo';
import { recoveryAction } from '@/lib/recovery-client';
import { finishCaptchaAttempt } from '@/lib/captcha-attempt';
import { isTurnstileEnabled, TurnstileCaptcha } from '@/components/TurnstileCaptcha';

type Mode = 'request' | 'verify' | 'update';
export function PasswordForm({ mode }: { mode: Mode }) {
  const searchParams = useSearchParams();
  const reducedMotion = useReducedMotion();
  const inFlight = useRef(false);
  const resendAfter = useRef(0);
  const [step, setStep] = useState<Mode>(mode);
  const isRequest = step === 'request';
  const isVerify = step === 'verify';
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(searchParams.has('error') ? 'Your reset link may be invalid or expired. Enter the code from your email or request a new one.' : null);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetNonce, setCaptchaResetNonce] = useState(0);

  function switchStep(next: Mode) {
    setStep(next); setError(null); setCode(''); setCaptchaToken('');
    setCaptchaResetNonce((value)=>value+1);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || done) return;
    if (isRequest && Date.now() < resendAfter.current) {
      setError('Please wait at least 60 seconds before requesting another email.');
      return;
    }
    if (isRequest && isTurnstileEnabled && !captchaToken) {
      setError('Please complete the security check first.');
      return;
    }
    inFlight.current = true;
    setBusy(true); setError(null);
    let captchaSent = false;
    let succeeded = false;
    try {
      if (isRequest) {
        const address = z.string().trim().email('Enter a valid email address.').parse(email);
        captchaSent = isTurnstileEnabled;
        await recoveryAction({action:'request',email:address,...(isTurnstileEnabled?{captchaToken}:{})});
        resendAfter.current=Date.now()+60_000; setSent(true); setStep('verify');
      } else if(isVerify) {
        const address=z.string().trim().email('Enter a valid email address.').parse(email);
        const token=z.string().regex(/^\d{6}$/,'Enter the six-digit code from your recovery email.').parse(code.trim());
        await recoveryAction({action:'verify',email:address,code:token});
        setCode('');
        // Full navigation ensures SSR reads the newly verified cookie instead of a cached route.
        window.location.assign('/reset-password');
      } else {
        z.string().min(8, 'Use at least 8 characters for your password.').parse(password);
        if (password !== confirmation) throw new Error('Passwords do not match.');
        await recoveryAction({action:'update',password,confirmation});
        setPassword(''); setConfirmation(''); setDone(true);
      }
      succeeded = true;
    } catch (e) {
      setError(e instanceof z.ZodError ? e.issues[0].message : e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
      finishCaptchaAttempt({sent:captchaSent,succeeded,clear:()=>setCaptchaToken(''),reset:()=>setCaptchaResetNonce((value)=>value+1)});
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <motion.div initial={reducedMotion ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reducedMotion ? 0 : 0.3 }} className="glass w-full max-w-md rounded-3xl p-7 shadow-soft sm:p-9">
        <div className="mb-7 flex flex-col items-center gap-2 text-center">
          <Logo />
          <h1 className="mt-3 text-2xl font-extrabold">{isRequest ? 'Forgot your password?' : isVerify ? 'Enter your recovery code' : 'Choose a new password'}</h1>
          <p className="text-sm text-muted-foreground">{isRequest ? 'We will email you a secure reset link and code.' : isVerify ? 'Use the email address and six-digit code from your recovery email. You can do this on any device.' : 'Use at least 8 characters.'}</p>
        </div>
        {done ? (
          <div role="status" className="space-y-4 text-center text-sm">
            <p>Your password has been updated.</p>
            <Link className="btn-primary w-full" href="/chat">Continue to chat</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
            {sent && isVerify && <p role="status" className="text-sm text-muted-foreground">If an account exists for that email, check your inbox and spam folder for the reset link or code.</p>}
            {isRequest || isVerify ? (
              <>
                <label className="block space-y-1 text-sm font-medium">Email
                  <input className="input" type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={busy} />
                </label>
                {isVerify && <label className="block space-y-1 text-sm font-medium">Recovery code
                  <input className="input tracking-widest" type="text" name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e)=>setCode(e.target.value.replace(/[^0-9]/g,'').slice(0,6))} required disabled={busy} />
                </label>}
              </>
            ) : (
              <>
                <label className="block space-y-1 text-sm font-medium">New password
                  <input className="input" type="password" name="password" autoComplete="new-password" minLength={8} maxLength={1024} value={password} onChange={(e) => setPassword(e.target.value)} required disabled={busy} />
                </label>
                <label className="block space-y-1 text-sm font-medium">Confirm new password
                  <input className="input" type="password" name="confirmation" autoComplete="new-password" minLength={8} maxLength={1024} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required disabled={busy} />
                </label>
              </>
            )}
            {isRequest && isTurnstileEnabled && <TurnstileCaptcha action="password_reset" onToken={setCaptchaToken} resetNonce={captchaResetNonce} />}
            {error && <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
            <button className="btn-primary w-full !py-3" disabled={busy || (isRequest && isTurnstileEnabled && !captchaToken)}>
              {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
              {isRequest ? 'Send reset email' : isVerify ? 'Verify recovery code' : 'Update password'}
            </button>
            {isRequest && <button type="button" className="btn-outline w-full" onClick={()=>switchStep('verify')} disabled={busy}>I already have a recovery code</button>}
            {isVerify && <button type="button" className="btn-outline w-full" onClick={()=>switchStep('request')} disabled={busy}>Request a new email</button>}
            <p className="text-center text-sm"><Link className="text-primary hover:underline" href={isRequest || isVerify ? '/login' : '/forgot-password'}>{isRequest || isVerify ? 'Back to sign in' : 'Request a new reset email'}</Link></p>
          </form>
        )}
      </motion.div>
    </main>
  );
}
