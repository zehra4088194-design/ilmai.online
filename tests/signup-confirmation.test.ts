import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyOtp, resend } = vi.hoisted(() => ({ verifyOtp: vi.fn(), resend: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { verifyOtp, resend } }) }));

import { verifySignupCode, requestSignupConfirmation } from '../src/lib/signup-confirmation';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://ilmai.online');
});
afterEach(() => vi.unstubAllEnvs());
describe('signup email confirmation', () => {
  it('verifies the email and code using Supabase and requires a real session', async () => {
    verifyOtp.mockResolvedValue({ data: { session: { access_token: 'test-session' } }, error: null });
    await expect(verifySignupCode('student@example.test', '123456')).resolves.toBeUndefined();
    expect(verifyOtp).toHaveBeenCalledWith({ email: 'student@example.test', token: '123456', type: 'email' });
  });
  it.each(['12345', '123456x', '12345678901'])('rejects malformed code %s without calling Supabase', async (code) => {
    await expect(verifySignupCode('student@example.test', code)).rejects.toThrow('Enter the verification code');
    expect(verifyOtp).not.toHaveBeenCalled();
  });
  it('does not treat a missing session as verified', async () => {
    verifyOtp.mockResolvedValue({ data: { session: null }, error: null });
    await expect(verifySignupCode('student@example.test', '123456')).rejects.toThrow('invalid or expired');
  });
  it('does not leak auth errors or tokens', async () => {
    verifyOtp.mockResolvedValue({ data: { session: null }, error: { message: 'internal secret' } });
    await expect(verifySignupCode('student@example.test', '123456')).rejects.toThrow('The code is invalid or expired.');
  });
  it('resends signup confirmation with a fresh captcha and retains a valid redirect', async () => {
    resend.mockResolvedValue({ error: null });
    await requestSignupConfirmation('student@example.test', '/settings', 'https://ilmai.online', 'fresh-token');
    expect(resend).toHaveBeenCalledWith({
      email: 'student@example.test', type: 'signup',
      options: { emailRedirectTo: 'https://ilmai.online/auth/callback?next=%2Fsettings', captchaToken: 'fresh-token' },
    });
  });
  it('rejects unsafe destinations and keeps resend failure generic', async () => {
    resend.mockResolvedValue({ error: { message: 'internal secret' } });
    await expect(requestSignupConfirmation('student@example.test', '//evil.test', 'https://ilmai.online')).rejects.toThrow('Unable to send another confirmation email');
    expect(resend).toHaveBeenCalledWith({
      email: 'student@example.test', type: 'signup',
      options: { emailRedirectTo: 'https://ilmai.online/auth/callback?next=%2Fchat' },
    });
  });
});
