import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getUser, queue } = vi.hoisted(() => ({ getUser: vi.fn(), queue: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock('@/lib/email', () => ({ queueAccountDeletionRequest: queue }));
vi.mock('@/components/ui/Logo', () => ({ Logo: () => <span>Ilm AI</span> }));
import { POST } from '../src/app/api/account/deletion-request/route';
import DeleteAccountPage from '../src/app/delete-account/page';
import { deletionContactEmail, deletionMailto } from '../src/lib/account-deletion';
import { safeAuthRedirect } from '../src/lib/auth-redirect';

const verified = { id: 'verified-id', email: 'verified@example.test', email_confirmed_at: '2026-12-01' };
const request = (body: unknown = { confirmed: true }, origin = 'https://ilmai.online') => new NextRequest('https://ilmai.online/api/account/deletion-request', {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://ilmai.online');
  vi.stubEnv('PRIVACY_CONTACT_EMAIL', 'contact@ilmai.online');
  getUser.mockResolvedValue({ data: { user: verified }, error: null });
  queue.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe('account deletion request', () => {
  it('is public and offers a real email request if the user cannot sign in', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const html = renderToStaticMarkup(await DeleteAccountPage());
    expect(html).toContain('Delete your Ilm AI account');
    expect(html).toContain('mailto:contact@ilmai.online');
    expect(html).toContain('Request deletion by email');
    expect(html).toContain('no sign-in needed');
    expect(html).toContain('Sign in to request deletion');
    expect(html).toContain('Data that may be retained');
  });
  it('still offers email if the auth service is unavailable', async () => {
    getUser.mockRejectedValue(new Error('unavailable'));
    expect(renderToStaticMarkup(await DeleteAccountPage())).toContain('Request deletion by email');
  });
  it('offers the explicitly confirmed signed-in form for a verified user', async () => {
    const html = renderToStaticMarkup(await DeleteAccountPage());
    expect(html).toContain('Submit account deletion request');
    expect(html).toContain(verified.email);
    expect(html).toContain('checkbox');
    expect(html).toContain('Request deletion by email');
  });
  it('submits only the verified session identity, ignoring spoofed client fields', async () => {
    const result = await POST(request({ confirmed: true, userId: 'other-id', email: 'other@example.test' }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ status: 'submitted' });
    expect(queue).toHaveBeenCalledWith({ userId: verified.id, email: verified.email });
  });
  it('rejects cross-origin requests before any account action', async () => {
    expect((await POST(request({ confirmed: true }, 'https://example.test'))).status).toBe(403);
    expect(getUser).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
  });
  it('requires confirmation', async () => {
    expect((await POST(request({ confirmed: false }))).status).toBe(400);
    expect(queue).not.toHaveBeenCalled();
  });
  it('rejects unverified or signed-out users', async () => {
    getUser.mockResolvedValue({ data: { user: { ...verified, email_confirmed_at: null } }, error: null });
    expect((await POST(request())).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(request())).status).toBe(401);
    expect(queue).not.toHaveBeenCalled();
  });
  it('does not claim successful delivery when mail is unavailable', async () => {
    queue.mockResolvedValue(false);
    expect((await POST(request())).status).toBe(503);
  });
  it('allows the exact public deletion destination but not arbitrary URLs', () => {
    expect(safeAuthRedirect('/delete-account')).toBe('/delete-account');
    expect(safeAuthRedirect('/delete-account/anything')).toBe('/chat');
    expect(safeAuthRedirect('//evil.test/delete-account')).toBe('/chat');
  });
  it('uses a fixed valid support address and encodes mailto content', () => {
    expect(deletionContactEmail('bad?subject=other')).toBe('contact@ilmai.online');
    expect(deletionMailto('privacy@example.test')).toContain('mailto:privacy@example.test?subject=Ilm%20AI%20account%20deletion%20request');
  });
});
