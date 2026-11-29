import { describe, expect, it } from 'vitest';
import { absPath, cleanRelPath, shQuote, validPid, validPort, WORKSPACE_ROOT } from '@/lib/workspace/paths';
import { parseWorkspaceConfig } from '@/lib/workspace/config';
import { assertInsideRoot, listDir, movePath, readText, removePath, writeText, versionOf, searchText } from '@/lib/workspace/files';
import { execCollect, execStreaming, interrupt, portIsListening, type ExecEvent } from '@/lib/workspace/terminal';
import { executeWorkspaceTool, WORKSPACE_TOOLS } from '@/lib/workspace/tools';
import { runAgentLoop, type ModelTurn } from '@/lib/workspace/agent';
import { tarCreateCommand, tarRestoreCommand, createCheckpoint } from '@/lib/workspace/checkpoint';
import { settleCompute } from '@/lib/workspace/billing';
import { FakeSandbox, makeDeps } from './workspace-fakes';

describe('path safety', () => {
  it('normalises and rejects escapes', () => {
    expect(cleanRelPath('a//b/./c')).toBe('a/b/c');
    expect(cleanRelPath('a/b/../c')).toBe('a/c');
    expect(cleanRelPath('')).toBe('');
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', '~/x', 'C:\\x', 'a\0b']) expect(() => cleanRelPath(bad), bad).toThrow();
    expect(() => cleanRelPath(42)).toThrow();
    expect(absPath('a/b')).toBe(`${WORKSPACE_ROOT}/a/b`);
  });
  it('quotes shell values safely', () => { expect(shQuote("it's; rm -rf /")).toBe(`'it'\\''s; rm -rf /'`); });
  it('validates ports and pids', () => {
    expect(validPort(3000)).toBe(3000);
    for (const p of [80, 70000, 49983, 'x', 3000.5]) expect(() => validPort(p), String(p)).toThrow();
    expect(validPid('123')).toBe(123);
    for (const p of [0, 1, -5, 'a; reboot']) expect(() => validPid(p)).toThrow();
  });
  it('blocks symlink escapes via realpath inside the sandbox', async () => {
    const sb = new FakeSandbox('s', (c) => (c.includes('evil') ? { stdout: '/etc/passwd\n' } : undefined));
    await expect(assertInsideRoot(sb, 'evil')).rejects.toMatchObject({ code: 'path_escape' });
    await expect(assertInsideRoot(sb, 'ok/file.txt')).resolves.toBe(`${WORKSPACE_ROOT}/ok/file.txt`);
    await expect(readText(sb, 'evil')).rejects.toMatchObject({ code: 'path_escape' });
    await expect(removePath(sb, '')).rejects.toMatchObject({ code: 'invalid_path' });
    const safeDelete = new FakeSandbox('safe-delete');
    await removePath(safeDelete, 'safe.txt');
    expect(safeDelete.commands.at(-1)).toBe(`rm -rf -- '${WORKSPACE_ROOT}/safe.txt'`);
    const outside = new FakeSandbox('outside', (command) => command.startsWith('realpath') ? { stdout: '/etc/passwd\n' } : undefined);
    await expect(removePath(outside, 'evil')).rejects.toMatchObject({ code: 'path_escape' });
    expect(outside.commands.some((command) => command.startsWith('rm -rf'))).toBe(false);
    await expect(movePath(sb, 'a', '../b')).rejects.toThrow();
  });
});

describe('config', () => {
  it('uses safe defaults, clamps values and never invents a price', () => {
    const d = parseWorkspaceConfig({}, {});
    expect(d.creditsPerComputeMinute).toBe(0); expect(d.allowInternet).toBe(false); expect(d.template).toBe('ilmai-workspace-ubuntu24');
    expect(parseWorkspaceConfig({ max_active_per_user: 9999, idle_timeout_seconds: -4 }, { E2B_WORKSPACE_TEMPLATE: ' custom ' })).toMatchObject({ maxActivePerUser: 20, idleTimeoutSeconds: 60, template: 'custom' });
  });
});

