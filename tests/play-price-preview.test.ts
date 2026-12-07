import { describe, expect, it } from 'vitest';
import { previewBasePlanPrices, toPlayMoney, type BasePlan, type ConvertedPrices } from '@/lib/play-price-preview';

const base: BasePlan = { basePlanId: 'monthly', autoRenewingBasePlanType: { billingPeriodDuration: 'P1M' }, regionalConfigs: [
  { regionCode: 'US', newSubscriberAvailability: true, price: { currencyCode: 'USD', units: '5' } },
  { regionCode: 'PK', newSubscriberAvailability: true, price: { currencyCode: 'PKR', units: '1400' } },
  { regionCode: 'GB', newSubscriberAvailability: false },
] };
const converted: ConvertedPrices = { regionVersion: { version: '2026/01' }, convertedRegionPrices: {
  US: { price: { currencyCode: 'USD', units: '7' } },
  PK: { price: { currencyCode: 'PKR', units: '1960' } },
} };
describe('Google Play price synchronization preview', () => {
  it('converts central amount exactly into Money without float drift', () => {
    expect(toPlayMoney(7.99, 'USD')).toEqual({ currencyCode: 'USD', units: '7', nanos: 990000000 });
    expect(toPlayMoney(1999, 'PKR')).toEqual({ currencyCode: 'PKR', units: '1999', nanos: 0 });
    expect(() => toPlayMoney(0, 'USD')).toThrow();
    expect(() => toPlayMoney(1.001, 'USD')).toThrow();
  });
  it('preserves regional availability and does not mutate current catalog', () => {
    const preview = previewBasePlanPrices(base, converted);
    expect(preview.regionsVersion).toBe('2026/01');
    expect(preview.changes).toHaveLength(2);
    expect(preview.basePlan.regionalConfigs[0].price?.units).toBe('7');
    expect(preview.basePlan.regionalConfigs[2]).toEqual(base.regionalConfigs[2]);
    expect(base.regionalConfigs[0].price?.units).toBe('5');
  });
  it('fails closed on missing region conversion or incompatible currency', () => {
    expect(() => previewBasePlanPrices(base, { ...converted, convertedRegionPrices: { US: converted.convertedRegionPrices.US } })).toThrow();
    expect(() => previewBasePlanPrices(base, { ...converted, convertedRegionPrices: { ...converted.convertedRegionPrices, PK: converted.convertedRegionPrices.US } })).toThrow();
  });
  it('does not silently change monthly duration or other regions', () => {
    expect(() => previewBasePlanPrices({ ...base, autoRenewingBasePlanType: { billingPeriodDuration: 'P1Y' } }, converted)).toThrow();
    expect(() => previewBasePlanPrices({ ...base, otherRegionsConfig: { usdPrice: { currencyCode: 'USD', units: '5' }, eurPrice: { currencyCode: 'EUR', units: '5' } } }, converted)).toThrow();
  });
});
