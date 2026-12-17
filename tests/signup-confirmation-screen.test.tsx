import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/ui/Logo', () => ({ Logo: () => <span>Ilm AI</span> }));
vi.mock('@/components/TurnstileCaptcha', () => ({
  isTurnstileEnabled: true,
  TurnstileCaptcha: () => <span>Security challenge</span>,
}));

import { SignupConfirmation } from '../src/components/SignupConfirmation';

describe('signup confirmation screen', () => {
  it('shows code entry, sign-in fallback and resend cooldown without immediately mounting another CAPTCHA', () => {
    const html = renderToStaticMarkup(<SignupConfirmation email="student@example.test" next="/settings" onBack={() => {}} />);
    expect(html).toContain('Verify your email');
    expect(html).toContain('student@example.test');
    expect(html).toContain('one-time-code');
    expect(html).toContain('Verify code');
    expect(html).toContain('Resend code in 60s');
    expect(html).toContain('/login?next=%2Fsettings');
    expect(html).not.toContain('Security challenge');
    expect(html).not.toContain('Create account');
    expect(html).not.toContain('type="password"');
  });
});