describe('files', () => {
  it('writes, reads, versions and detects conflicting edits', async () => {
    const sb = new FakeSandbox('s');
    const w = await writeText(sb, 'src/a.ts', 'hello');
    const r = await readText(sb, 'src/a.ts');
    expect(r.content).toBe('hello'); expect(r.version).toBe(w.version); expect(r.binary).toBe(false);
    await sb.writeFile(`${WORKSPACE_ROOT}/src/a.ts`, 'changed elsewhere');
    await expect(writeText(sb, 'src/a.ts', 'mine', w.version)).rejects.toMatchObject({ status: 409, code: 'version_conflict' });
    expect(versionOf(new TextEncoder().encode('x'))).toBe(versionOf(new TextEncoder().encode('x')));
  });
  it('flags binary and truncates large files', async () => {
    const sb = new FakeSandbox('s');
    await sb.writeFile(`${WORKSPACE_ROOT}/b.bin`, new Uint8Array([1, 0, 2]));
    expect((await readText(sb, 'b.bin')).binary).toBe(true);
    await sb.writeFile(`${WORKSPACE_ROOT}/big.txt`, 'a'.repeat(600 * 1024));
    const big = await readText(sb, 'big.txt');
    expect(big.truncated).toBe(true); expect(big.content.length).toBe(512 * 1024);
  });
  it('lists relative paths', async () => {
    const sb = new FakeSandbox('s');
    await sb.writeFile(`${WORKSPACE_ROOT}/x.txt`, 'x');
    expect((await listDir(sb, '.')).map((e) => e.path)).toEqual(['x.txt']);
  });
  it('parses search hits', async () => {
    const sb = new FakeSandbox('s', (c) => (c.startsWith('grep') ? { stdout: './src/a.ts:3:const needle = 1\n./b.md:9:needle\n' } : undefined));
    expect(await searchText(sb, 'needle')).toEqual([{ path: 'src/a.ts', line: 3, text: 'const needle = 1' }, { path: 'b.md', line: 9, text: 'needle' }]);
    await expect(searchText(sb, '')).rejects.toMatchObject({ code: 'invalid_query' });
  });
});

describe('terminal', () => {
  it('reports the real exit code and streams output', async () => {
    const sb = new FakeSandbox('s', (c) => (c.includes('exit 3') ? { exitCode: 3, stdout: 'out', stderr: 'bad' } : { stdout: 'ok\n' }));
    const events: ExecEvent[] = [];
    await execStreaming(sb, { command: 'echo ok' }, (e) => events.push(e));
    expect(events[0]).toEqual({ type: 'start', processId: '4242' });
    expect(events.at(-1)).toMatchObject({ type: 'exit', code: 0 });
    const failed = await execCollect(sb, { command: 'exit 3' });
    expect(failed.exitCode).toBe(3); expect(failed.stderr).toBe('bad');
  });
  it('background commands return after start without an exit event', async () => {
    const sb = new FakeSandbox('s'); const events: ExecEvent[] = [];
    await execStreaming(sb, { command: 'npm run dev', background: true }, (e) => events.push(e));
    await new Promise((r) => setTimeout(r, 5));
    expect(events.map((e) => e.type)).toEqual(['start']); // no exit event: it keeps running inside the sandbox
  });
  it('rejects bad commands and pids; interrupt signals the process group', async () => {
    const sb = new FakeSandbox('s');
    await expect(execCollect(sb, { command: '   ' })).rejects.toMatchObject({ code: 'invalid_command' });
    await expect(interrupt(sb, 'x; reboot')).rejects.toMatchObject({ code: 'invalid_pid' });
    await interrupt(sb, 77);
    expect(sb.commands.at(-1)).toContain('kill -INT -- -77');
    expect(await portIsListening(new FakeSandbox('s', () => ({ exitCode: 1 })), 3000)).toBe(false);
    expect(await portIsListening(new FakeSandbox('s', () => ({ stdout: 'LISTEN 0 511 0.0.0.0:3000' })), 3000)).toBe(true);
  });
});

