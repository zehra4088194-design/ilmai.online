'use client';

import { useRef, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

export function AccountDeletionRequest({ email }: { email: string }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!agreed || inFlight.current || sent) return;
    inFlight.current = true;
    setBusy(true); setError(null);
    try {
      const response = await fetch('/api/account/deletion-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(response.status === 401
        ? 'Your session expired. Sign in again or use the email option below.'
        : 'We could not deliver the request automatically. Use the email option below, or try again.');
      const result = await response.json();
      if (result.status !== 'submitted') throw new Error('Submission could not be confirmed. Use the email option below.');
      setSent(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Request could not be submitted. Please use email below.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (sent) return <div role="status" className="rounded-xl border border-border bg-muted p-4 text-sm">
    <p className="font-bold">Deletion request submitted</p>
    <p className="mt-2 text-muted-foreground">Support will contact {email} to verify the request and complete deletion. Your account has not been deleted yet.</p>
  </div>;

  return <form onSubmit={submit} className="space-y-3" aria-busy={busy}>
    <p className="text-sm text-muted-foreground">Requesting deletion for <strong className="break-all text-foreground">{email}</strong>.</p>
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} disabled={busy} required />
      <span>I request deletion of my account and associated personal data. I understand the account and shared wallet may also be affected in Ilm AI Study, and completed deletion is permanent.</span>
    </label>
    {error && <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
    <button type="submit" disabled={!agreed || busy} className="btn-outline w-full border-danger/40 !py-3 text-danger">
      {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Trash2 aria-hidden className="h-4 w-4" />}
      Submit account deletion request
    </button>
  </form>;
}
