import { Landing } from '@/components/landing/Landing';
import { getFeatureFlags } from '@/lib/features';
import { planFeatures } from '@/lib/public-features';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const features = planFeatures(await getFeatureFlags(), 'elite').map(({ key, label, description, icon }) => ({ key, label, description, icon }));
  return <Landing features={features} />;
}
