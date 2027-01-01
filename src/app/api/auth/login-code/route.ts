import { NextResponse,type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authAppOrigin,authCallbackPath } from '@/lib/auth-redirect';
import { loginCodeDestination } from '@/lib/email-code-login';
import { clearLoginRequest,hasLoginRequest,markLoginRequest } from '@/lib/email-code-login-proof';

const Body=z.discriminatedUnion('action',[
 z.object({action:z.literal('request'),email:z.string().trim().email().max(254),next:z.string().max(2048),captchaToken:z.string().min(1).max(2048).optional()}),
 z.object({action:z.literal('verify'),email:z.string().trim().email().max(254),code:z.string().regex(/^\d{6,10}$/)}),
]);
function respond(error?:string,status=200){
 return NextResponse.json(error?{error}:{ok:true},{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
export async function POST(req:NextRequest){
 const origin=authAppOrigin(new URL(req.url).origin);
 if(req.headers.get('origin')!==origin||req.headers.has('authorization')||!req.headers.get('content-type')?.startsWith('application/json'))return respond('Invalid request.',403);
 try{
  const parsed=Body.safeParse(await req.json());
  if(!parsed.success)return respond('Check the information and try again.',400);
  const value=parsed.data;
  const supabase=await createClient();
  if(value.action==='request'){
   if(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY&&!value.captchaToken)return respond('Complete the security check first.',400);
   await clearLoginRequest();
   const {error}=await supabase.auth.signInWithOtp({email:value.email,options:{shouldCreateUser:false,emailRedirectTo:`${origin}${authCallbackPath(loginCodeDestination(value.next))}`,...(value.captchaToken?{captchaToken:value.captchaToken}:{})}});
   // A missing account or disabled passwordless method yields the same generic success notice, no proof.
   if(error?.code==='otp_disabled'||error?.code==='user_not_found')return respond();
   if(error)return respond('Unable to send a sign-in email right now. Please wait and try again.',error.status===429?429:400);
   await markLoginRequest(value.email);
   return respond();
  }
  if(!await hasLoginRequest(value.email))return respond('Please request a new sign-in email on this device first. Sign-in requests expire after 15 minutes.',403);
  // Current provider email OTP method. It grants normal sign-in only; never issue a password recovery proof.
  const {data,error}=await supabase.auth.verifyOtp({email:value.email,token:value.code,type:'email'});
  if(error||!data.session||!data.user||data.user.email?.toLowerCase()!==value.email.toLowerCase())return respond('That sign-in code is invalid or expired. Use the latest sign-in email or request another.',error?.status===429?429:400);
  const {data:{user},error:userError}=await supabase.auth.getUser();
  if(userError||user?.id!==data.user.id)return respond('Unable to verify sign-in. Request a new code.',400);
  await clearLoginRequest();
  return respond();
 }catch{return respond('Sign-in is temporarily unavailable. Please try again.',503);}
}
