import Link from 'next/link';
import { Check, Sparkles, ArrowRight, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { env } from '@/lib/env';
import { checkoutHref, formatPrice, getStudyPlans, type StudyPlan } from '@/lib/study-plans';

export const metadata = { title: 'Pricing | Ilm AI', description: 'Ilm AI plans. One account and one AI credit wallet across ilmai.online and ilmai.study.' };
export const revalidate = 60;

const periodLabel = (days: number) => (days >= 365 ? 'per year' : days === 30 ? 'per month' : `per ${days} days`);

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ cycle?: string }> }) {
  const cycle = (await searchParams).cycle === 'annual' ? 'annual' : 'monthly';
  const { plans, status, transactionFeeRate } = await getStudyPlans();
  // Free card + (for the chosen billing cycle) the paid cards; only plans flagged "show on ilmai.online" arrive here.
  const shown = plans
    .filter((p) => p.tier === 'FREE' || p.cycle === cycle || p.cycle === 'one_time' || p.cycle === 'none')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const hasAnnual = plans.some((p) => p.cycle === 'annual');

  return <main className="min-h-dvh bg-background">
    <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5">
      <Logo />
      <nav className="flex items-center gap-2"><Link href="/login" className="btn-ghost">Sign in</Link><Link href="/signup" className="btn-primary">Get started</Link></nav>
    </header>
    <section className="mx-auto max-w-6xl px-5 pb-16 pt-10">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <span className="badge mb-3"><Sparkles className="h-3.5 w-3.5" /> One account, one credit wallet</span>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">Clear plans. More room to create.</h1>
        <p className="mt-3 text-muted-foreground">Plans are bought on ilmai.study and work on both sites: your AI credits are shared between ilmai.online and ilmai.study.</p>
        {hasAnnual && <div className="mt-5 inline-flex rounded-full border border-border p-1 text-sm">
          <Link href="/pricing" className={`rounded-full px-4 py-1.5 ${cycle === 'monthly' ? 'bg-primary text-primary-foreground' : ''}`}>Monthly</Link>
          <Link href="/pricing?cycle=annual" className={`rounded-full px-4 py-1.5 ${cycle === 'annual' ? 'bg-primary text-primary-foreground' : ''}`}>Yearly</Link>
        </div>}
      </div>

      {status !== 'live' && <p className="mx-auto mb-6 max-w-2xl rounded-xl border border-border bg-muted/60 p-3 text-center text-sm">
        {status === 'stale' ? 'Showing the last known prices; they may be slightly out of date.' : 'Plans are temporarily unavailable.'}{' '}
        <a className="font-semibold text-primary underline" href={`${env.studyAppUrl}/subscription`}>See current plans on ilmai.study</a>
      </p>}

      <div className="mx-auto grid max-w-5xl items-stretch gap-5 md:grid-cols-3">
        {shown.map((plan: StudyPlan) => {
          const free = plan.tier === 'FREE';
          const usd = plan.prices.find((p) => p.currency === 'USD' && p.provider !== 'none') ?? plan.prices[0];
          const other = plan.prices.find((p) => p.currency !== (usd?.currency ?? 'USD'));
          const popular = plan.tier === 'PRO';
          return <article key={plan.id} className={`card relative flex flex-col p-6 ${popular ? 'border-primary shadow-glow' : ''}`}>
            {popular && <span className="badge absolute -top-3 left-1/2 -translate-x-1/2">Popular</span>}
            <h2 className="text-xl font-bold">{plan.name}</h2>
            <p className="mt-1 min-h-10 text-sm text-muted-foreground">{plan.description}</p>
            <div className="mt-5">
              <p className="text-3xl font-extrabold tabular-nums">{free ? 'Free' : usd ? formatPrice(usd) : 'Price unavailable'}</p>
              {!free && usd && <p className="mt-1 text-xs text-muted-foreground">{periodLabel(plan.periodDays)}</p>}
              {!free && usd && transactionFeeRate > 0 && <p className="mt-1 text-xs text-muted-foreground">Plus {new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(transactionFeeRate)} transaction fee at checkout; taxes may apply.</p>}
              {!free && other && <p className="mt-1 text-sm font-semibold text-primary">or {formatPrice(other)}</p>}
            </div>
            <div className="mt-4 rounded-xl bg-muted/70 px-3 py-3">
              <p className="text-xs text-muted-foreground">{free ? 'Free daily top-up' : 'AI credits included'}</p>
              <p className="mt-1 text-lg font-bold tabular-nums">{free ? 'Included' : plan.creditsPerPeriod.toLocaleString()}</p>
            </div>
            <ul className="my-5 flex-1 space-y-2 text-sm">
              {plan.features.map((f, i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{f}</span></li>)}
            </ul>
            {free
              ? <Link href="/signup" className="btn-outline w-full justify-center">Start for free<ArrowRight className="h-4 w-4" /></Link>
              : usd ? <a href={checkoutHref(plan)} className={`${popular ? 'btn-primary' : 'btn-outline'} w-full justify-center`}>Choose {plan.name}<ArrowRight className="h-4 w-4" /></a>
                : <a href={`${env.studyAppUrl}/subscription`} className="btn-outline w-full justify-center">Check availability<ArrowRight className="h-4 w-4" /></a>}
          </article>;
        })}
        {!shown.length && <p className="col-span-full text-center text-sm text-muted-foreground">No plans to show right now.</p>}
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-border p-5 text-center">
        <ShieldCheck className="mx-auto mb-2 h-5 w-5 text-primary" />
        <h2 className="font-bold">Secure payment and transparent credits</h2>
        <p className="mt-1 text-sm text-muted-foreground">Checkout opens on ilmai.study (you sign in with the same account). Plan credits are spent before wallet credits, and unused plan credits expire at the end of the period.</p>
        <p className="mt-2 text-xs text-muted-foreground">Credits are usage units, not cash or a fixed count of model tokens. Actual usage depends on the selected model and feature.</p>
      </div>
    </section>
    <footer className="border-t border-border/60 px-5 py-7">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 text-sm text-muted-foreground sm:flex-row">
        <span>© {new Date().getFullYear()} Ilm AI</span>
        <nav className="flex flex-wrap justify-center gap-x-4 gap-y-2">
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link><Link href="/terms" className="hover:text-foreground">Terms</Link>
          <Link href="/refunds" className="hover:text-foreground">Refunds</Link><Link href="/cookies" className="hover:text-foreground">Cookies</Link>
          <Link href="/acceptable-use" className="hover:text-foreground">Acceptable use</Link><Link href="/contact" className="hover:text-foreground">Contact</Link>
        </nav>
      </div>
    </footer>
  </main>;
}
