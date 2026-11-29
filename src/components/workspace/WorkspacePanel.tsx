'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, Download, ExternalLink, Eye, FileText, Folder, Loader2, Play, RefreshCw, Sparkles, Square, Terminal as TerminalIcon, Trash2, Upload, X, Code2 } from 'lucide-react';
import { api } from '@/lib/client-api';
import { useToast } from '@/components/providers';
import { fmtBytes, joinPath, parentPath, postJson, streamNdjson } from './stream';

type Status = 'none' | 'creating' | 'running' | 'paused' | 'resuming' | 'restoring' | 'expired' | 'error' | 'deleted';
type Workspace = { id: string; status: Status; error: string | null; lastCheckpointAt: string | null; usage: { computeSeconds: number; storageBytes: number; limitStorageBytes: number } };
type Entry = { name: string; path: string; kind: 'file' | 'dir' | 'symlink'; size?: number };
type ExecEvent = { type: 'start'; processId: string } | { type: 'stdout' | 'stderr'; data: string } | { type: 'exit'; code: number; durationMs?: number } | { type: 'error'; message: string };
type AgentEvent = { type: 'assistant'; text: string } | { type: 'tool_call'; name: string; args: unknown } | { type: 'tool_result'; name: string; result: { ok?: boolean; exit_code?: number; error?: string } } | { type: 'done'; hitLimit: boolean } | { type: 'error'; message: string };
type Tab = 'ai' | 'terminal' | 'files' | 'editor' | 'preview';

const LABEL: Record<Status, string> = { none: 'Not started', creating: 'Creating Linux workspace…', running: 'Connected', paused: 'Paused', resuming: 'Resuming…', restoring: 'Restoring files…', expired: 'Expired', error: 'Error', deleted: 'Deleted' };
const BUSY = new Set<Status>(['creating', 'resuming', 'restoring']);
const TABS: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: 'ai', label: 'AI', icon: Sparkles }, { id: 'terminal', label: 'Terminal', icon: TerminalIcon }, { id: 'files', label: 'Files', icon: Folder },
  { id: 'editor', label: 'Editor', icon: Code2 }, { id: 'preview', label: 'Preview', icon: Eye },
];

