# ILMAI native billing — staged integration and safety gates

## Current catalog
RevenueCat Test Store: offering default, packages pro_monthly and elite_monthly, products ilmai_pro_monthly and ilmai_elite_monthly, entitlements pro and elite. The legacy demo products must not grant paid ILMAI access.

## Sandbox webhook
The new route POST /api/webhooks/revenuecat/sandbox is deliberately non-settling. Configure a unique, random server-only REVENUECAT_SANDBOX_WEBHOOK_SECRET of at least 32 characters in the deployment environment, optionally restrict REVENUECAT_TEST_APP_ID to the Test Store app ID, and set the RevenueCat webhook authorization header to Bearer followed by that secret. Select sandbox only in the dashboard. After deploying this PR to a test environment, use Send test event. The receiver validates auth, bounded JSON, environment, app and catalog mapping. Responses include settled:false. No DB or credit writes, emails or production grants. Dashboard TEST messages are acknowledged without settlement regardless of the sample environment. Do not point production events at this route.

## Production integration gates
The current payments, subscriptions and webhook_events tables only accept paddle/paypro; payments currency is USD/PKR. The current apply_paid_payment RPC replaces the user's shared allowance and sets the plan. A naive new provider call could overwrite an active higher plan or reset a period from a delayed/replayed event. Before enabling live Play purchases, add reviewed migrations and an atomic reconciliation path, transaction/event uniqueness, verified provider receipt ownership, test vs production segregation, cross-provider subscription precedence, renewal period ordering, refund/expiration handling with remaining reserved credits, and an explicit transfer/restore policy. Do not make entitlement or credit decisions from a mobile client. Follow RevenueCat's server-side subscriber reconciliation guidance. Test with a staging database and competing Paddle/PayPro/Play events before production.

## Central price sync
The admin price remains the source quote; Google Play is authoritative for displayed/charged local prices. For each existing Play subscription product and its monthly base plan, call the Android Publisher API pricing:convertRegionPrices with the admin tax-exclusive price, then read the existing subscription and build a preview with src/lib/play-price-preview.ts. The helper rejects missing regional conversion, incompatible currencies and non-monthly plans. It preserves existing regional availability. It does not issue network requests, patch prices, or migrate legacy renewal cohorts. Actual sync still needs verified Google Play service account authorization, production product/base-plan IDs, tax basis, region policy and a retryable admin reconciliation workflow. Google Play offer discounts are not arbitrary per-transaction amounts. Existing subscriber price migration is a separate operation and must respect Google consent requirements.

References:
- https://www.revenuecat.com/docs/integrations/webhooks
- https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields
- https://developers.google.com/android-publisher/api-ref/rest/v3/monetization/convertRegionPrices
- https://developers.google.com/android-publisher/api-ref/rest/v3/monetization.subscriptions/patch

No production schema, provider prices, subscriptions or existing website UI have been changed by this branch.

## Implemented admin price synchronization (disabled by default)
The admin now reads the saved plan price, obtains a Google service-account OAuth token, fetches the configured existing subscription, converts regional prices using Google's tax-aware API, and previews the exact changes. A separate apply action re-fetches and fingerprints the saved plan and provider catalog before PATCH; no creation, plan activation, or existing subscriber price migration is performed. It requires the server-side service account JSON, verified real Play product and base-plan IDs, and explicit `GOOGLE_PLAY_PRICE_SYNC_ENABLED=true`. No provider credentials are included. Real provider access, tax basis and regional pricing must be validated before enabling writes. This is centralized admin-controlled sync, not silent background synchronization.

Automatic sync on admin save is now supported separately: after real Google Play credentials, product IDs, tax basis and manual sync have been verified, set both GOOGLE_PLAY_PRICE_SYNC_ENABLED=true and GOOGLE_PLAY_AUTO_SYNC_ON_SAVE=true. Price/currency changes to active monthly paid plans trigger a checked regional catalog update. No change to renewal cohorts or duration. If Google rejects the update, the admin sees a failure and can retry the saved price via preview/apply. DB and Google are independent systems; the remote update is not an atomic DB transaction. Leave both switches off until production setup is verified.