describe('AI tools', () => {
  it('exposes the documented tool contract with valid function names', () => {
    const names = WORKSPACE_TOOLS.map((t) => t.function.name);
    expect(names).toEqual(['terminal_execute', 'terminal_send_input', 'terminal_interrupt', 'terminal_get_process', 'files_list', 'files_read', 'files_write', 'files_delete', 'files_move', 'files_search', 'preview_start']);
    for (const n of names) expect(n).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
  it('never reports success for a failing command', async () => {
    const sb = new FakeSandbox('s', () => ({ exitCode: 2, stderr: 'ENOENT' }));
    const r = await executeWorkspaceTool(sb, 'terminal_execute', { command: 'npm test' }, () => '');
    expect(r).toMatchObject({ ok: false, exit_code: 2, stderr: 'ENOENT' });
  });
  it('turns unsafe arguments into error results instead of throwing', async () => {
    const sb = new FakeSandbox('s');
    expect(await executeWorkspaceTool(sb, 'files_read', { path: '../../etc/passwd' }, () => '')).toMatchObject({ ok: false });
    expect(await executeWorkspaceTool(sb, 'nope', {}, () => '')).toMatchObject({ ok: false });
    expect(await executeWorkspaceTool(sb, 'preview_start', { port: 22 }, () => '')).toMatchObject({ ok: false });
  });
  it('preview_start only succeeds when the port is actually listening', async () => {
    const down = new FakeSandbox('s', () => ({ exitCode: 1 }));
    expect(await executeWorkspaceTool(down, 'preview_start', { port: 3000 }, () => 'u')).toMatchObject({ ok: false });
    const up = new FakeSandbox('s', () => ({ stdout: '0.0.0.0:3000' }));
    expect(await executeWorkspaceTool(up, 'preview_start', { port: 3000 }, (p) => `url:${p}`)).toEqual({ ok: true, url: 'url:3000' });
  });
});

describe('agent loop', () => {
  const call = (id: string, name: string, args: unknown) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
  it('feeds real tool results back to the model until it finishes', async () => {
    const seen: string[] = [];
    const turns: ModelTurn[] = [
      { message: { content: null, tool_calls: [call('1', 'terminal_execute', { command: 'npm test' })] }, usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 }, model: 'm' },
      { message: { content: 'Tests failed with exit code 2.' }, usage: { prompt_tokens: 20, completion_tokens: 6, cost: 0.002 }, model: 'm' },
    ];
    let i = 0;
    const out = await runAgentLoop({
      messages: [{ role: 'user', content: 'run tests' }], maxIterations: 5, emit: () => undefined,
      callModel: async (msgs) => { seen.push(JSON.stringify(msgs.at(-1))); return turns[i++]; },
      executeTool: async () => ({ ok: false, exit_code: 2 }),
    });
    expect(out.iterations).toBe(2); expect(out.final).toMatch(/exit code 2/); expect(out.usage.promptTokens).toBe(30);
    expect(seen[1]).toContain('exit_code'); expect(seen[1]).toContain(':2');
  });
  it('stops at the iteration cap and says so', async () => {
    const out = await runAgentLoop({
      messages: [], maxIterations: 3, emit: () => undefined,
      callModel: async () => ({ message: { content: null, tool_calls: [call('x', 'files_list', { path: '.' })] }, model: 'm' }),
      executeTool: async () => ({ ok: true }),
    });
    expect(out.hitLimit).toBe(true); expect(out.iterations).toBe(3); expect(out.final).toMatch(/Stopped after 3 steps/);
  });
  it('honours cancellation', async () => {
    const ac = new AbortController(); ac.abort();
    const out = await runAgentLoop({ messages: [], maxIterations: 3, emit: () => undefined, signal: ac.signal, callModel: async () => { throw new Error('should not run'); }, executeTool: async () => ({}) });
    expect(out.iterations).toBe(0);
  });
});

describe('checkpoints and billing', () => {
  it('keeps dot-files/.git but excludes only dependency/build output', () => {
    const c = tarCreateCommand();
    expect(c).toContain("--exclude='./node_modules'"); expect(c).toContain("--exclude='./.next'");
    expect(c).not.toContain('.git'); expect(c).not.toContain('--exclude=.*');
    expect(tarRestoreCommand()).toContain('--no-same-owner');
  });
  it('rejects archives over the storage quota before uploading', async () => {
    const { deps, archive } = makeDeps(); deps.cfg.storageLimitBytes = 4;
    const sb = new FakeSandbox('s'); await sb.writeFile('/tmp/ilm-checkpoint.tgz', new Uint8Array(10));
    await expect(createCheckpoint(deps, { id: 'w', user_id: 'u', archive_key: null } as never, sb)).rejects.toMatchObject({ status: 413 });
    expect(archive.objects.size).toBe(0);
  });
  it('tracks compute without charging when no rate is configured', async () => {
    const { db, deps } = makeDeps();
    db.rows('workspaces').push({ id: 'w1', usage: { unpaidComputeSeconds: 125, computeSeconds: 125 } });
    const usage = await settleCompute(deps, { id: 'w1', user_id: 'u', usage: { unpaidComputeSeconds: 125, computeSeconds: 125 } } as never, false);
    expect(usage.unpaidComputeSeconds).toBe(0);
  });
});
