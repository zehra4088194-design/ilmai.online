import Image from 'next/image';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  const sizeClass = cn('h-8 w-8 shrink-0 object-contain', className);

  return (
    <Image
      src="/icon.png"
      alt=""
      aria-hidden
      width={64}
      height={64}
      unoptimized
      className={sizeClass}
    />
  );
}

export function Logo({ href = '/', className, showName = false }: { href?: string; className?: string; showName?: boolean }) {
  return (
    <Link
      href={href}
      aria-label="Ilm AI home"
      className={cn('inline-flex shrink-0 items-center justify-center gap-2', className)}
    >
      <LogoMark className="h-10 w-10" />
      {showName && <span className="text-lg font-extrabold tracking-tight">ilm<span className="public-accent">AI</span></span>}
    </Link>
  );
}
