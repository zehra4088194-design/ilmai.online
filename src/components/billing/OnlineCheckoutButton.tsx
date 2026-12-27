'use client';
import { useState, useRef } from 'react';
import { ArrowRight } from 'lucide-react';

export function OnlineCheckoutButton({ planId, label, className, fallbackHref }: { planId:string; label:string; className:string; fallbackHref:string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clickLock = useRef(false);
  async function start() {
    if (clickLock.current) return;
    clickLock.current = true; setBusy(true); setError('');
    try {
      const r = await fetch('/api/billing/shared-checkout', { method:'POST', credentials:'same-origin',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({planId}), redirect:'error', cache:'no-store' });
      const data = await r.json();
      if (!r.ok) throw new Error(r.status === 409 ? 'A paid membership is already active.' : 'Could not start checkout. Try again or use the secure Study checkout.');
      const url = new URL(data.url);
      if (url.origin !== 'https://ilmai.study' || url.pathname !== '/checkout' || url.username || url.password ||
          !/^txn_[a-zA-Z0-9]{16,64}$/.test(url.searchParams.get('transaction_id') || '') || url.searchParams.get('source') !== 'online') throw new Error('Invalid checkout response.');
      window.location.assign(url.toString());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout unavailable.');
      clickLock.current = false; setBusy(false);
    }
  }
  return <div><button type="button" onClick={start} disabled={busy} className={className}>{busy ? 'Opening secure checkout…' : label}<ArrowRight className="h-4 w-4" /></button>
    {error && <div role="alert" className="mt-2 text-sm text-muted-foreground">{error}<br/><a className="underline" href={fallbackHref}>Continue on Study (sign-in may be required)</a></div>}</div>;
}
