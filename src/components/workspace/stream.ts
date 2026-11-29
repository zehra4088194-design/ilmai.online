/** Client-side helpers for the workspace API (no secrets; every route authenticates with the user's session cookie). */
export async function postJson<T = unknown>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Request failed (${r.status})`);
  return j as T;
}

/** Reads a newline-delimited JSON stream and calls onEvent for each complete line. Partial lines are buffered; junk lines are skipped. */
export async function streamNdjson<E>(url: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal });
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}));
    throw new Error((j as { error?: string }).error ?? `Request failed (${r.status})`);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const emit = (line: string) => { const s = line.trim(); if (!s) return; try { onEvent(JSON.parse(s) as E); } catch { /* ignore malformed line */ } };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i = buf.indexOf('\n');
    while (i >= 0) { emit(buf.slice(0, i)); buf = buf.slice(i + 1); i = buf.indexOf('\n'); }
  }
  if (buf) emit(buf);
}

export const parentPath = (p: string) => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : p.slice(0, i) || '.'; };
export const joinPath = (dir: string, name: string) => (dir === '.' || dir === '' ? name : `${dir.replace(/\/+$/, '')}/${name}`);
export const fmtBytes = (n?: number) => (n === undefined ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
