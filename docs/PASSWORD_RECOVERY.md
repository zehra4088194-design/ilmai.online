# Online password recovery

The forgot-password and reset-password pages accept the six-digit recovery code and account email, including on a different device. Code verification calls Supabase Auth's recovery OTP endpoint, never sign-in/confirmation OTP. The existing recovery link remains available: a same-browser PKCE request binds the server-generated verifier; direct recovery token-hash verification is also supported. Links lacking their original PKCE verifier (or predating this release) safely fall back to entering the current code or requesting a new email. Do not weaken the reset guard for previously issued links.

Password update requires a signed, HttpOnly 15-minute recovery proof bound to the authenticated Supabase user and session ID. A normal signed-in account or caller-controlled callback destination cannot grant reset permission. Successful updates clear the proof. Existing server-only Supabase service-role secret signs the purpose-separated proof; no new environment variable is required. It is never sent to clients. Supabase Auth remains authoritative for code expiration and resend/attempt limits; resend uses the existing Turnstile challenge/token where enabled and a 60-second UI cooldown. No shared Auth configuration changes are required or made.

Provider template: user's current Gmail recovery email already contains an OTP code. The provider's exact hosted template is not inspected by this change; preserve both the existing link and {{ .Token }} in the recovery template. See https://supabase.com/docs/guides/auth/auth-email-templates and https://supabase.com/docs/reference/javascript/auth-verifyotp.

Release smoke checks on a consenting disposable account:
- Request a fresh email and on a second browser/device enter its email and current code. Wrong/expired code cannot open the update form.
- Complete reset using matching passwords; verify old password fails and the new one signs in.
- Request a separate fresh email and follow its link in the initiating browser.
- A signed-in visitor navigating directly to /reset-password must see code verification, not an unrestricted update form; a signed-in visitor navigating to / goes to /chat.
- Verify signed-out / still displays the marketing landing page.

No real email or account mutation was performed during local automated tests.
