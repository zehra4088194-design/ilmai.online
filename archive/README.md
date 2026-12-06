# archive/

Nothing in this folder is compiled, deployed or run (it is excluded from tsconfig and Docker builds).

- `supabase-migrations-archive/` – the original ilmai.online migrations 0001-0025, written for its OLD standalone Supabase
  project. **Do not run them** on the shared project (they would collide with ilmai.study's `profiles`, `subscriptions`,
  `conversations`, `handle_new_user`). Their content now lives in the ilmai.study repo: `database/migrations/015-022`
  (schemas `wallet` and `online`).
- `legacy-billing/` – the old checkout / Paddle + PayPro webhooks / billing admin / plans UI of this app. All billing now
  lives only in ilmai.study. The public routes were replaced by `410 Gone` stubs so a stray webhook or old link fails loudly.
  Kept only as reference for adding PayPro/PayFast to ilmai.study (see GO_LIVE_GUIDE, "Adding PayPro / PayFast").
