// LIVE smoke test. Needs a real E2B_API_KEY and a built workspace template; creates and kills real sandboxes (costs a little).
// Usage: E2B_API_KEY=... E2B_WORKSPACE_TEMPLATE=... node scripts/workspace-smoke.mjs
// It verifies the SDK methods src/lib/workspace/driver.ts relies on: create, run (exit codes), start/stdin, files, pause, connect(resume), getHost, kill.
import { Sandbox } from 'e2b';

const apiKey = process.env.E2B_API_KEY?.trim();
const template = process.env.E2B_WORKSPACE_TEMPLATE?.trim() || 'ilmai-workspace-ubuntu24';
if (!apiKey) throw new Error('Set E2B_API_KEY');
const ok = (n, c, extra = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${extra ? ' — ' + extra : ''}`); if (!c) process.exitCode = 1; };
const run = async (sb, cmd, o = {}) => { try { return await sb.commands.run(cmd, o); } catch (e) { return { exitCode: e.exitCode ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? String(e.message) }; } };

const a = await Sandbox.create(template, { apiKey, timeoutMs: 120_000, lifecycle: { onTimeout: 'pause', autoResume: false } });
const b = await Sandbox.create(template, { apiKey, timeoutMs: 120_000 });
try {
  ok('two sandboxes have different ids', a.sandboxId !== b.sandboxId);
  await run(a, 'mkdir -p /home/user/workspace && echo A > /home/user/workspace/who.txt');
  ok('conversation B cannot see A files', (await run(b, 'cat /home/user/workspace/who.txt')).exitCode !== 0);
  const bad = await run(a, 'bash -lc "exit 7"');
  ok('real non-zero exit code', bad.exitCode === 7, `got ${bad.exitCode}`);
  const chunks = []; const h = await a.commands.run('bash -lc "echo one; sleep 1; echo two"', { background: true, onStdout: (d) => chunks.push(d) });
  const r = await h.wait(); ok('background stream + wait', r.exitCode === 0 && chunks.join('').includes('two'));
  const cat = await a.commands.run('cat', { background: true, stdin: true }); await a.commands.sendStdin(cat.pid, 'hi\n'); await a.commands.kill(cat.pid); ok('sendStdin + kill callable', true);
  await a.files.write('/home/user/workspace/x.txt', 'hello'); const bytes = await a.files.read('/home/user/workspace/x.txt', { format: 'bytes' });
  ok('files write/read bytes', new TextDecoder().decode(bytes) === 'hello');
  ok('files.list returns entries', (await a.files.list('/home/user/workspace')).length >= 1);
  ok('getHost returns a host', typeof a.getHost(3000) === 'string' && a.getHost(3000).length > 4);
  await a.pause(); const back = await Sandbox.connect(a.sandboxId, { apiKey, timeoutMs: 120_000 });
  ok('pause then connect resumes the SAME sandbox with files intact', back.sandboxId === a.sandboxId && (await run(back, 'cat /home/user/workspace/x.txt')).stdout.includes('hello'));
} finally { await Promise.allSettled([Sandbox.kill(a.sandboxId, { apiKey }), Sandbox.kill(b.sandboxId, { apiKey })]); }
console.log(process.exitCode ? 'SMOKE FAILED' : 'SMOKE PASSED (live E2B)');
