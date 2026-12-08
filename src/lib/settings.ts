import 'server-only';
import { unstable_cache } from 'next/cache';
import { adminClient, walletDb } from '@/lib/supabase/admin';
import { DEFAULT_USD_PKR_RATE, normalizeUsdPkrRate, type UsdPkrRate } from '@/lib/exchange-rate';

export type AppSettings = {
  site_name: string;
  signups_enabled: boolean;
  maintenance_mode: boolean;
  announcement: { enabled: boolean; text: string };
  default_credits: number;
  daily_free_credits: number;
  credits_per_usd: number;
  standard_model_multiplier: number;
  premium_model_multiplier: number;
  min_credits_per_msg: number;
  max_history_messages: number;
  max_upload_mb: number;
  system_prompt: string;
  max_parallel_models: number;
  utility_models: string;
  suggestions_per_day: number;
  quizzes_per_day: number;
  quiz_max_questions: number;
  usd_pkr_rate: UsdPkrRate;
};

export const DEFAULT_SETTINGS: AppSettings = {
  site_name: 'Ilm AI',
  signups_enabled: true,
  maintenance_mode: false,
  announcement: { enabled: false, text: '' },
  default_credits: 500,
  daily_free_credits: 100,
  credits_per_usd: 10000,
  standard_model_multiplier: 1,
  premium_model_multiplier: 4,
  min_credits_per_msg: 1,
  max_history_messages: 30,
  max_upload_mb: 15,
  system_prompt: 'Reply in the same language the user writes in (English, Urdu or Roman Urdu). Be clear, accurate and friendly.',
  max_parallel_models: 4,
  utility_models: '',
  suggestions_per_day: 300,
  quizzes_per_day: 40,
  quiz_max_questions: 20,
  usd_pkr_rate: DEFAULT_USD_PKR_RATE,
};

/** Billing/credit settings are shared with ilmai.study and live in wallet.settings (edit them in ilmai.study admin). */
export const WALLET_SETTING_KEYS = [
  'default_credits', 'daily_free_credits', 'credits_per_usd', 'standard_model_multiplier', 'premium_model_multiplier',
  'min_credits_per_msg', 'usd_pkr_rate',
] as const;

export const getSettings = unstable_cache(
  async (): Promise<AppSettings> => {
    try {
      const [{ data }, { data: shared }] = await Promise.all([
        adminClient().from('app_settings').select('key,value'),
        walletDb().from('settings').select('key,value'),
      ]);
      const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
      (data ?? []).forEach((r: { key: string; value: unknown }) => (out[r.key] = r.value));
      (shared ?? []).forEach((r: { key: string; value: unknown }) => { if ((WALLET_SETTING_KEYS as readonly string[]).includes(r.key)) out[r.key] = r.value; });
      out.usd_pkr_rate = normalizeUsdPkrRate(out.usd_pkr_rate);
      return out as AppSettings;
    } catch {
      return DEFAULT_SETTINGS; // DB not configured yet
    }
  },
  ['app-settings'],
  { tags: ['settings'], revalidate: 60 },
);
