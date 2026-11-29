import { describe, expect, it } from 'vitest';
import { ensureWorkspace, getOwnedWorkspace, retire, findWorkspace, enforceRate } from '@/lib/workspace/manager';
import { createCheckpoint } from '@/lib/workspace/checkpoint';
import { makeDeps, type FakeSandbox } from './workspace-fakes';

const U1 = 'u1'; const U2 = 'u2';
const conv = (db: ReturnType<typeof makeDeps>['db'], id: string, user: string) => db.rows('conversations').push({ id, user_id: user });

describe('workspace lifecycle', () => {
  it('gives each conversation its own sandbox and reuses it on follow-ups', async () => {
    const { db, deps, driver } = makeDeps(); conv(db, 'cA', U1); conv(db, 'cB', U1);
    const a1 = await ensureWorkspace(deps, U1, 'cA');
    const b1 = await ensureWorkspace(deps, U1, 'cB');
    const a2 = await ensureWorkspace(deps, U1, 'cA');
    expect(a1.status).toBe('running'); expect(a1.e2b_sandbox_id).not.toBe(b1.e2b_sandbox_id);
    expect(a2.e2b_sandbox_id).toBe(a1.e2b_sandbox_id); expect(a2.id).toBe(a1.id);
    expect(driver.created).toBe(2);
  });

  it('does not create duplicate sandboxes for concurrent requests', async () => {
    const { db, deps, driver } = makeDeps(); conv(db, 'cA', U1);
    const results = await Promise.all([ensureWorkspace(deps, U1, 'cA'), ensureWorkspace(deps, U1, 'cA'), ensureWorkspace(deps, U1, 'cA')]);
    expect(driver.created).toBe(1);
    expect(db.rows('workspaces')).toHaveLength(1);
    expect(results.some((r) => r.status === 'running')).toBe(true);
  });

  it('rejects a conversation owned by another user and blocks cross-user workspace access', async () => {
    const { db, deps } = makeDeps(); conv(db, 'cA', U1);
    await expect(ensureWorkspace(deps, U2, 'cA')).rejects.toMatchObject({ status: 404 });
    const w = await ensureWorkspace(deps, U1, 'cA');
    await expect(getOwnedWorkspace(deps, U2, w.id)).rejects.toMatchObject({ status: 404 });
    await expect(findWorkspace(deps, U2, 'cA')).rejects.toMatchObject({ status: 404 });
  });

  it('enforces the per-user active workspace limit', async () => {
    const { db, deps } = makeDeps({ maxActive: 1 }); conv(db, 'cA', U1); conv(db, 'cB', U1);
    await ensureWorkspace(deps, U1, 'cA');
    await expect(ensureWorkspace(deps, U1, 'cB')).rejects.toMatchObject({ status: 429, code: 'workspace_limit' });
  });

  it('resumes the SAME sandbox after a pause', async () => {
    const { db, deps, driver } = makeDeps(); conv(db, 'cA', U1);
    const w = await ensureWorkspace(deps, U1, 'cA');
    const paused = await retire(deps, w, 'paused');
    expect(paused.status).toBe('paused'); expect(driver.boxes.get(w.e2b_sandbox_id!)!.paused).toBe(true);
    const back = await ensureWorkspace(deps, U1, 'cA');
    expect(back.status).toBe('running'); expect(back.e2b_sandbox_id).toBe(w.e2b_sandbox_id); expect(driver.created).toBe(1);
  });

  it('replaces an expired sandbox and restores the latest checkpoint', async () => {
    const { db, deps, driver, archive } = makeDeps(); conv(db, 'cA', U1);
    const w = await ensureWorkspace(deps, U1, 'cA');
    const sb1 = driver.boxes.get(w.e2b_sandbox_id!) as FakeSandbox;
    sb1.script = (cmd) => (cmd.startsWith('tar -czf') ? { exitCode: 0 } : undefined);
    sb1.files.set('/tmp/ilm-checkpoint.tgz', new TextEncoder().encode('ARCHIVE-BYTES'));
    await createCheckpoint(deps, w, sb1);
    expect(archive.objects.size).toBe(1);
    sb1.killed = true; // E2B expired it
    const back = await ensureWorkspace(deps, U1, 'cA');
    expect(back.status).toBe('running'); expect(back.e2b_sandbox_id).not.toBe(w.e2b_sandbox_id); expect(driver.created).toBe(2);
    const sb2 = driver.boxes.get(back.e2b_sandbox_id!) as FakeSandbox;
    expect(sb2.commands.some((c) => c.startsWith('mkdir -p') && c.includes('tar -xzf'))).toBe(true);
    expect(new TextDecoder().decode(sb2.files.get('/tmp/ilm-checkpoint.tgz')!)).toBe('ARCHIVE-BYTES'); // the exact archived bytes were restored
  });

  it('reports a meaningful error when creation fails and allows retry', async () => {
    const { db, deps, driver } = makeDeps(); conv(db, 'cA', U1);
    driver.failCreate = true;
    const failed = await ensureWorkspace(deps, U1, 'cA');
    expect(failed.status).toBe('error'); expect(failed.error).toMatch(/could not start/i); expect(failed.lock_until).toBeNull();
    driver.failCreate = false;
    const ok = await ensureWorkspace(deps, U1, 'cA');
    expect(ok.status).toBe('running');
  });

  it('rate limits per user and action', async () => {
    const { db, deps } = makeDeps();
    for (let i = 0; i < 3; i++) db.rows('workspace_events').push({ user_id: U1, action: 'exec', created_at: new Date().toISOString() });
    await expect(enforceRate(deps, U1, 'exec', 3)).rejects.toMatchObject({ status: 429 });
    await expect(enforceRate(deps, U2, 'exec', 3)).resolves.toBeUndefined();
  });
});
