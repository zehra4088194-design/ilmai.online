# Billing and legal launch setup — shared project

All catalogue, price, shared credit-setting, checkout, Paddle notification, subscription and payment administration lives in **ilmai.study**. This repository has no active billing backend.

## 1. Configure study billing

1. Follow the delivered `GO_LIVE_GUIDE.md` for backup, approval and migrations `015–023`.
2. Open `https://ilmai.study/admin/billing-plans` as an administrator.
3. Review plan prices, credits per period, annual grants, features, active status, and `show_on_online`.
4. Configure Paddle only in study, including product IDs, API key, client token and notification secret.
5. Register the notification URL `https://ilmai.study/api/payments/paddle/webhook` and remove any old online billing destination.
6. Finish a study Paddle sandbox purchase/refund before production launch; the signed notification grants/reverses the shared wallet once.

## 2. Configure online pricing

- `STUDY_APP_URL=https://ilmai.study` is the server-side catalogue/checkout origin.
- `/pricing` reads study `/api/public/plans?audience=online`; monthly/yearly cards, prices, credits and the transaction fee rate come from that response.
- Checkout buttons point to study `/checkout?plan=<id>`. Online `/plans` and `/checkout` redirect to `/pricing`.
- Remove Paddle/PayPro variables from the online Coolify resource and build arguments. They are no longer used here.
- Online `/api/billing/*`, old payment notifications and `/api/admin/billing` return 410. They must never grant credits.
- Shared credit settings on online `/admin/settings` are read-only; edit them in study Billing & Credits.
- The old `archive/legacy-billing` is reference material for a future selected provider, excluded from the application build.

## 3. PayPro / PayFast later

Do not activate either provider in this repository. Once the owner chooses a provider, extend the study `PaymentProvider` adapter and shared `wallet.billing_plan_prices` + idempotent payment/refund flow. The final go-live guide names the exact files and steps. Institution plans remain separate and receive no plan-wallet credits.

## 4. Legal and support details

Complete the following Coolify runtime variables before opening registration and paid checkout to the public:

- `LEGAL_ENTITY_NAME`: the actual legal person or business operating the service.
- `LEGAL_POSTAL_ADDRESS`: a valid postal/contact address for the operator.
- `SUPPORT_EMAIL=contact@ilmai.online`: monitored general support and billing address.
- `FEEDBACK_EMAIL=feedback@ilmai.online`: monitored product feedback and suggestions address.
- `PRIVACY_CONTACT_EMAIL=contact@ilmai.online`: privacy requests (can use the same monitored contact inbox).
- `LEGAL_GOVERNING_LAW`: the governing law/jurisdiction selected by the operator after legal review.
- `LEGAL_DATA_REGIONS`: actual countries/regions used by the Supabase project, Backblaze B2 bucket, email, AI/model, payment and infrastructure providers for this deployment.

Configure `ADMIN_EMAILS=ilmai.store2@gmail.com` to recognise the owner account as an administrator. For transactional mail, set `EMAIL_FROM=Ilm AI <contact@ilmai.online>` and verify the `ilmai.online` domain and sender in Resend before enabling transactional emails. Create the `contact@ilmai.online` and `feedback@ilmai.online` mailboxes or forwarding aliases, and make sure someone monitors them.

The public policies are available at:

- `/privacy`
- `/terms`
- `/refunds`
- `/cookies`
- `/acceptable-use`
- `/contact`

These policy drafts reflect the current application architecture. They are not a substitute for advice from a lawyer familiar with the operator's business and the countries where its customers are located. Confirm the data regions and legal operator information before launch; do not leave the legal configuration fields blank.

## 5. Acceptance checks

- Study admin price changes reach the public feed and online pricing after cache revalidation (up to 60 seconds).
- The paid card never claims “Free” when no enabled price exists.
- A study outage shows a stale banner for a cached response up to 24 hours; without one, online links to current study plans.
- A logged-out study checkout preserves the selected plan through the login redirect.
- A sandbox payment/refund changes the same balance visible in both apps and replayed notifications do not grant twice.
- Verify email/Google sign-in on both domains, shared Auth CAPTCHA compatibility and each domain's policy/support links.

Local mocked tests do not prove provider-account approval, real payment settlement, email delivery or deployed OAuth configuration. Complete those checks in the configured sandbox/deployments before enabling live billing.
