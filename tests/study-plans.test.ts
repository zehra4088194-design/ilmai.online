import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: { studyAppUrl: 'https://study.example.test' } }));
const plan = { id: 'student-pro-monthly', name: 'Pro', family: 'student', cycle: 'monthly', tier: 'PRO',
  creditsPerPeriod: 12000, periodDays: 30, prices: [{ currency: 'USD', amount: 2.99, provider: 'paddle' }] };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('study plan feed', () => {
  it('uses the configured study endpoint and returns validated prices and the centrally configured fee', async () => {
    fetchMock.mockResolvedValue(Response.json({ plans: [plan], signupCredits: 731, dailyFreeCreditTarget: 123, transactionFeeRate: 0.05 }));
    const { getStudyPlans } = await import('@/lib/study-plans');
    const result = await getStudyPlans();
    expect(result).toMatchObject({ status: 'live', transactionFeeRate: 0.05, plans: [plan], signupCredits: 731, dailyFreeCreditTarget: 123 });
    expect(fetchMock).toHaveBeenCalledWith('https://study.example.test/api/public/plans?audience=online',
      expect.objectContaining({ next: { revalidate: 60 }, signal: expect.any(AbortSignal) }));
  });

  it('keeps the last valid response on upstream failure and expires the stale copy after a day', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(Response.json({ plans: [plan], signupCredits: 731, dailyFreeCreditTarget: 123, transactionFeeRate: 0.05 })).mockRejectedValue(new Error('offline'));
    const { getStudyPlans } = await import('@/lib/study-plans');
    await getStudyPlans();
    expect(await getStudyPlans()).toMatchObject({ status: 'stale', plans: [plan], signupCredits: 731, dailyFreeCreditTarget: 123, transactionFeeRate: 0.05 });
    vi.setSystemTime(Date.now() + 86400001);
    expect(await getStudyPlans()).toEqual({ status: 'unavailable', plans: [], signupCredits: null, dailyFreeCreditTarget: null, transactionFeeRate: 0 });
  });

  it.each([
    { ...plan, prices: [{ currency: 'not-currency', amount: 2.99, provider: 'paddle' }] },
    { ...plan, prices: [{ currency: 'USD', amount: -1, provider: 'paddle' }] },
    { ...plan, creditsPerPeriod: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects malformed pricing payloads without crashing the page', async (invalid) => {
    fetchMock.mockResolvedValue(Response.json({ plans: [invalid] }));
    const { getStudyPlans } = await import('@/lib/study-plans');
    expect(await getStudyPlans()).toEqual({ status: 'unavailable', plans: [], signupCredits: null, dailyFreeCreditTarget: null, transactionFeeRate: 0 });
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid signup grant %s without inventing a credit value', async (signupCredits) => {
    fetchMock.mockResolvedValue(Response.json({ plans: [plan], signupCredits }));
    const { getStudyPlans } = await import('@/lib/study-plans');
    expect(await getStudyPlans()).toMatchObject({ status: 'unavailable', signupCredits: null });
  });

  it('aborts a response body that stalls after its headers arrive', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (_url, options) => ({ ok: true,
      json: () => new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    }) as Response);
    const { getStudyPlans } = await import('@/lib/study-plans');
    const pending = getStudyPlans();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toEqual({ status: 'unavailable', plans: [], signupCredits: null, dailyFreeCreditTarget: null, transactionFeeRate: 0 });
  });

  it('trusts only the study checkout path and the matching plan id', async () => {
    const { checkoutHref } = await import('@/lib/study-plans');
    const complete = { ...plan, cycle: 'monthly' as const, tier: 'PRO' as const, description: '', features: [], sortOrder: 0 };
    const expected = 'https://study.example.test/checkout?plan=student-pro-monthly';
    for (const checkoutUrl of ['https://foreign.test/checkout?plan=student-pro-monthly', 'javascript:alert(1)',
      'https://study.example.test/logout', 'https://study.example.test/checkout?plan=other', 'https://user@study.example.test/checkout?plan=student-pro-monthly']) {
      expect(checkoutHref({ ...complete, checkoutUrl })).toBe(expected);
    }
    expect(checkoutHref({ ...complete, checkoutUrl: expected })).toBe(expected);
  });
});
