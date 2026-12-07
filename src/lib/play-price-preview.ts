/** Pure price conversion/preview utilities for the Android Publisher API.
 * No provider is called or mutated here. Google converts the tax-exclusive source amount. */
export type Money = { currencyCode: string; units?: string; nanos?: number };
export type RegionalConfig = { regionCode: string; newSubscriberAvailability?: boolean; price?: Money };
export type ConvertedPrices = {
  convertedRegionPrices: Record<string, { regionCode?: string; price: Money; taxAmount?: Money }>;
  convertedOtherRegionsPrice?: { usdPrice: Money; eurPrice: Money };
  regionVersion: { version: string };
};
export type BasePlan = {
  basePlanId: string;
  regionalConfigs: RegionalConfig[];
  otherRegionsConfig?: { usdPrice: Money; eurPrice: Money; newSubscriberAvailability?: boolean };
  autoRenewingBasePlanType?: { billingPeriodDuration?: string };
  [key: string]: unknown;
};

export function toPlayMoney(amount: number, currency: string): Money {
  if (!['USD', 'PKR'].includes(currency) || !Number.isFinite(amount) || amount <= 0 || amount > 10000000) throw new Error('Invalid central plan price');
  const minor = Math.round(amount * 100);
  if (Math.abs(amount * 100 - minor) > 0.000001) throw new Error('Price must have at most two decimal places');
  return { currencyCode: currency, units: String(Math.floor(minor / 100)), nanos: (minor % 100) * 10000000 };
}

function validatePrice(m: Money | undefined, currency?: string): asserts m is Money {
  if (!m || !/^[A-Z]{3}$/.test(m.currencyCode) || (currency && m.currencyCode !== currency)) throw new Error('Missing or mismatched converted currency');
  const units = m.units ?? '0';
  const nanos = m.nanos ?? 0;
  if (!/^\d+$/.test(units) || !Number.isSafeInteger(Number(units)) || !Number.isInteger(nanos) || nanos < 0 || nanos > 999999999 || (Number(units) === 0 && nanos === 0)) throw new Error('Invalid converted price');
}

/** Keep the current regions and availability exactly as they are. Fail rather than silently skip an available region. */
export function previewBasePlanPrices(base: BasePlan, conversion: ConvertedPrices) {
  if (base.autoRenewingBasePlanType?.billingPeriodDuration !== 'P1M') throw new Error('Expected the configured monthly auto-renewing base plan');
  if (!conversion.regionVersion?.version) throw new Error('Google region version missing');
  const changes: { region: string; current?: Money; proposed: Money }[] = [];
  const regionalConfigs = base.regionalConfigs.map((r) => {
    if (!r.price && !r.newSubscriberAvailability) return { ...r };
    if (!r.price) throw new Error('Available region is missing its current price: ' + r.regionCode);
    const proposed = conversion.convertedRegionPrices[r.regionCode]?.price;
    validatePrice(proposed, r.price.currencyCode);
    changes.push({ region: r.regionCode, current: r.price, proposed });
    return { ...r, price: proposed };
  });
  if (!changes.length) throw new Error('No regional prices available to preview');
  let otherRegionsConfig = base.otherRegionsConfig;
  if (otherRegionsConfig) {
    const other = conversion.convertedOtherRegionsPrice;
    validatePrice(other?.usdPrice, 'USD');
    validatePrice(other?.eurPrice, 'EUR');
    if (!other) throw new Error('Other regions conversion missing');
    otherRegionsConfig = { ...otherRegionsConfig, usdPrice: other.usdPrice, eurPrice: other.eurPrice };
  }
  return { regionsVersion: conversion.regionVersion.version, changes, basePlan: { ...base, regionalConfigs, ...(otherRegionsConfig ? { otherRegionsConfig } : {}) } };
}
