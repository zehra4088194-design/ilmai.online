import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/components/TurnstileCaptcha', () => ({ isTurnstileEnabled: true, TurnstileCaptcha: () => <span>Security challenge</span> }));
import { AccountSecurity } from '../src/components/AccountSecurity';

describe('account security settings', () => {
  it('offers password and deletion controls without mounting a CAPTCHA until requested', () => {
    const html = renderToStaticMarkup(<AccountSecurity accountId="verified-id" email="verified@example.test" />);
    expect(html).toContain('Change password');
    expect(html).toContain('href="/delete-account"');
    expect(html).not.toContain('Security challenge');
  });
});
