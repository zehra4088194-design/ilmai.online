'use client';

import { useRef, useState } from 'react';
import { isTurnstileEnabled, TurnstileCaptcha } from '@/components/TurnstileCaptcha';

type Bridge = Window & { ReactNativeWebView?: { postMessage: (message: string) => void } };

/** Only the challenge is hosted here. Email/password/session credentials never enter this page. */
export function NativeVerification({ action, flow, nonce, signupEnabled }: {
  action: 'login' | 'signup' | 'password_reset';
  flow: 'email' | 'google';
  nonce: string;
  signupEnabled: boolean;
}) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);
  const pending = useRef(false);

  function send(status: 'token' | 'verified' | 'disabled' | 'error', data?: { token?: string; message?: string }) {
    const bridge = (window as Bridge).ReactNativeWebView;
    if (!bridge) throw new Error('Open this security check from the Ilm AI Android app.');
    bridge.postMessage(JSON.stringify({ type: 'ilmai-native-verification', nonce, action, flow, status, ...data }));
  }

  async function complete() {
    if (pending.current || (signupEnabled && isTurnstileEnabled && !token)) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      if (!signupEnabled) { send('error', { message: 'New sign-ups are temporarily closed.' }); return; }
      if (!isTurnstileEnabled) { send('disabled'); return; }
      if (flow === 'google') {
        const res = await fetch('/api/auth/turnstile/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, action }),
        });
        if (!res.ok) throw new Error('Security verification failed. Complete the check again.');
        send('verified');
      } else {
        // Supabase Auth validates and consumes this token with the actual email action.
        send('token', { token });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to verify. Try again.');
    } finally {
      setToken(''); setResetNonce((n) => n + 1);
      setBusy(false); pending.current = false;
    }
  }

  return <main className="mx-auto max-w-md space-y-4 p-5">
    <h1 className="text-xl font-bold">Security verification</h1>
    <p className="text-sm text-muted-foreground">Complete this check, then return to Ilm AI. Your sign-in details stay in the app.</p>
    {!signupEnabled ? <p className="text-sm text-danger">New sign-ups are temporarily closed.</p>
      : isTurnstileEnabled ? <TurnstileCaptcha action={action} onToken={setToken} resetNonce={resetNonce} /> : null}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <button type="button" className="btn-primary w-full" disabled={busy || (signupEnabled && isTurnstileEnabled && !token)}
      onClick={() => void complete()}>{busy ? 'Verifying…' : 'Continue to app'}</button>
    {signupEnabled && isTurnstileEnabled ? <button className="btn-outline w-full" type="button" disabled={busy} onClick={() => { setToken(''); setResetNonce((n) => n + 1); setError(null); }}>Retry verification</button> : null}
  </main>;
}
