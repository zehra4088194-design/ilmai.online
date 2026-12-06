import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { HttpError } from '@/lib/http';
const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), from: vi.fn(), upsert: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireAdminApi: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: () => ({ from: mocks.from }), walletDb: vi.fn() }));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidate, unstable_cache: (fn: unknown) => fn }));
import { PATCH } from '@/app/api/admin/settings/route';
const request = (key: string, value: unknown) => new NextRequest('https://online.example.test/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ key, value }) });
beforeEach(() => { vi.resetAllMocks(); mocks.requireAdmin.mockResolvedValue({}); mocks.from.mockReturnValue({ upsert: mocks.upsert }); mocks.upsert.mockResolvedValue({ error: null }); });

describe('online settings ownership', () => {
  it('rejects non-admins before writing anything', async () => {
    mocks.requireAdmin.mockRejectedValue(new HttpError(403, 'Admins only'));
    expect((await PATCH(request('max_upload_mb', 20))).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('rejects shared wallet edits even for admins', async () => {
    const response = await PATCH(request('credits_per_usd', 1000));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'billing_managed_in_study' });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('keeps validated app setting updates in online.app_settings', async () => {
    expect((await PATCH(request('maintenance_mode', false))).status).toBe(200);
    expect(mocks.from).toHaveBeenCalledWith('app_settings');
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ key: 'maintenance_mode', value: false }));
    expect((await PATCH(request('maintenance_mode', 'false'))).status).toBe(400);
  });
});