/** Side panel next to the normal chat. The chat itself is untouched; this only talks to /api/workspaces/**. */
export function WorkspacePanel({ open, onClose, conversationId, model }: { open: boolean; onClose: () => void; conversationId: string | null; model: string }) {
  const toast = useToast();
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('ai');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const started = useRef<string | null>(null);

  const connect = useCallback(async () => {
    if (!conversationId) return;
    setLoading(true); setError(null);
    try { setWs((await api<{ workspace: Workspace }>(`/api/workspaces/by-conversation/${conversationId}`, 'POST', {})).workspace); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not open the workspace'); }
    finally { setLoading(false); }
  }, [conversationId]);

  // One ensure call per conversation per open; switching tabs never re-creates anything.
  useEffect(() => {
    if (!open || !conversationId || started.current === conversationId) return;
    started.current = conversationId; setWs(null); void connect();
  }, [open, conversationId, connect]);

  useEffect(() => {
    if (!ws || !BUSY.has(ws.status)) return;
    const t = setInterval(() => { api<{ workspace: Workspace }>(`/api/workspaces/${ws.id}`, 'GET').then((r) => setWs(r.workspace)).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Status check failed')); }, 2500);
    return () => clearInterval(t);
  }, [ws]);

  const ready = ws?.status === 'running';
  const openFile = (p: string) => { setOpenPath(p); setTab('editor'); };

  return (
    <AnimatePresence>
      {open && (
        <motion.aside initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'tween', duration: 0.22 }}
          className="fixed inset-y-0 right-0 z-[65] flex w-full flex-col border-l border-border bg-background shadow-2xl sm:w-[540px] lg:w-[680px]" aria-label="AI Workspace">
          <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
            <TerminalIcon className="h-4 w-4 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">AI Workspace</p>
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className={`h-2 w-2 rounded-full ${ready ? 'bg-success' : ws && BUSY.has(ws.status) ? 'bg-warning' : 'bg-muted-foreground'}`} />
                {ws ? LABEL[ws.status] : loading ? 'Connecting…' : 'Not connected'}
                {ws?.lastCheckpointAt ? ` · saved ${new Date(ws.lastCheckpointAt).toLocaleTimeString()}` : ''}
              </p>
            </div>
            {ws && ready && <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => void postJson(`/api/workspaces/${ws.id}/checkpoint`, {}).then(() => toast('Workspace saved', 'ok')).catch((e: Error) => toast(e.message, 'err'))}>Save now</button>}
            <button type="button" onClick={onClose} aria-label="Close workspace" className="grid h-8 w-8 place-items-center rounded-full hover:bg-muted"><X className="h-4 w-4" /></button>
          </header>

          {!conversationId ? (
            <p className="p-4 text-sm text-muted-foreground">Send a message first. Each chat gets its own Linux workspace, created when you open it here.</p>
          ) : (
            <>
              {(error || ws?.status === 'error') && (
                <div className="m-3 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
                  <span className="min-w-0 flex-1">{error ?? ws?.error ?? 'The workspace failed to start.'}</span>
                  <button type="button" className="shrink-0 font-semibold underline" onClick={() => void connect()}>Retry</button>
                </div>
              )}
              <nav className="flex shrink-0 gap-1 overflow-x-auto px-3 pt-2">
                {TABS.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" onClick={() => setTab(id)}
                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${tab === id ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card text-muted-foreground'}`}>
                    <Icon className="h-3.5 w-3.5" />{label}
                  </button>
                ))}
              </nav>
              <div className="min-h-0 flex-1 p-3">
                {loading && !ws && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Starting your Linux workspace…</div>}
                {ws && (
                  <>
                    {/* All tabs stay mounted so terminal output and unsaved edits survive tab switches. */}
                    <div className={tab === 'ai' ? 'h-full' : 'hidden'}><AiTab id={ws.id} ready={ready} model={model} /></div>
                    <div className={tab === 'terminal' ? 'h-full' : 'hidden'}><TerminalTab id={ws.id} ready={ready} /></div>
                    <div className={tab === 'files' ? 'h-full' : 'hidden'}><FilesTab id={ws.id} ready={ready} onOpen={openFile} /></div>
                    <div className={tab === 'editor' ? 'h-full' : 'hidden'}><EditorTab id={ws.id} path={openPath} /></div>
                    <div className={tab === 'preview' ? 'h-full' : 'hidden'}><PreviewTab id={ws.id} ready={ready} /></div>
                  </>
                )}
              </div>
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function ErrorLine({ message }: { message: string | null }) { return message ? <p className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">{message}</p> : null; }

function AiTab({ id, ready, model }: { id: string; ready: boolean; model: string }) {
  const [prompt, setPrompt] = useState('');
  const [items, setItems] = useState<{ k: 'user' | 'assistant' | 'tool' | 'system'; t: string; bad?: boolean }[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ac = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [items]);
  const add = (i: { k: 'user' | 'assistant' | 'tool' | 'system'; t: string; bad?: boolean }) => setItems((l) => [...l, i]);

  const onEvent = (e: AgentEvent) => {
    if (e.type === 'assistant') add({ k: 'assistant', t: e.text });
    else if (e.type === 'tool_call') add({ k: 'tool', t: `${e.name} ${JSON.stringify(e.args).slice(0, 200)}` });
    else if (e.type === 'tool_result') add({ k: 'tool', bad: e.result.ok === false, t: e.result.exit_code !== undefined ? `→ exit code ${e.result.exit_code}` : e.result.ok ? '→ ok' : `→ ${e.result.error ?? 'failed'}` });
    else if (e.type === 'done') add({ k: 'system', t: e.hitLimit ? 'Stopped at the step limit.' : 'Finished.' });
    else if (e.type === 'error') setError(e.message);
  };
  const run = async () => {
    const text = prompt.trim(); if (!text || running || !ready) return;
    setPrompt(''); setError(null); setRunning(true); add({ k: 'user', t: text });
    ac.current = new AbortController();
    try { await streamNdjson<AgentEvent>(`/api/workspaces/${id}/agent`, { prompt: text, model, requestId: crypto.randomUUID() }, onEvent, ac.current.signal); }
    catch (e) { if (!ac.current.signal.aborted) setError(e instanceof Error ? e.message : 'The agent stopped'); }
    finally { setRunning(false); }
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto rounded-xl border border-border bg-card p-3 text-sm">
        {items.length === 0 && <p className="text-xs text-muted-foreground">Describe what to build, e.g. “Create a Vite React app, install dependencies and start the dev server”. Model: {model === 'auto' ? 'Auto' : model}.</p>}
        {items.map((i, n) => <p key={n} dir="auto" className={`whitespace-pre-wrap break-words ${i.k === 'user' ? 'font-medium text-primary' : i.k === 'tool' ? `font-mono text-[11px] ${i.bad ? 'text-danger' : 'text-muted-foreground'}` : i.k === 'system' ? 'text-xs text-muted-foreground' : ''}`}>{i.t}</p>)}
        <div ref={end} />
      </div>
      <ErrorLine message={error} />
      <textarea className="input min-h-[64px] resize-none" dir="auto" value={prompt} disabled={!ready || running} onChange={(e) => setPrompt(e.target.value)} placeholder="Ask the AI to work in this workspace"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void run(); } }} />
      <div className="flex gap-2">
        <button type="button" className="btn-primary flex-1" disabled={!ready || running || !prompt.trim()} onClick={() => void run()}>{running ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}{running ? 'Working…' : 'Run'}</button>
        {running && <button type="button" className="btn-outline" onClick={() => ac.current?.abort()}><Square className="h-4 w-4" />Stop</button>}
      </div>
    </div>
  );
}

function TerminalTab({ id, ready }: { id: string; ready: boolean }) {
  const [out, setOut] = useState<{ s: 'o' | 'e' | 'i' | 's'; t: string }[]>([]);
  const [cmd, setCmd] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pid = useRef<string | null>(null);
  const ac = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [out]);
  const push = (s: 'o' | 'e' | 'i' | 's', t: string) => setOut((l) => (l.length > 3000 ? l.slice(-2500) : l).concat({ s, t }));

  const onEvent = (e: ExecEvent) => {
    if (e.type === 'start') pid.current = e.processId;
    else if (e.type === 'stdout') push('o', e.data);
    else if (e.type === 'stderr') push('e', e.data);
    else if (e.type === 'exit') push('s', `\n[exit ${e.code}${e.durationMs !== undefined ? ` · ${(e.durationMs / 1000).toFixed(1)}s` : ''}]\n`);
    else if (e.type === 'error') push('s', `\n[error] ${e.message}\n`);
  };
  const run = async (background = false) => {
    const command = cmd.trim(); if (!command || !ready) return;
    if (running && pid.current) { push('i', command + '\n'); setCmd(''); await postJson(`/api/workspaces/${id}/terminal/input`, { processId: pid.current, data: command + '\n' }).catch((e: Error) => setError(e.message)); return; }
    setCmd(''); setError(null); setRunning(true); pid.current = null; push('i', `$ ${command}\n`);
    ac.current = new AbortController();
    try { await streamNdjson<ExecEvent>(`/api/workspaces/${id}/terminal/exec`, { command, background }, onEvent, ac.current.signal); }
    catch (e) { if (!ac.current.signal.aborted) setError(e instanceof Error ? e.message : 'Command failed'); }
    finally { setRunning(false); pid.current = null; }
  };
  const signal = (kind: 'interrupt' | 'kill') => { if (pid.current) void postJson(`/api/workspaces/${id}/terminal/${kind}`, { processId: pid.current }).then(() => kind === 'interrupt' && push('s', '^C\n')).catch((e: Error) => setError(e.message)); if (kind === 'kill') ac.current?.abort(); };
  const cls = { o: '', e: 'text-danger', i: 'text-primary', s: 'text-muted-foreground' };
  return (
    <div className="flex h-full flex-col gap-2">
      <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-card p-3 font-mono text-xs leading-relaxed">
        {out.length === 0 ? <span className="text-muted-foreground">{ready ? 'Run a command, e.g. node -v or ls -la' : 'Waiting for the workspace…'}</span> : out.map((l, n) => <span key={n} className={cls[l.s]}>{l.t}</span>)}
        <div ref={end} />
      </pre>
      <ErrorLine message={error} />
      <div className="flex gap-2">
        <input className="input font-mono" value={cmd} disabled={!ready} onChange={(e) => setCmd(e.target.value)} placeholder={running ? 'Send input to the running process' : 'Command'} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          onKeyDown={(e) => { if (e.key === 'Enter') void run(); }} />
        <button type="button" className="btn-primary" disabled={!ready || !cmd.trim()} onClick={() => void run()}><Play className="h-4 w-4" />{running ? 'Send' : 'Run'}</button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button type="button" className="btn-outline px-2.5 py-1" disabled={!ready || running || !cmd.trim()} onClick={() => void run(true)} title="Start without waiting (dev servers)">Run in background</button>
        <button type="button" className="btn-outline px-2.5 py-1" disabled={!running} onClick={() => signal('interrupt')}>Ctrl+C</button>
        <button type="button" className="btn-outline px-2.5 py-1" disabled={!running} onClick={() => signal('kill')}>Kill</button>
        <button type="button" className="btn-ghost px-2.5 py-1" disabled={!out.length} onClick={() => void navigator.clipboard.writeText(out.map((l) => l.t).join(''))}>Copy</button>
        <button type="button" className="btn-ghost px-2.5 py-1" disabled={!out.length || running} onClick={() => setOut([])}>Clear</button>
      </div>
    </div>
  );
}

function FilesTab({ id, ready, onOpen }: { id: string; ready: boolean; onOpen: (p: string) => void }) {
  const toast = useToast();
  const [dir, setDir] = useState('.');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ path: string; line: number; text: string }[] | null>(null);
  const load = useCallback(async () => {
    if (!ready) return; setLoading(true); setError(null);
    try { setEntries((await api<{ entries: Entry[] }>(`/api/workspaces/${id}/files?path=${encodeURIComponent(dir)}`, 'GET')).entries); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not list files'); } finally { setLoading(false); }
  }, [id, ready, dir]);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); } };
  const create = (kind: 'file' | 'dir') => { const p = joinPath(dir, name.trim()); void act(async () => { if (kind === 'dir') await postJson(`/api/workspaces/${id}/files/mkdir`, { path: p }); else await postJson(`/api/workspaces/${id}/files/write`, { path: p, content: '' }); setName(''); }); };
  const upload = (f: File | undefined) => { if (!f) return; void act(async () => { const r = await fetch(`/api/workspaces/${id}/files/upload?path=${encodeURIComponent(joinPath(dir, f.name))}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() }); if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Upload failed'); toast('Uploaded', 'ok'); }); };
  const download = (e: Entry) => void act(async () => { const r = await fetch(`/api/workspaces/${id}/files/download`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: e.path }) }); if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Download failed'); const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = e.name; a.click(); URL.revokeObjectURL(url); });
  const search = () => { if (!q.trim()) { setHits(null); return; } setError(null); api<{ hits: { path: string; line: number; text: string }[] }>(`/api/workspaces/${id}/files/search?q=${encodeURIComponent(q.trim())}`, 'GET').then((r) => setHits(r.hits)).catch((e: Error) => setError(e.message)); };
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-1.5 text-xs">
        <button type="button" className="btn-outline px-2 py-1" disabled={dir === '.'} onClick={() => setDir(parentPath(dir))}>↑ Up</button>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">/workspace{dir === '.' ? '' : '/' + dir}</span>
        <button type="button" aria-label="Refresh" className="grid h-7 w-7 place-items-center rounded-full hover:bg-muted" onClick={() => void load()}><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
        <label className="btn-outline cursor-pointer px-2 py-1"><Upload className="h-3.5 w-3.5" />Upload<input type="file" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      <div className="flex gap-2"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search file contents" onKeyDown={(e) => { if (e.key === 'Enter') search(); }} /><button type="button" className="btn-outline" onClick={search}>Search</button></div>
      <ErrorLine message={error} />
      <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-card">
        {hits ? (
          <>
            <button type="button" className="w-full px-3 py-2 text-left text-xs font-semibold underline" onClick={() => { setHits(null); setQ(''); }}>Close search</button>
            {hits.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No matches.</p>}
            {hits.map((h, n) => <button key={n} type="button" onClick={() => onOpen(h.path)} className="block w-full px-3 py-1.5 text-left hover:bg-muted"><span className="block truncate font-mono text-xs">{h.path}:{h.line}</span><span className="block truncate text-[11px] text-muted-foreground">{h.text.trim()}</span></button>)}
          </>
        ) : (
          <>
            {!loading && entries.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">This folder is empty.</p>}
            {entries.map((e) => (
              <div key={e.path} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" onClick={() => (e.kind === 'dir' ? setDir(e.path) : onOpen(e.path))}>
                  {e.kind === 'dir' ? <Folder className="h-4 w-4 shrink-0 text-primary" /> : <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate">{e.name}</span><span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{e.kind === 'dir' ? '' : fmtBytes(e.size)}</span>
                </button>
                {e.kind === 'file' && <button type="button" aria-label={`Download ${e.name}`} className="grid h-7 w-7 place-items-center rounded-full hover:bg-background" onClick={() => download(e)}><Download className="h-3.5 w-3.5" /></button>}
                <button type="button" aria-label={`Delete ${e.name}`} className="grid h-7 w-7 place-items-center rounded-full text-danger hover:bg-background" onClick={() => { if (window.confirm(`Delete ${e.name}?`)) void act(() => postJson(`/api/workspaces/${id}/files/delete`, { path: e.path })); }}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="flex gap-2"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New file or folder name" autoCapitalize="none" spellCheck={false} />
        <button type="button" className="btn-outline" disabled={!ready || !name.trim()} onClick={() => create('file')}>File</button>
        <button type="button" className="btn-outline" disabled={!ready || !name.trim()} onClick={() => create('dir')}>Folder</button></div>
    </div>
  );
}

function EditorTab({ id, path }: { id: string; path: string | null }) {
  const [file, setFile] = useState<{ path: string; content: string; size: number; truncated?: boolean; binary?: boolean; version?: string } | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const load = useCallback(async () => {
    if (!path) return; setError(null); setSaved(false);
    try { const f = await api<NonNullable<typeof file>>(`/api/workspaces/${id}/files/content?path=${encodeURIComponent(path)}`, 'GET'); setFile(f); setText(f.content); }
    catch (e) { setFile(null); setError(e instanceof Error ? e.message : 'Could not open the file'); }
  }, [id, path]);
  useEffect(() => { void load(); }, [load]);
  if (!path) return <p className="text-xs text-muted-foreground">Open a file from the Files tab to edit it.</p>;
  const readOnly = !!file && (!!file.truncated || !!file.binary);
  const dirty = !!file && text !== file.content;
  const save = async () => {
    if (!file || readOnly) return; setSaving(true); setError(null);
    try { const r = await postJson<{ version?: string }>(`/api/workspaces/${id}/files/write`, { path: file.path, content: text, version: file.version }); setFile({ ...file, content: text, version: r.version ?? file.version }); setSaved(true); }
    catch (e) { setError(e instanceof Error ? e.message : 'Save failed'); } finally { setSaving(false); }
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><p className="truncate font-mono text-xs font-semibold">{path}{dirty ? ' •' : ''}</p>
          {file && <p className="text-[11px] text-muted-foreground">{fmtBytes(file.size)}{readOnly ? ' · read-only (large or binary file)' : saved && !dirty ? ' · saved' : ''}</p>}</div>
        <button type="button" className="btn-outline px-2.5 py-1 text-xs" onClick={() => void load()}>Reload</button>
        <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={!dirty || readOnly || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      <ErrorLine message={error} />
      <textarea className="input min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed" value={text} readOnly={readOnly} spellCheck={false} autoCapitalize="none" onChange={(e) => { setText(e.target.value); setSaved(false); }}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); } }} aria-label={`Editing ${path}`} />
    </div>
  );
}

function PreviewTab({ id, ready }: { id: string; ready: boolean }) {
  const [port, setPort] = useState('3000');
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) { setError('Enter a port between 1024 and 65535.'); return; }
    setBusy(true); setError(null);
    try { setUrl((await postJson<{ url: string }>(`/api/workspaces/${id}/preview`, { port: n })).url); }
    catch (e) { setError(e instanceof Error ? e.message : 'Preview failed'); } finally { setBusy(false); }
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <p className="text-xs text-muted-foreground">Start a dev server in the Terminal (run in background, bind to 0.0.0.0), then enter its port.</p>
      <div className="flex gap-2"><input className="input w-28" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} aria-label="Port" />
        <button type="button" className="btn-primary" disabled={!ready || busy} onClick={() => void start()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}Load preview</button>
        {url && <a className="btn-outline" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open</a>}</div>
      <ErrorLine message={error} />
      {url ? <iframe title="Live preview" src={url} className="min-h-0 flex-1 rounded-xl border border-border bg-white" sandbox="allow-scripts allow-forms allow-same-origin allow-popups" /> : <div className="grid min-h-0 flex-1 place-items-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">No preview loaded</div>}
    </div>
  );
}
