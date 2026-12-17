# Signup confirmation (email code + link)

The web signup form now moves to a separate confirmation screen when Supabase returns no session. New users may verify with either the one-time code or the original link. Resending uses the signup confirmation endpoint, a 60-second client cooldown and a fresh Turnstile challenge (where configured); Supabase's server-side rate limits and expiry remain authoritative.

## Hosted Supabase configuration (verified)

This project shares Auth with ilmai.study and the mobile apps. On 2026-12-17 the production **Confirm sign up** email template was verified to already include both `{{ .Token }}` and `{{ .ConfirmationURL }}`. No hosted configuration change is needed. If the template is changed in the future, preserve the existing confirmation link and redirect logic. The following snippet is an example for restoring code support if omitted:

```html
<p>If your signup screen asks for a verification code, enter this one-time code:</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 5px;">{{ .Token }}</p>
<p>Alternatively, use the confirmation link in this email. Do not share this code.</p>
```

Keep email confirmation enabled. Do not disable CAPTCHA or change the site's redirect allowlist to make this work. Other email templates (password reset, magic link, etc.) do not need to change. Newly sent emails already include a code; older emails from a different template may be link-only.

## Release checks

1. Create a fresh disposable QA account on ilmai.online with an inbox you control. The page shows the verification form instead of the signup form, and Turnstile is not rerun.
2. Confirm the email includes the existing working confirmation link and code.
3. Use a wrong/expired code; no session should be established. Enter the most recent correct code; chat opens and the user is signed in.
4. On a different new QA account, follow the existing link. Confirm the original tab can resume when refocused.
5. Wait for resend, explicitly request another email and complete a fresh challenge; use the newest code/link.
6. Confirm sign-in and Google login still work; test signup via Study and native apps to ensure unchanged link behavior.
7. Confirm duplicate signup is not disclosed by the page; existing users are offered sign-in or password recovery.

No schema migration is required.
