import type { FileEntry, RunOptions, RunResult, SandboxDriver, SandboxHandle } from '@/lib/workspace/driver';
import type { ArchiveStore, Db, WorkspaceDeps } from '@/lib/workspace/types';
import { parseWorkspaceConfig } from '@/lib/workspace/config';

type Row = Record<string, unknown>;
/** Minimal in-memory stand-in for the supabase-js query builder (single-threaded, so each op is atomic like a DB statement). */
export class FakeDb {
  tables: Record<string, Row[]> = { conversations: [], workspaces: [], workspace_events: [] };
  private seq = 0;
  from(table: string) { return new Q(this, table); }
  rows(t: string) { return (this.tables[t] ??= []); }
  nextId() { return `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`; }
}
class Q {
  private op: 'select' | 'update' | 'insert' | 'upsert' = 'select';
  private filters: ((r: Row) => boolean)[] = [];
  private payload: Row = {}; private returning = false; private head = false; private count = false; private one = false; private ignoreDup = false; private conflict: string[] = [];
  constructor(private db: FakeDb, private t: string) {}
  select(_c?: string, o?: { count?: string; head?: boolean }) { if (this.op === 'select' || o) { this.head = !!o?.head; this.count = !!o?.count; } this.returning = true; return this; }
  update(p: Row) { this.op = 'update'; this.payload = p; return this; }
  insert(p: Row) { this.op = 'insert'; this.payload = p; return this; }
  upsert(p: Row, o?: { onConflict?: string; ignoreDuplicates?: boolean }) { this.op = 'upsert'; this.payload = p; this.ignoreDup = !!o?.ignoreDuplicates; this.conflict = (o?.onConflict ?? 'id').split(','); return this; }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.filters.push((r) => r[c] !== v); return this; }
  in(c: string, v: unknown[]) { this.filters.push((r) => v.includes(r[c])); return this; }
  lt(c: string, v: string) { this.filters.push((r) => r[c] != null && String(r[c]) < v); return this; }
  gte(c: string, v: string) { this.filters.push((r) => r[c] != null && String(r[c]) >= v); return this; }
  is(c: string, v: null) { this.filters.push((r) => (r[c] ?? null) === v); return this; }
  or(expr: string) { const parts = expr.split(',').map((p) => p.split('.')); this.filters.push((r) => parts.some(([c, op, ...rest]) => (op === 'is' ? (r[c] ?? null) === null : op === 'lt' ? r[c] != null && String(r[c]) < rest.join('.') : false))); return this; }
  order() { return this; } limit() { return this; }
  maybeSingle() { this.one = true; return this; } single() { this.one = true; return this; }
  private run() {
    const rows = this.db.rows(this.t);
    const match = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'insert') { const r = { id: this.db.nextId(), ...this.payload }; rows.push(r); return this.out(this.returning ? [r] : []); }
    if (this.op === 'upsert') {
      const dup = rows.find((r) => this.conflict.every((k) => r[k] === this.payload[k]));
      if (dup) { if (!this.ignoreDup) Object.assign(dup, this.payload); return this.out([]); }
      const now = new Date().toISOString();
      rows.push({ id: this.db.nextId(), status: 'none', e2b_sandbox_id: null, archive_key: null, archive_bytes: 0, usage: {}, lock_until: null, lock_token: null, expires_at: null, paused_at: null, last_checkpoint_at: null, error: null, conversation_deleted_at: null, created_at: now, updated_at: now, last_activity_at: now, ...this.payload });
      return this.out([]);
    }
    if (this.op === 'update') { match.forEach((r) => Object.assign(r, this.payload)); return this.out(this.returning ? match : []); }
    return this.out(match);
  }
  private out(rows: Row[]) {
    const data = rows.map((r) => ({ ...r })); // copies, like a real DB round-trip (callers must not hold live references)
    if (this.head) return { data: null, error: null, count: data.length };
    if (this.one) return { data: data[0] ?? null, error: null };
    return { data, error: null, ...(this.count ? { count: data.length } : {}) };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  then(ok?: any, bad?: any): any { try { return Promise.resolve(this.run()).then(ok, bad); } catch (e) { return Promise.reject(e).then(ok, bad); } }
}

export class FakeSandbox implements SandboxHandle {
  files = new Map<string, Uint8Array>(); commands: string[] = []; paused = false; killed = false; timeouts: number[] = [];
  constructor(public id: string, public script: (cmd: string) => Partial<RunResult> | undefined = () => undefined) {}
  async run(command: string, _o?: RunOptions): Promise<RunResult> {
    this.commands.push(command);
    const s = this.script(command) ?? {};
    if (!s.stdout && /^realpath -m -- '(.*)'$/.test(command)) return { exitCode: 0, stdout: command.match(/^realpath -m -- '(.*)'$/)![1] + '\n', stderr: '' };
    return { exitCode: s.exitCode ?? 0, stdout: s.stdout ?? '', stderr: s.stderr ?? '' };
  }
  async start(command: string, o?: RunOptions) {
    this.commands.push(command);
    const r = await this.run(command);
    let flushed = false;
    const flush = () => { if (!flushed) { flushed = true; if (r.stdout) o?.onStdout?.(r.stdout); } };
    setTimeout(flush, 0); // real SDKs deliver output after the handle exists
    return { pid: 4242, wait: async () => { flush(); return r; }, kill: async () => true };
  }
  async sendStdin() {} async killPid() { return true; }
  async readFile(p: string) { const f = this.files.get(p); if (!f) throw new Error('not found'); return f; }
  async writeFile(p: string, d: string | Uint8Array) { this.files.set(p, typeof d === 'string' ? new TextEncoder().encode(d) : d); }
  async list(p: string): Promise<FileEntry[]> { return [...this.files.keys()].filter((k) => k.startsWith(p + '/')).map((k) => ({ name: k.slice(p.length + 1), path: k, kind: 'file' as const, size: this.files.get(k)!.length })); }
  host(port: number) { return `${port}-${this.id}.e2b.test`; }
  async setTimeout(ms: number) { this.timeouts.push(ms); }
  async pause() { this.paused = true; } async kill() { this.killed = true; }
}

export class FakeDriver implements SandboxDriver {
  boxes = new Map<string, FakeSandbox>(); created = 0; failCreate = false;
  async create(): Promise<SandboxHandle> { if (this.failCreate) throw new Error('boom'); const sb = new FakeSandbox(`sb-${++this.created}`); this.boxes.set(sb.id, sb); return sb; }
  async connect(id: string): Promise<SandboxHandle> { const sb = this.boxes.get(id); if (!sb || sb.killed) throw new Error('gone'); sb.paused = false; return sb; }
  async killById(id: string) { const sb = this.boxes.get(id); if (sb) sb.killed = true; }
}

export class FakeArchive implements ArchiveStore {
  objects = new Map<string, Uint8Array>();
  async put(k: string, b: Uint8Array) { this.objects.set(k, b); }
  async get(k: string) { const b = this.objects.get(k); if (!b) throw new Error('missing'); return b; }
  async remove(k: string) { this.objects.delete(k); }
}

export function makeDeps(over: Partial<{ maxActive: number }> = {}) {
  const db = new FakeDb(); const driver = new FakeDriver(); const archive = new FakeArchive();
  const cfg = parseWorkspaceConfig({ max_active_per_user: over.maxActive ?? 5 }, {});
  const deps: WorkspaceDeps = { db: db as unknown as Db, driver, cfg, archive };
  return { db, driver, archive, deps };
}
