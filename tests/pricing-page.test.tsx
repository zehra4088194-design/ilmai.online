import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ getStudyPlans: vi.fn(), getFeatureFlags: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: { studyAppUrl: 'https://study.example.test' } }));
vi.mock('@/lib/study-plans', async (original) => ({ ...await original<object>(), getStudyPlans: mocks.getStudyPlans }));
vi.mock('@/lib/features', async (original) => ({ ...await original<object>(), getFeatureFlags: mocks.getFeatureFlags }));
import PricingPage from '@/app/pricing/page';
import { PricingContent } from '@/components/billing/PricingContent';

const pro = { id: 'student-pro-monthly', name: 'Pro', family: 'student', cycle: 'monthly', tier: 'PRO',
  description: 'Shared credits', features: ['Premium models'], sortOrder: 1,
  creditsPerPeriod: 12000, periodDays: 30, prices: [{ currency: 'USD', amount: 3.49, provider: 'paddle' }] };
const flag = { key: 'text_chat', label: 'Online chat', description: 'Talk to AI', icon: 'message-square', enabled: true, visible: true, coming_soon: false, min_plan: 'free', sort_order: 1, config: {} };
beforeEach(() => { mocks.getStudyPlans.mockReset(); mocks.getFeatureFlags.mockResolvedValue([flag]); });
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

  it('shows central signup grant and daily target without Study-only or unavailable features', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'live', plans: [{ ...pro, tier: 'FREE', cycle: 'none', name: 'Free', description: 'Study-only', features: ['Parent Link', 'University Hub'], prices: [] }, pro], signupCredits: 731, dailyFreeCreditTarget: 123, transactionFeeRate: 0 });
    mocks.getFeatureFlags.mockResolvedValue([flag, { ...flag, key: 'image_generation', label: 'Image creation', min_plan: 'pro' }, { ...flag, key: 'video_generation', label: 'Disabled video', enabled: false }, { ...flag, key: 'voice_input', label: 'Hidden voice', visible: false }]);
    const html = await render();
    expect(html).toContain('731');
    expect(html).toContain('Daily free wallet top-up target: 123 credits');
    expect(html).toContain('Online chat');
    expect(html).toContain('Image creation');
    expect(html).not.toContain('Parent Link');
    expect(html).not.toContain('University Hub');
    expect(html).not.toContain('Disabled video');
    expect(html).not.toContain('Hidden voice');
    expect(html).not.toContain('Study-only');
  });

  it('renders a sequential central admin price and free-credit edit on the next render', async () => {
    const free = { ...pro, id: 'student-free', name: 'Free', cycle: 'none', tier: 'FREE', prices: [] };
    mocks.getStudyPlans.mockResolvedValueOnce({ status: 'live', plans: [free, { ...pro, prices: [{ currency: 'USD', amount: 2.99, provider: 'paddle' }] }], signupCredits: 500, dailyFreeCreditTarget: 100, transactionFeeRate: 0 });
    mocks.getStudyPlans.mockResolvedValueOnce({ status: 'live', plans: [free, pro], signupCredits: 731, dailyFreeCreditTarget: 123, transactionFeeRate: 0 });
    const first = await render();
    expect(first).toContain('$2.99');
    expect(first).toContain('Daily free wallet top-up target: 100 credits');
    const second = await render();
    expect(second).toContain('$3.49');
    expect(second).not.toContain('$2.99');
    expect(second).toContain('731');
    expect(second).toContain('Daily free wallet top-up target: 123 credits');
  });

  it('renders stale prices with the warning and current-price link', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'stale', plans: [pro], transactionFeeRate: 0 });
    const html = await render();
    expect(html).toContain('last known prices');
    expect(html).toContain('$3.49');
    expect(html).toContain('https://study.example.test/subscription');
    expect(html).toContain('Check current availability');
    expect(html).not.toContain('Choose Pro');
    expect(html).not.toContain('checkout?plan=');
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

  it('uses the authenticated Online checkout button when the bridge is configured', async () => {
    vi.stubEnv('ONLINE_CHECKOUT_BRIDGE_SECRET', 'a'.repeat(64));
    try {
      mocks.getStudyPlans.mockResolvedValue({ status: 'live', plans: [pro], transactionFeeRate: 0 });
      const html = renderToStaticMarkup(await PricingContent({ account: { tier: 'free', availableCredits: 50 } }));
      expect(html).toContain('Choose Pro');
      expect(html).toContain('type="button"');
      expect(html).toContain('using your verified Online account');
      expect(html).not.toContain('href="https://study.example.test/checkout?plan=student-pro-monthly"');
    } finally { vi.unstubAllEnvs(); }
  });

  it('keeps paid accounts inside membership management without another purchase action', async () => {
    mocks.getStudyPlans.mockResolvedValue({ status: 'live', plans: [pro], transactionFeeRate: 0 });
    const html = renderToStaticMarkup(await PricingContent({ account: { tier: 'pro', availableCredits: 347 } }));
    expect(html).toContain('347');
    expect(html).toContain('pro tier');
    expect(html).toContain('Manage membership');
    expect(html).not.toContain('Choose Pro');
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
