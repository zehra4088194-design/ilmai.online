import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ getStudyPlans: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: { studyAppUrl: 'https://study.example.test' } }));
vi.mock('@/lib/study-plans', async (original) => ({ ...await original<object>(), getStudyPlans: mocks.getStudyPlans }));
import PricingPage from '@/app/pricing/page';

const pro = { id: 'student-pro-monthly', name: 'Pro', family: 'student', cycle: 'monthly', tier: 'PRO',
  description: 'Shared credits', features: ['Premium models'], sortOrder: 1,
  creditsPerPeriod: 12000, periodDays: 30, prices: [{ currency: 'USD', amount: 3.49, provider: 'paddle' }] };
beforeEach(() => { mocks.getStudyPlans.mockReset(); });
const render = async (cycle?: string) => renderToStaticMarkup(await PricingPage({ searchParams: Promise.resolve({ cycle }) }));

describe('pricing page states', () => {
  it('renders a live changed price, dynamic fee and trusted study checkout URL', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'live', plans: [pro], transactionFeeRate: 0.075 });
    const html = await render();
    expect(html).toContain('$3.49');
    expect(html).toContain('7.5');
    expect(html).toContain('transaction fee at checkout');
    expect(html).toContain('https://study.example.test/checkout?plan=student-pro-monthly');
    expect(html).not.toContain('last known prices');
  });

  it('renders stale prices with the warning and current-price link', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'stale', plans: [pro], transactionFeeRate: 0 });
    const html = await render();
    expect(html).toContain('last known prices');
    expect(html).toContain('$3.49');
    expect(html).toContain('https://study.example.test/subscription');
  });

  it('renders an unavailable feed without broken cards', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'unavailable', plans: [], transactionFeeRate: 0 });
    const html = await render();
    expect(html).toContain('Plans are temporarily unavailable');
    expect(html).toContain('No plans to show right now');
    expect(html).not.toContain('Choose Pro');
  });

  it('never presents an unpriced paid plan as Free or provides a checkout button', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'live', plans: [{ ...pro, prices: [] }], transactionFeeRate: 0 });
    const html = await render();
    expect(html).toContain('Price unavailable');
    expect(html).toContain('Check availability');
    expect(html).not.toContain('Choose Pro');
    expect(html).not.toContain('>Free<');
  });

  it('keeps the free card and selects the requested annual billing cycle', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'live', transactionFeeRate: 0, plans: [pro,
      { ...pro, id: 'student-free', name: 'Free', tier: 'FREE', cycle: 'none', prices: [] },
      { ...pro, id: 'student-pro-annual', name: 'Pro yearly', cycle: 'annual', periodDays: 365, prices: [{ currency: 'USD', amount: 35, provider: 'paddle' }] },
    ] });
    const html = await render('annual');
    expect(html).toContain('Start for free');
    expect(html).toContain('Pro yearly');
    expect(html).toContain('$35');
    expect(html).not.toContain('$3.49');
  });
});
