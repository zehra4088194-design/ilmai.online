import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ schema: vi.fn(), from: vi.fn(), insert: vi.fn(), select: vi.fn(), eq: vi.fn(), gte: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: () => ({ schema: mocks.schema }) }));
import { logUsage, countLast24h } from '@/lib/usage';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.schema.mockReturnValue({ from: mocks.from });
  mocks.from.mockReturnValue({ insert: mocks.insert, select: mocks.select });
  const query = { eq: mocks.eq, gte: mocks.gte };
  mocks.select.mockReturnValue(query); mocks.eq.mockReturnValue(query);
  mocks.insert.mockResolvedValue({ error: null }); mocks.gte.mockResolvedValue({ count: 4, error: null });
});

describe('online analytics in the shared usage table', () => {
  it('tags inserts with the online app', async () => {
    await logUsage({ userId: 'u', kind: 'suggest' });
    expect(mocks.schema).toHaveBeenCalledWith('wallet');
    expect(mocks.from).toHaveBeenCalledWith('usage_events');
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ app: 'online', user_id: 'u', kind: 'suggest' }));
  });
  it('scopes free-helper caps to this app and the verified user', async () => {
    expect(await countLast24h('u', 'suggest')).toBe(4);
    expect(mocks.eq).toHaveBeenCalledWith('app', 'online');
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'u');
  });
  it('reports PostgREST insert errors without breaking the user response', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.insert.mockResolvedValue({ error: new Error('schema unavailable') });
    await expect(logUsage({ userId: 'u', kind: 'suggest' })).resolves.toBeUndefined();
    expect(logger).toHaveBeenCalledWith('[usage] failed to log', expect.any(Error));
    logger.mockRestore();
  });
});
