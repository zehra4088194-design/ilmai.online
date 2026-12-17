# Native security verification
The Android app opens `/auth/native-verification` in a restricted WebView only while the user is completing an auth challenge. It is not a website wrapper. No email address, password, access token or refresh token is sent to this page. The existing public Turnstile site key is used; the server secret never enters the app.
- Email sign in, sign up and password recovery send the one-use challenge token to Supabase Auth with their normal action. Do not also call Siteverify on the same token.
- Google runs the existing same-origin server verification, including hostname/action checks, before the normal system-browser OAuth flow.
- Sign-up availability uses the same server setting as the website.
- Deploy this route before building the corresponding Android app. Keep existing Supabase redirect URLs `ilmai://auth/callback` and `ilmai://auth/reset-password` allowed.
- Verify device behavior with an actual test account and real Turnstile configuration before release. Do not disable CAPTCHA to work around an integration error.
