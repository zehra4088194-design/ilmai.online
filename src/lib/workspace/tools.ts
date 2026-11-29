import 'server-only';
import type { SandboxHandle } from './driver';
import { HttpError } from '@/lib/http';
import { listDir, makeDir, movePath, readText, removePath, searchText, writeText } from './files';
import { checkCommand, execCollect, interrupt, portIsListening, processInfo, resolveCwd, sendInput } from './terminal';
import { shQuote, validPort } from './paths';

/** Provider-independent tool contract (OpenAI function-calling shape, which the Ilm AI router forwards unchanged). Names map 1:1 to the documented contract: terminal.execute -> terminal_execute, etc. */
export const WORKSPACE_TOOLS = [
  fn('terminal_execute', 'Run a bash command in the workspace (cwd defaults to the project root). Returns the real exit code, stdout and stderr. A command only succeeded if exit_code is 0.', { command: str('Command to run'), cwd: str('Relative working directory, optional'), timeout_seconds: { type: 'integer', description: 'Max seconds (default 120)' }, background: { type: 'boolean', description: 'Start without waiting (dev servers). Returns pid only.' } }, ['command']),
  fn('terminal_send_input', 'Send text to the stdin of a running process.', { pid: { type: 'integer' }, data: str('Text to send') }, ['pid', 'data']),
  fn('terminal_interrupt', 'Send Ctrl+C (SIGINT) to a running process.', { pid: { type: 'integer' } }, ['pid']),
  fn('terminal_get_process', 'Check whether a process is still running.', { pid: { type: 'integer' } }, ['pid']),
  fn('files_list', 'List a folder (relative path; "." is the project root).', { path: str('Folder path') }, ['path']),
  fn('files_read', 'Read a text file (large files are truncated).', { path: str('File path') }, ['path']),
  fn('files_write', 'Create or overwrite a text file (parent folders are created).', { path: str('File path'), content: str('Full file content') }, ['path', 'content']),
  fn('files_delete', 'Delete a file or folder inside the workspace.', { path: str('Path') }, ['path']),
  fn('files_move', 'Move or rename a file or folder.', { from: str('Source'), to: str('Destination') }, ['from', 'to']),
  fn('files_search', 'Search file contents for a literal string.', { query: str('Text to find') }, ['query']),
  fn('preview_start', 'Check that a dev server is listening on a port and return its preview URL for the user.', { port: { type: 'integer' } }, ['port']),
] as const;

function str(description: string) { return { type: 'string', description }; }
function fn(name: string, description: string, properties: Record<string, unknown>, required: string[]) {
  return { type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } };
}

export type ToolResult = Record<string, unknown>;
const MAX_FILE_CHARS = 12_000;

/** Executes one tool call against the owner's sandbox. Errors become structured results the model can react to; nothing is reported as success unless the sandbox confirmed it. */
export async function executeWorkspaceTool(sb: SandboxHandle, name: string, rawArgs: unknown, previewUrl: (port: number) => string): Promise<ToolResult> {
  const a = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
  try {
    switch (name) {
      case 'terminal_execute': {
        if (a.background === true) {
          const cmd = checkCommand(a.command);
          const proc = await sb.start(`bash -lc ${shQuote(cmd)}`, { cwd: resolveCwd(a.cwd), timeoutMs: 0 });
          return { ok: true, started: true, pid: proc.pid, note: 'Started in the background; success of the program itself is NOT confirmed. Check output with terminal_get_process / preview_start.' };
        }
        const r = await execCollect(sb, { command: a.command, cwd: a.cwd, timeoutSeconds: typeof a.timeout_seconds === 'number' ? a.timeout_seconds : undefined });
        return { ok: r.exitCode === 0, exit_code: r.exitCode, stdout: r.stdout, stderr: r.stderr, duration_ms: r.durationMs, output_truncated: r.truncated };
      }
      case 'terminal_send_input': await sendInput(sb, a.pid, a.data); return { ok: true };
      case 'terminal_interrupt': await interrupt(sb, a.pid); return { ok: true };
      case 'terminal_get_process': return { ok: true, ...(await processInfo(sb, a.pid)) };
      case 'files_list': return { ok: true, entries: (await listDir(sb, a.path ?? '.')).map((e) => ({ path: e.path, kind: e.kind, size: e.size })).slice(0, 300) };
      case 'files_read': { const f = await readText(sb, a.path); return { ok: true, path: f.path, size: f.size, binary: f.binary, truncated: f.truncated || f.content.length > MAX_FILE_CHARS, content: f.content.slice(0, MAX_FILE_CHARS) }; }
      case 'files_write': { const w = await writeText(sb, a.path, a.content); return { ok: true, version: w.version }; }
      case 'files_delete': await removePath(sb, a.path); return { ok: true };
      case 'files_move': await movePath(sb, a.from, a.to); return { ok: true };
      case 'files_search': return { ok: true, hits: await searchText(sb, a.query, 50) };
      case 'preview_start': {
        const port = validPort(a.port);
        if (!(await portIsListening(sb, port))) return { ok: false, error: `Nothing is listening on port ${port} yet. Start the server in the background (bind to 0.0.0.0) and try again.` };
        return { ok: true, url: previewUrl(port) };
      }
      default: return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: e instanceof HttpError ? e.message : e instanceof Error ? e.message.slice(0, 300) : 'Tool failed' };
  }
}
