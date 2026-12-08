'use client';
import { useState } from 'react';
import { api } from '@/lib/client-api';

type ProbeResult = { ok: boolean; steps: { prefix: string; operation: string; ok: boolean; code?: string; message?: string }[] };

export function B2StorageCheck() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [error, setError] = useState('');
  async function run() {
    if (busy) return;
    setBusy(true); setResult(null); setError('');
    try { setResult(await api<ProbeResult>('/api/admin/media/check', 'POST', {})); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Storage test failed.'); }
    finally { setBusy(false); }
  }
  return <section className="card mb-4 space-y-3 p-4 text-sm">
    <h2 className="font-semibold">Backblaze connection test</h2>
    <p className="text-muted-foreground">Tests small private writes, metadata, reads and exact-version cleanup in the staging and attachment prefixes. No user files or database records are modified.</p>
    <button type="button" className="btn-primary" onClick={() => void run()} disabled={busy}>{busy ? 'Testing B2…' : 'Run storage test'}</button>
    <div role="status" aria-live="polite">
      {error && <p className="text-destructive">{error}</p>}
      {result && <><p className="font-medium">{result.ok ? 'All storage checks passed.' : 'Storage test found a problem.'}</p>
        <ul className="mt-2 space-y-1">{result.steps.map((step) => <li key={`${step.prefix}:${step.operation}`}><b>{step.ok ? 'PASS' : 'FAIL'} · {step.prefix} · {step.operation}</b>{step.code && <span> — {step.code}</span>}{step.message && <p className="text-muted-foreground">{step.message}</p>}</li>)}</ul></>}
    </div>
  </section>;
}
