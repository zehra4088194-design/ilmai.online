import 'server-only';
import { HttpError } from '@/lib/http';
import type { RunResult, SandboxHandle } from './driver';
import { WORKSPACE_ROOT, absPath, cleanRelPath, validPid, validPort, shQuote } from './paths';

export type ExecEvent =
  | { type: 'start'; processId: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | { type: 'exit'; code: number; durationMs: number }
  | { type: 'error'; message: string };

export const MAX_COMMAND_LENGTH = 8000;
export const MAX_EXEC_SECONDS = 1800;
/** Only these env names may ever be set from a request; production credentials are never forwarded into a sandbox. */
const SANDBOX_ENV = { CI: '1', NEXT_TELEMETRY_DISABLED: '1', TERM: 'xterm-256color' } as const;

export function checkCommand(command: unknown): string {
  if (typeof command !== 'string' || !command.trim()) throw new HttpError(400, 'A command is required', 'invalid_command');
  if (command.length > MAX_COMMAND_LENGTH || command.includes('\0')) throw new HttpError(400, 'Command is too long or invalid', 'invalid_command');
  return command;
}

export function resolveCwd(cwd: unknown): string {
  if (cwd === undefined || cwd === null || cwd === '' || cwd === '.') return WORKSPACE_ROOT;
  return absPath(cleanRelPath(cwd));
}

/** Streams a command. Emits start/stdout/stderr and a final exit event carrying the REAL exit code from the sandbox. */
export async function execStreaming(sb: SandboxHandle, input: { command: unknown; cwd?: unknown; background?: boolean; timeoutSeconds?: number }, emit: (e: ExecEvent) => void, signal?: AbortSignal): Promise<void> {
  const command = checkCommand(input.command);
  const cwd = resolveCwd(input.cwd);
  const started = Date.now();
  const timeoutMs = input.background ? 0 : Math.min(MAX_EXEC_SECONDS, Math.max(1, input.timeoutSeconds ?? 600)) * 1000;
  const wrapped = `bash -lc ${shQuote(command)}`;
  const proc = await sb.start(wrapped, { cwd, timeoutMs, envs: { ...SANDBOX_ENV }, onStdout: (d) => emit({ type: 'stdout', data: d }), onStderr: (d) => emit({ type: 'stderr', data: d }) });
  emit({ type: 'start', processId: String(proc.pid) });
  if (input.background) return; // dev servers keep running inside the sandbox; the client re-attaches by polling ports/processes
  const onAbort = () => { void proc.kill(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await proc.wait();
    emit({ type: 'exit', code: r.exitCode, durationMs: Date.now() - started });
  } finally { signal?.removeEventListener('abort', onAbort); }
}

/** Foreground run for AI tools: returns the true exit code plus bounded output. */
export async function execCollect(sb: SandboxHandle, input: { command: unknown; cwd?: unknown; timeoutSeconds?: number }, maxChars = 6000): Promise<RunResult & { durationMs: number; truncated: boolean }> {
  const command = checkCommand(input.command);
  const started = Date.now();
  const r = await sb.run(`bash -lc ${shQuote(command)}`, { cwd: resolveCwd(input.cwd), timeoutMs: Math.min(MAX_EXEC_SECONDS, Math.max(1, input.timeoutSeconds ?? 120)) * 1000, envs: { ...SANDBOX_ENV } });
  const tail = (s: string) => (s.length > maxChars ? s.slice(-maxChars) : s);
  return { exitCode: r.exitCode, stdout: tail(r.stdout), stderr: tail(r.stderr), durationMs: Date.now() - started, truncated: r.stdout.length > maxChars || r.stderr.length > maxChars };
}

export async function sendInput(sb: SandboxHandle, pid: unknown, data: unknown) {
  if (typeof data !== 'string' || data.length > 4096) throw new HttpError(400, 'Invalid input', 'invalid_input');
  await sb.sendStdin(validPid(pid), data);
}
/** Ctrl+C equivalent for a non-PTY process: SIGINT the process group. */
export async function interrupt(sb: SandboxHandle, pid: unknown) {
  const n = validPid(pid);
  const r = await sb.run(`kill -INT -- -${n} 2>/dev/null || kill -INT ${n}`, { cwd: '/tmp', timeoutMs: 10_000 });
  if (r.exitCode !== 0) throw new HttpError(404, 'That process is not running', 'process_not_found');
}
export async function killProcess(sb: SandboxHandle, pid: unknown) { await sb.killPid(validPid(pid)); }

export async function processInfo(sb: SandboxHandle, pid: unknown) {
  const n = validPid(pid);
  const r = await sb.run(`ps -o pid=,stat=,etime=,args= -p ${n}`, { cwd: '/tmp', timeoutMs: 10_000 });
  const line = r.stdout.trim();
  return line ? { running: true, info: line.slice(0, 300) } : { running: false, info: '' };
}

/** True only when something inside THIS sandbox is actually listening on the port. */
export async function portIsListening(sb: SandboxHandle, port: number): Promise<boolean> {
  const r = await sb.run(`(ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | grep -E '[:.]${validPort(port)}[[:space:]]'`, { cwd: '/tmp', timeoutMs: 10_000 });
  return r.exitCode === 0 && r.stdout.trim().length > 0;
}
