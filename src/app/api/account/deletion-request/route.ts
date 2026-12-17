import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { authAppOrigin } from '@/lib/auth-redirect';
import { queueAccountDeletionRequest } from '@/lib/email';

export const dynamic = 'force-dynamic';

function response(status: number, body: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: NextRequest) {
  // This endpoint is only used from our same-origin web form. Never accept
  // arbitrary addresses or IDs from the client or allow a cross-site request.
  if (request.headers.get('origin') !== authAppOrigin(request.nextUrl.origin) ||
      !request.headers.get('content-type')?.startsWith('application/json')) {
    return response(403, { error: 'Invalid request origin.' });
  }
  try {
    const body = await request.json().catch(() => null);
    if (body?.confirmed !== true) return response(400, { error: 'Confirm the deletion request first.' });
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    const user = data.user;
    if (error || !user || !user.email || !user.email_confirmed_at) {
      return response(401, { error: 'Sign in with a verified email, or use the public email request option.' });
    }
    const delivered = await queueAccountDeletionRequest({ userId: user.id, email: user.email });
    if (!delivered) return response(503, { error: 'Unable to deliver the request. Please use the email request option.' });
    return response(200, { status: 'submitted' });
  } catch {
    return response(503, { error: 'Unable to deliver the request. Please use the email request option.' });
  }
}
