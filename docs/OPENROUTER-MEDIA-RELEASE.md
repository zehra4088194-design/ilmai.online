# OpenRouter media launch (staged; do not enable before verification)

This change introduces a guarded OpenRouter route behind the existing Online image/video feature config. It doesn't change text chat, the shared wallet settings, Study AI, or the existing user tiers. Legacy Picsart job retrieval remains available for already submitted jobs. Do not start new paid generations until the following are verified in order.

## Risk found on the old path
Both old generators settle the fixed credit amount, record zero USD, and do not quote model/option-specific provider cost. The previous video rate of 100 credits/sec corresponds to $0.01/sec using 10,000 credits/USD, while many OpenRouter video models cost above that. A successful wallet debit alone is not proof of profit. Nobody had a historical image/video wallet generation at the time of audit. The cheapest active shared USD offer matters, not just Online's own price.

## Pricing and spend controls
- Reserve a model-, duration-, resolution-, audio- and reference-specific estimate with 25% headroom. Settle only reported OpenRouter cost multiplied by the shared credits/USD and the explicit media multiplier. The user confirms the maximum quote; a changed price requires a refresh. The unused reserve is released on successful settlement.
- Proposed initial multiplier **2.5**, not enabled by this code. At 10,000 credits/USD: Recraft Flash $0.007 => 175 credits actual, ~219 reserved; Grok Imagine Video Lite 480p five seconds without first-frame input $0.10 => 2,500 actual, 3,125 reserved. Prices are examples from the public catalogue of 30 Dec 2026, not guaranteed current prices.
- Application checks all current active shared-wallet USD plan prices, including parent plans. Provider cost per credit must be no more than half the cheapest gross USD price per credit. This is a conservative guard, not net-profit proof: local taxes, payment fees, storage, promotional credits, refunds, moderation-billed failures and provider cancellations remain business expenses.
- Start with **a distinct standard inference API key from the same OpenRouter account** and set a daily provider key limit (suggest $2). Store only in Cloudflare Worker secret OPENROUTER_MEDIA_API_KEY; leave the existing chat key untouched. Set OPENROUTER_MEDIA_KEY_CAP_USD to the approved maximum. The Worker rejects unlimited/missing/non-daily/out-of-ceiling media keys before sending a paid request. No fallback to chat key or Picsart for the OpenRouter branch.
- Do not enable provider-specific BYOK accounts or uncapped balance auto-topups for this launch. No real provider test was made by the code author.
- Only currently verified predictable per-image or per-second SKU models are offered. The live catalogue must match the reviewed provider and supported parameters. Unknown token/megapixel/minimum SKUs are excluded. Text-to-video is the initial scope; reference images for video are intentionally disabled because quote and replay rules need additional validation. Image batches are limited to one output.

## Deployment
1. Merge tested changes to Online and the additive Study repository migration `040_online_video_reservation_lease.sql` only after approval. Apply the approved migration to the shared production database; verify service-role-only RPC grants, real PostgreSQL concurrency, and legacy/text/Study behavior. Never execute archived Online migrations.
2. Deploy the **Cloudflare AI Router Worker** (new media routes and key protection), not only Coolify. Verify health and capped media key. Never paste the secret in chat.
3. Redeploy **ilmai.online** on Coolify. Configure authenticated `GET /api/cron/media-reconcile` every minute (Authorization Bearer CRON_SECRET). Verify it runs without a signed-in browser. Verify the existing Study wallet expiration schedule too. Provider job retention and bounded two-hour reservation protection must be observed.
4. Configure the feature flags through approved admin/DB change: `media_provider: "openrouter"`, explicit `openrouter_allowed_models`, `openrouter_cost_multiplier: 2.5`, `openrouter_max_cost_usd` per feature (suggest 0.10 image, 0.50 video; holds include headroom), max duration 10 seconds and one active video job per user. Keep FREE excluded, keep image/video disabled until paid smoke approval, preserve existing provider IDs for historical jobs.
5. With approved small budget, create one synthetic image and one short 480p video; verify real provider USD, actual credit debit, declared reservation/release, private media asset availability only after atomic settlement, account isolation, ambiguous submit replay, and unattended completion. Reconcile any provider-billed unsuccessful output; it is an expense, not zero. Confirm native Online clients supply maximum quote before enabling them; older binaries fail closed on missing quote rather than spending unexpectedly.
6. Only then turn on the approved paid generation options. Monitor daily provider spend vs actual ledger and sales; never claim a provider credit charge is revenue or that no loss is possible.

### Provider documentation
https://openrouter.ai/docs/guides/overview/multimodal/image-generation
https://openrouter.ai/docs/api_reference/videos
https://openrouter.ai/docs/api_reference/limits

### Read-only readiness and catalogue troubleshooting

Redeploy the AI Router Worker before the web build to enable signed `GET /providers/media-health` detailed reason codes and `GET /providers/media-catalogue` metadata batching. The admin Models screen displays key readiness separately even if a catalogue request is rate-limited. The image/video metadata batch bounds upstream checks to four concurrently per request and caches only projected catalogue metadata for 60 seconds; a refresh during that minute may return cached metadata. No rate gate, model allowlist, paid launch flag, wallet policy, or provider spending cap is changed. Paid submissions and allowlist updates still validate the current provider/model price independently.

Key health performs only OpenRouter `GET /api/v1/key` using the dedicated inference key, reports a fixed reason plus numeric HTTP status and per-key limit/reset/remaining, and never returns credential values, key labels/IDs, upstream raw errors, or prompts. For an absent/wrong binding, authentication error, management key, non-daily or mismatched limit, or exhausted remaining amount, correct the matching authorized configuration; do not weaken the approved cap. A ready result attests the per-key daily limit, not account-wide credit balance or successful generation.
