'use client';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { Sparkles, ArrowRight, ShieldCheck, Zap, Languages } from 'lucide-react';
import { iconFor } from '@/components/icons';
import { Logo } from '@/components/ui/Logo';

// Never hide the primary content until client animation/hydration: it must be
// readable on slow connections, with reduced motion, or without JavaScript.
const fade = (_i = 0) => ({ initial: false as const, animate: { opacity: 1, y: 0 } });

type LandingFeature = { key: string; label: string; description: string; icon: string };

export function Landing({ features }: { features: LandingFeature[] }) {
  const reduceMotion = useReducedMotion();
  return (
    <div className="public-site relative min-h-screen overflow-x-hidden">
      <div className="dots pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-5">
        <Logo showName />
        <nav className="flex items-center gap-2">
          <Link href="/pricing" className="btn-ghost !px-2 sm:!px-4">Pricing</Link>
          <Link href="/login" className="btn-ghost !px-2 sm:!px-4">Sign in</Link>
          <Link href="/signup" className="btn-primary !px-3">Get started <ArrowRight className="hidden h-4 w-4 sm:block" /></Link>
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl items-center gap-8 px-5 pb-10 pt-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:pb-14 lg:pt-14">
        <div className="text-center lg:text-left">
          <motion.span {...fade(0)} className="badge mb-4 !px-3.5 !py-1.5"><Sparkles className="h-3.5 w-3.5" /> Your AI workspace</motion.span>
          <motion.h1 {...fade(1)} className="text-balance text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-5xl xl:text-6xl">
            Every AI model.<br /><span className="public-accent">One beautiful place.</span>
          </motion.h1>
          <motion.p {...fade(3)} className="mx-auto mt-4 max-w-xl text-balance text-base leading-relaxed text-muted-foreground sm:text-lg lg:mx-0">
            AI tools for studying, teaching and creating, with one shared credit wallet. Explore the tools available on your plan.
          </motion.p>
          <motion.div {...fade(4)} className="mt-6 flex flex-wrap justify-center gap-3 lg:justify-start">
            <Link href="/signup" className="btn-primary !px-5 !py-3 text-base shadow-glow">Start free <ArrowRight className="h-4 w-4" /></Link>
            <Link href="/pricing" className="btn-outline !px-5 !py-3 text-base">Explore plans</Link>
          </motion.div>
          <p className="mt-4 text-sm text-muted-foreground">One account across ilmai.online and ilmai.study.</p>
        </div>
        <motion.div {...fade(5)} className="card relative overflow-hidden rounded-3xl p-4 text-left shadow-soft sm:p-6">
          <div className="absolute inset-x-0 top-0 h-1 bg-primary" />
          <div className="mb-5 flex items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2"><Sparkles className="h-4 w-4 public-accent"/><span className="text-sm font-semibold">Sample AI conversation</span></div>
            <span className="badge shrink-0">Example</span>
          </div>
          <div className="ml-auto mb-4 w-fit max-w-[90%] rounded-2xl rounded-br-md public-demo-user px-4 py-3 text-sm">Explain photosynthesis in simple terms.</div>
          <motion.div animate={reduceMotion ? undefined : { y: [0, -3, 0] }} transition={{ repeat: Infinity, duration: 5, ease: 'easeInOut' }}
            className="w-fit max-w-[95%] rounded-2xl rounded-bl-md border border-border bg-muted/50 px-4 py-4 text-sm leading-relaxed">
            Plants use sunlight, water and carbon dioxide to make their own food. This process is called <b>photosynthesis.</b>
          </motion.div>
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-border bg-background p-3 text-sm text-muted-foreground"><span className="flex-1">Ask a question…</span><ArrowRight className="h-4 w-4 public-accent"/></div>
        </motion.div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-14">
        <motion.h2 {...fade()} className="mb-6 text-center text-2xl font-extrabold tracking-tight sm:text-3xl">Your workspace, <span className="public-accent">your tools</span></motion.h2>
        <div className="grid gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3">
          {features.map(({ key, label, description, icon }, i) => { const Icon = iconFor(icon); return (
            <motion.div key={key} {...fade(i)} whileHover={{ y: -6 }} className="card group min-w-0 p-4 transition-shadow hover:shadow-glow sm:p-5">
              <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-accent text-accent-foreground transition group-hover:bg-primary group-hover:text-primary-foreground"><Icon className="h-5 w-5" /></div>
              <h3 className="mb-1.5 font-bold">{label}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
            </motion.div>
          ); })}
        </div>
        {!features.length && <p className="text-center text-muted-foreground">Current tool availability is temporarily unavailable. Please check again shortly.</p>}
        <div className="mt-7 grid gap-3 sm:grid-cols-3">
          {[{ Icon: Zap, t: 'Fast streaming' }, { Icon: ShieldCheck, t: 'Private by design' }, { Icon: Languages, t: 'Urdu & RTL ready' }].map(({ Icon, t }, i) => (
            <motion.div key={t} {...fade(i)} className="glass flex items-center justify-center gap-3 rounded-2xl px-5 py-4 font-semibold"><Icon className="h-5 w-5 text-primary" />{t}</motion.div>
          ))}
        </div>
      </section>

      <footer className="border-t border-border/60 px-5 py-7">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 text-sm text-muted-foreground sm:flex-row">
          <span>© {new Date().getFullYear()} Ilm AI</span>
          <nav className="flex flex-wrap justify-center gap-x-4 gap-y-2">
            <Link href="/pricing" className="hover:text-foreground">Pricing</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/refunds" className="hover:text-foreground">Refunds</Link>
            <Link href="/cookies" className="hover:text-foreground">Cookies</Link>
            <Link href="/acceptable-use" className="hover:text-foreground">Acceptable use</Link>
            <Link href="/contact" className="hover:text-foreground">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
