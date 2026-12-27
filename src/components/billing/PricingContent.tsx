import Link from 'next/link';
import { Check, Sparkles, ArrowRight, ShieldCheck, Zap, Crown } from 'lucide-react';
import { env } from '@/lib/env';
import { checkoutHref, formatPrice, getStudyPlans, type StudyPlan } from '@/lib/study-plans';
import { getFeatureFlags } from '@/lib/features';
import { planFeatures } from '@/lib/public-features';
import { onlineBridgeEnabled } from '@/lib/online-checkout';
import { OnlineCheckoutButton } from './OnlineCheckoutButton';

const periodLabel = (days: number) => (days >= 365 ? 'per year' : days === 30 ? 'per month' : `per ${days} days`);

export async function PricingContent({ cycle: requestedCycle, account }: { cycle?: string; account?: { tier: 'free' | 'pro' | 'elite'; availableCredits: number } }) {
  const cycle = requestedCycle === 'annual' ? 'annual' : 'monthly';
  const [{ plans, status, signupCredits, dailyFreeCreditTarget, transactionFeeRate }, flags] = await Promise.all([getStudyPlans(), getFeatureFlags()]);
  // Free card + (for the chosen billing cycle) the paid cards; only plans flagged "show on ilmai.online" arrive here.
  const shown = plans
    .filter((p) => p.tier === 'FREE' || p.cycle === cycle || p.cycle === 'one_time' || p.cycle === 'none')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const hasAnnual = plans.some((p) => p.cycle === 'annual');
  const secureOnlineCheckout = Boolean(account && onlineBridgeEnabled());

  return (
    <section className="mx-auto max-w-6xl px-4 pb-10 pt-5 sm:px-5 sm:pt-8">
      <div className="mx-auto mb-7 max-w-3xl text-center">
        <span className="badge mb-3"><Sparkles className="h-3.5 w-3.5" /> One account, one credit wallet</span>
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Clear plans. <span className="public-accent">More room to create.</span></h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">Plans are bought on ilmai.study and work on both sites: your AI credits are shared between ilmai.online and ilmai.study.</p>
        {account && <div className="mx-auto mt-4 flex max-w-lg flex-wrap items-center justify-center gap-3 rounded-2xl border border-border bg-card p-3 text-sm"><span className="badge uppercase">{account.tier} tier</span><span><strong className="tabular-nums">{account.availableCredits.toLocaleString()}</strong> available credits</span><a className="font-semibold public-accent underline" href={`${env.studyAppUrl}/subscription`}>Manage membership</a></div>}
        {hasAnnual && <div className="mt-5 inline-flex rounded-full border border-border p-1 text-sm">
          <Link href={account ? '/plans' : '/pricing'} className={`rounded-full px-4 py-1.5 ${cycle === 'monthly' ? 'bg-accent text-accent-foreground font-bold' : ''}`}>Monthly</Link>
          <Link href={`${account ? '/plans' : '/pricing'}?cycle=annual`} className={`rounded-full px-4 py-1.5 ${cycle === 'annual' ? 'bg-accent text-accent-foreground font-bold' : ''}`}>Yearly</Link>
        </div>}
      </div>

      {status !== 'live' && <p className="mx-auto mb-6 max-w-2xl rounded-xl border border-border bg-muted/60 p-3 text-center text-sm">
        {status === 'stale' ? 'Showing the last known prices; they may be slightly out of date.' : 'Plans are temporarily unavailable.'}{' '}
        <a className="font-semibold text-primary underline" href={`${env.studyAppUrl}/subscription`}>See current plans on ilmai.study</a>
      </p>}

      <div className="mx-auto grid max-w-6xl items-stretch gap-4 md:grid-cols-3">
        {shown.map((plan: StudyPlan) => {
          const free = plan.tier === 'FREE';
          const paidPrices = plan.prices.filter((p) => p.provider !== 'none' && p.amount > 0);
          const usd = paidPrices.find((p) => p.currency === 'USD') ?? paidPrices[0];
          const other = paidPrices.find((p) => p.currency !== (usd?.currency ?? 'USD'));
          const popular = plan.tier === 'PRO';
          const onlineFeatures = planFeatures(flags, plan.tier.toLowerCase() as 'free' | 'pro' | 'elite');
          const TierIcon = free ? Sparkles : popular ? Zap : Crown;
          return <article key={plan.id} className={`card relative flex min-w-0 flex-col rounded-3xl p-5 ${popular ? 'border-2 border-primary shadow-glow' : ''}`}>
            {popular && <span className="badge absolute -top-3 left-1/2 -translate-x-1/2">Popular</span>}
            <div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><TierIcon className="h-5 w-5"/></span><h2 className="text-xl font-bold">{plan.name}</h2></div>
            <p className="mt-2 md:min-h-10 text-sm text-muted-foreground">{free ? 'Get started with the shared AI credit wallet.' : 'More AI credits and access to Online features for this tier.'}</p>
            <div className="mt-3 md:min-h-[6.25rem]">
              <p className="text-4xl font-extrabold tabular-nums tracking-tight">{free ? 'Free' : usd ? formatPrice(usd) : 'Price unavailable'}</p>
              {!free && usd && <p className="mt-1 text-xs text-muted-foreground">{periodLabel(plan.periodDays)}</p>}
              {!free && usd && transactionFeeRate > 0 && <p className="mt-1 text-xs text-muted-foreground">Plus {new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(transactionFeeRate)} transaction fee at checkout; taxes may apply.</p>}
              {!free && other && <p className="mt-1 text-sm font-semibold public-accent">or {formatPrice(other)}</p>}
            </div>
            <div className="mt-4 md:min-h-[5.5rem] rounded-xl bg-accent/60 px-4 py-3">
              {free ? <>
                <p className="text-xs text-muted-foreground">Signup credits</p>
                <p className="mt-1 text-lg font-bold tabular-nums">{signupCredits != null ? signupCredits.toLocaleString() : 'Unavailable'}</p>
                <p className="mt-2 text-xs text-muted-foreground">{dailyFreeCreditTarget != null ? `Daily free wallet top-up target: ${dailyFreeCreditTarget.toLocaleString()} credits` : 'Daily top-up target unavailable'}</p>
              </> : <>
                <p className="text-xs text-muted-foreground">AI credits included</p>
                <p className="mt-1 text-lg font-bold tabular-nums">{plan.creditsPerPeriod.toLocaleString()}</p>
              </>}
            </div>
            <div className="mt-4">
            {free
              ? account ? <span className="btn-outline w-full justify-center">{account.tier === 'free' ? 'Current tier' : 'Free tier'}</span> : <Link href="/signup" className="btn-outline w-full justify-center">Start for free<ArrowRight className="h-4 w-4" /></Link>
              : account && account.tier !== 'free' ? <a href={`${env.studyAppUrl}/subscription`} className="btn-outline w-full justify-center">Manage membership<ArrowRight className="h-4 w-4" /></a>
                : status === 'live' && usd && secureOnlineCheckout ? <OnlineCheckoutButton planId={plan.id} label={`Choose ${plan.name}`} className={`${popular ? 'btn-primary' : 'btn-outline'} w-full justify-center`} fallbackHref={checkoutHref(plan)} />
                : status === 'live' && usd ? <a href={checkoutHref(plan)} className={`${popular ? 'btn-primary' : 'btn-outline'} w-full justify-center`}>Choose {plan.name}<ArrowRight className="h-4 w-4" /></a>
                : <a href={`${env.studyAppUrl}/subscription`} className="btn-outline w-full justify-center">{status === 'stale' ? 'Check current availability' : 'Check availability'}<ArrowRight className="h-4 w-4" /></a>}
            </div>
            <ul className="mt-4 flex-1 space-y-1.5 border-t border-border pt-3 text-sm">
              {onlineFeatures.map((f) => <li key={f.key} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 public-accent" /><span>{f.label}</span></li>)}
              {!onlineFeatures.length && <li className="text-muted-foreground">Online feature availability is currently unavailable.</li>}
            </ul>
          </article>;
        })}
        {!shown.length && <p className="col-span-full text-center text-sm text-muted-foreground">No plans to show right now.</p>}
      </div>

      <div className="mx-auto mt-6 max-w-4xl rounded-2xl border border-border p-4 text-center">
        <ShieldCheck className="mx-auto mb-2 h-5 w-5 text-primary" />
        <h2 className="font-bold">Secure payment and transparent credits</h2>
        <p className="mt-1 text-sm text-muted-foreground">{secureOnlineCheckout ? 'Checkout opens securely on ilmai.study using your verified Online account, then returns here.' : 'Checkout opens on ilmai.study (you may need to sign in with the same account).'} Plan credits are spent before wallet credits, and unused plan credits expire at the end of the period.</p>
        <p className="mt-2 text-xs text-muted-foreground">Credits are usage units, not cash or a fixed count of model tokens. Actual usage depends on the selected model and feature.</p>
      </div>
    </section>
  );
}
