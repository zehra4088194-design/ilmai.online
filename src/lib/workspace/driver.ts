import 'server-only';
import { Sandbox } from 'e2b';
import { WORKSPACE_ROOT } from './paths';

/**
 * The ONLY file that touches the E2B SDK for workspaces. Everything else depends on these interfaces so it can be
 * unit-tested with a fake. Method names follow the e2b JS SDK v2 as used by src/lib/website-sandbox.ts (create,
 * commands.run, files.write, updateNetwork, kill) plus connect/pause/getHost/commands.sendStdin/commands.kill.
 * The connect/pause/getHost/sendStdin/list signatures were NOT executable-verified at e2b 2.64.0 in this repo snapshot
 * (no node_modules offline): run `node scripts/workspace-smoke.mjs` with a real key to verify before enabling the flag.
 */
export type RunResult = { exitCode: number; stdout: string; stderr: string };
export type RunOptions = { cwd?: string; timeoutMs?: number; envs?: Record<string, string>; onStdout?: (s: string) => void; onStderr?: (s: string) => void };
export type FileEntry = { name: string; path: string; kind: 'file' | 'dir' | 'symlink'; size: number; modifiedAt?: string };

export interface SandboxHandle {
  id: string;
  run(command: string, opts?: RunOptions): Promise<RunResult>;
  start(command: string, opts?: RunOptions): Promise<{ pid: number; wait(): Promise<RunResult>; kill(): Promise<boolean> }>;
  sendStdin(pid: number, data: string): Promise<void>;
  killPid(pid: number): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  list(path: string): Promise<FileEntry[]>;
  host(port: number): string;
  setTimeout(ms: number): Promise<void>;
  pause(): Promise<void>;
  kill(): Promise<void>;
}
export type CreateOptions = { template: string; timeoutMs: number; metadata: Record<string, string>; allowInternet: boolean };
export interface SandboxDriver {
  create(o: CreateOptions): Promise<SandboxHandle>;
  /** Connects to an existing sandbox; resumes it if paused. Throws when it no longer exists. */
  connect(id: string, timeoutMs: number): Promise<SandboxHandle>;
  killById(id: string): Promise<void>;
}

const PRIVATE_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10'];
const PACKAGE_HOSTS = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'github.com', 'codeload.github.com', 'objects.githubusercontent.com'];

const strip = (s: string) => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
const asResult = (r: { exitCode?: number; stdout?: string; stderr?: string }): RunResult => ({ exitCode: r.exitCode ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' });

/** The SDK throws on non-zero exit; normalise that into a result so callers always see the real exit code. */
async function settle(p: Promise<{ exitCode?: number; stdout?: string; stderr?: string }>): Promise<RunResult> {
  try { return asResult(await p); }
  catch (e) {
    const v = e as { exitCode?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
    if (typeof v?.exitCode === 'number') return { exitCode: v.exitCode, stdout: String(v.stdout ?? ''), stderr: String(v.stderr ?? v.message ?? '') };
    throw e;
  }
}

function wrap(sb: Sandbox): SandboxHandle {
  return {
    id: sb.sandboxId,
    run: (command, o = {}) => settle(sb.commands.run(command, { cwd: o.cwd ?? WORKSPACE_ROOT, timeoutMs: o.timeoutMs ?? 120_000, envs: o.envs, onStdout: o.onStdout, onStderr: o.onStderr })),
    async start(command, o = {}) {
      const h = await sb.commands.run(command, { background: true, stdin: true, cwd: o.cwd ?? WORKSPACE_ROOT, timeoutMs: o.timeoutMs ?? 0, envs: o.envs, onStdout: o.onStdout, onStderr: o.onStderr });
      return { pid: h.pid, wait: () => settle(h.wait()), kill: () => h.kill() };
    },
    sendStdin: (pid, data) => sb.commands.sendStdin(pid, data),
    killPid: (pid) => sb.commands.kill(pid),
    readFile: (path) => sb.files.read(path, { format: 'bytes' }),
    writeFile: async (path, data) => { await sb.files.write(path, data as string); },
    async list(path) {
      const entries = await sb.files.list(path);
      return entries.map((e: { name: string; path: string; type?: string; size?: number; modifiedTime?: Date | string }) => ({
        name: e.name, path: e.path, kind: e.type === 'dir' ? 'dir' as const : 'file' as const, size: Number(e.size ?? 0),
        modifiedAt: e.modifiedTime ? new Date(e.modifiedTime).toISOString() : undefined,
      }));
    },
    host: (port) => sb.getHost(port),
    setTimeout: (ms) => sb.setTimeout(ms),
    pause: async () => { await sb.pause(); },
    kill: async () => { await sb.kill(); },
  };
}

export function e2bDriver(): SandboxDriver {
  const apiKey = process.env.E2B_API_KEY?.trim();
  if (!apiKey) throw Object.assign(new Error('E2B is not configured. Add the server-only E2B_API_KEY in Coolify.'), { status: 503 });
  return {
    async create(o) {
      const sb = await Sandbox.create(o.template, {
        apiKey, timeoutMs: o.timeoutMs, cpuCount: 2, metadata: o.metadata,
        lifecycle: { onTimeout: 'pause', autoResume: false },
        network: o.allowInternet
          ? { denyOut: PRIVATE_RANGES }
          : { allowOut: PACKAGE_HOSTS, denyOut: ['0.0.0.0/0', ...PRIVATE_RANGES] },
      });
      return wrap(sb);
    },
    async connect(id, timeoutMs) { return wrap(await Sandbox.connect(id, { apiKey, timeoutMs })); },
    async killById(id) { await Sandbox.kill(id, { apiKey }); },
  };
}

export { strip as stripAnsi };
