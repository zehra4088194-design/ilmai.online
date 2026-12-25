import type { Plan } from '@/lib/auth';
import { stateFor, type FeatureFlag } from '@/lib/features';
import { FEATURE_HREF } from '@/components/icons';

/** Only real, visible Online capabilities, never Study-specific marketing fields. */
export function planFeatures(flags: FeatureFlag[], plan: Plan) {
  return flags.filter((flag) => Object.hasOwn(FEATURE_HREF, flag.key) && stateFor(flag, plan, false) === 'active');
}
