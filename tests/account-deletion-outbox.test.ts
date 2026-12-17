import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { from, upsert, select, maybeSingle, eq, update, inStatus } = vi.hoisted(() => ({
  from: vi.fn(), upsert: vi.fn(), select: vi.fn(), maybeSingle: vi.fn(), eq: vi.fn(), update: vi.fn(), inStatus: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: () => ({ from }) }));
import { queueAccountDeletionRequest } from '../src/lib/email';
const input = { userId: 'user-1', email: 'user@example.test' };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PRIVACY_CONTACT_EMAIL', 'contact@ilmai.online');
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubEnv('EMAIL_FROM', 'test@example.test');
  const chain = { upsert, select, maybeSingle, eq, update, in: inStatus };
  for (const fn of [from, upsert, select, eq, update, inStatus]) fn.mockReturnValue(chain);
});
afterEach(() => vi.unstubAllEnvs());
describe('deletion request outbox', () => {
  it('deduplicates successfully submitted requests for the same day', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { id: 'existing', status: 'sent', attempts: 1 }, error: null });
    expect(await queueAccountDeletionRequest(input)).toBe(true);
    expect(upsert.mock.calls[0][0]).toMatchObject({ to_email: 'contact@ilmai.online', template: 'account_deletion_request', payload: input, user_id: null, status: 'pending' });
    expect(upsert.mock.calls[0][0].idempotency_key).toMatch(/^account-deletion:user-1:\d{4}-\d{2}-\d{2}$/);
    expect(update).not.toHaveBeenCalled();
  });
  it('does not retry endlessly or treat a sending request as delivered', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { id: 'existing', status: 'failed', attempts: 3 }, error: null })
      .mockResolvedValueOnce({ data: { id: 'existing', status: 'sending', attempts: 1 }, error: null });
    expect(await queueAccountDeletionRequest(input)).toBe(false);
    expect(await queueAccountDeletionRequest(input)).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
