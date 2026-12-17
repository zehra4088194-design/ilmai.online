import { createClient } from '@/lib/supabase/client';
import { authAppOrigin, authCallbackPath } from '@/lib/auth-redirect';

export async function verifySignupCode(email: string, code: string): Promise<void> {
  if (!/^\d{6,10}$/.test(code)) throw new Error('Enter the verification code from your email.');
  const { data, error } = await createClient().auth.verifyOtp({ email, token: code, type: 'email' });
  if (error || !data.session) throw new Error('The code is invalid or expired. Use the newest code or request another email.');
}

export async function requestSignupConfirmation(email: string, next: string, origin: string, captchaToken?: string): Promise<void> {
  const { error } = await createClient().auth.resend({
    type: 'signup',
    email,
    options: {
      emailRedirectTo: `${authAppOrigin(origin)}${authCallbackPath(next)}`,
      ...(captchaToken ? { captchaToken } : {}),
    },
  });
  if (error) throw new Error('Unable to send another confirmation email right now. Please try again later.');
}
