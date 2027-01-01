import { safeAuthRedirect } from '@/lib/auth-redirect';
export const LOGIN_RESEND_SECONDS=60;
export function loginCodeDestination(value:string|null|undefined){
  const next=safeAuthRedirect(value);
  return next.startsWith('/reset-password')?'/chat':next;
}
export function validEmailCode(value:string){return /^\d{6,10}$/.test(value);}
async function action(body:unknown){
 const response=await fetch('/api/auth/login-code',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body)});
 const data=await response.json();
 if(!response.ok||data.ok!==true)throw new Error(typeof data.error==='string'?data.error:'Sign-in is temporarily unavailable. Please try again.');
}
export async function requestLoginCode(email:string,next:string,captchaToken?:string){
 await action({action:'request',email:email.trim(),next:loginCodeDestination(next),...(captchaToken?{captchaToken}:{})});
}
export async function verifyLoginCode(email:string,code:string){
 if(!validEmailCode(code))throw new Error('Enter the verification code from your sign-in email.');
 await action({action:'verify',email:email.trim(),code});
}
