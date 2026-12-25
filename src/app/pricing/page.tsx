import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';
import { PricingContent } from '@/components/billing/PricingContent';

export const metadata = { title: 'Pricing | Ilm AI', description: 'Ilm AI plans. One account and one AI credit wallet across ilmai.online and ilmai.study.' };
export const dynamic = 'force-dynamic';

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ cycle?: string }> }) {
  const { cycle } = await searchParams;
  return <main className="public-site min-h-dvh bg-background">
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-5">
      <Logo showName />
      <nav className="flex items-center gap-2"><Link href="/login" className="btn-ghost">Sign in</Link><Link href="/signup" className="btn-primary">Get started</Link></nav>
    </header>
    {await PricingContent({ cycle })}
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
