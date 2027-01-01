import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authAppOrigin, authCallbackPath } from '@/lib/auth-redirect';
import { clearRecoveryRequest, clearVerifiedRecovery, hasVerifiedRecovery, markRecoveryRequest, markVerifiedRecovery } from '@/lib/password-recovery';

const body = z.discriminatedUnion('action', [
  z.object({ action:z.literal('request'), email:z.string().trim().email().max(254), captchaToken:z.string().min(1).max(2048).optional() }),
  z.object({ action:z.literal('verify'), email:z.string().trim().email().max(254), code:z.string().regex(/^\d{6}$/) }),
  z.object({ action:z.literal('update'), password:z.string().min(8).max(1024), confirmation:z.string().max(1024) }),
]);
function respond(error?: string, status = 200) {
  return NextResponse.json(error ? {error} : {ok:true},{ status, headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'} });
}
export async function POST(req: NextRequest) {
  if (req.headers.get('origin') !== authAppOrigin(new URL(req.url).origin) || req.headers.has('authorization') || !req.headers.get('content-type')?.startsWith('application/json')) return respond('Invalid request.',403);
  try {
    const parsed=body.safeParse(await req.json());
    if (!parsed.success) return respond('Check the information and try again.',400);
    const value=parsed.data;
    const supabase=await createClient();
    if(value.action==='request'){
      if(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && !value.captchaToken) return respond('Complete the security check first.',400);
      // Supabase performs the existing CAPTCHA verification and recovery resend limits; never substitute a sign-in OTP.
      await clearVerifiedRecovery();
      await clearRecoveryRequest();
      const {error}=await supabase.auth.resetPasswordForEmail(value.email,{
        redirectTo:`${authAppOrigin(new URL(req.url).origin)}${authCallbackPath('/reset-password')}`,
        ...(value.captchaToken ? {captchaToken:value.captchaToken} : {}),
      });
      if(error) return respond('Unable to send a recovery email right now. Please wait and try again.',error.status===429?429:400);
      await markRecoveryRequest();
      return respond();
    }
    if(value.action==='verify'){
      await clearVerifiedRecovery();
      const { data, error }=await supabase.auth.verifyOtp({email:value.email,token:value.code,type:'recovery'});
      if(error || !data.session || !data.user) return respond('That code is invalid or expired. Use the latest email or request a new code.',error?.status===429?429:400);
      const {data:{user},error:userError}=await supabase.auth.getUser();
      if(userError || !user || user.id!==data.user.id || user.email?.toLowerCase()!==value.email.toLowerCase() || !await markVerifiedRecovery(data.session,user.id)) return respond('Recovery could not be verified. Request a new code.',400);
      await clearRecoveryRequest();
      return respond();
    }
    if(value.password!==value.confirmation) return respond('Passwords do not match.',400);
    if(!await hasVerifiedRecovery(supabase)) return respond('Your recovery session expired. Verify a new code or link.',403);
    const {error}=await supabase.auth.updateUser({password:value.password});
    if(error) return respond('Unable to update your password. Choose a different secure password and try again.',400);
    await clearVerifiedRecovery();
    await clearRecoveryRequest();
    return respond();
  } catch {
    return respond('Recovery is temporarily unavailable. Please try again.',503);
  }
}
