import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const PROTECTED = ['/chat', '/compare', '/tools', '/settings', '/admin'];

export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return res; // not configured yet (first deploy)

  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list: { name: string; value: string; options: CookieOptions }[]) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  const path = req.nextUrl.pathname;

  if (!user && PROTECTED.some((p) => path === p || path.startsWith(p + '/'))) {
    const to = req.nextUrl.clone();
    to.pathname = '/login';
    to.searchParams.set('next', path);
    return NextResponse.redirect(to);
  }
  if (!error && user && (path === '/' || path === '/login' || path === '/login/code' || path === '/signup')) {
    const to = req.nextUrl.clone();
    to.pathname = '/chat';
    to.search = '';
    const redirect = NextResponse.redirect(to);
    for (const cookie of res.cookies.getAll()) redirect.cookies.set(cookie);
    redirect.headers.set('Cache-Control', 'private, no-store');
    return redirect;
  }
  return res;
}

export const config = {
  // Raw upload is authenticated and owner-checked in its Node route. Exclude
  // only that endpoint from middleware body buffering (Next 15 defaults to 10 MB).
  matcher: ['/((?!api/media/[^/]+/upload/?$|_next/static|_next/image|favicon.ico|api/health|api/cron|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)'],
};
