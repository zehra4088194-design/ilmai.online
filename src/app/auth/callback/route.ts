import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { clearRecoveryRequest, hasRecoveryRequest, markVerifiedRecovery } from '@/lib/password-recovery';
import { authAppOrigin, safeAuthRedirect } from '@/lib/auth-redirect';

export async function GET(req: NextRequest) {
  const requestUrl = new URL(req.url);
  const { searchParams } = requestUrl;
  const origin = authAppOrigin(requestUrl.origin);
  const next = safeAuthRedirect(searchParams.get('next'));
  const failure = next === '/reset-password'
    ? '/forgot-password?error=recovery'
    : `/login?error=auth&next=${encodeURIComponent(next)}`;
  let destination = failure;

  try {
    const code = searchParams.get('code');
    if (code && !searchParams.has('error')) {
      const supabase = await createClient();
      const isRecovery = next === '/reset-password';
      // A caller-supplied next or a normal login code is not a recovery credential.
      const requestedRecovery = isRecovery && await hasRecoveryRequest();
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (isRecovery) await clearRecoveryRequest();
      if (!error) {
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (user && !userError) {
          if (!isRecovery) destination = next;
          else if (requestedRecovery && 'redirectType' in data && data.redirectType === 'recovery' && await markVerifiedRecovery(data.session,user.id)) destination = next;
        }
      }
    }
  } catch {
    // Do not reflect provider errors, codes, tokens or verifier details in the URL/logs.
  }

  const response = NextResponse.redirect(new URL(destination, origin));
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
