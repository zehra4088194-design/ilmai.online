# Ilm AI · ilmai.online

Every AI model, one beautiful place – built for students and teachers (English · اردو · Roman Urdu).

**Stack:** Next.js 15 (App Router, TypeScript) · Tailwind 3 · Framer Motion · Supabase (Auth + Postgres + RLS) · Cloudflare Workers (signed AI gateway) · OpenRouter (model catalogue + primary inference gateway) · Backblaze B2 (S3 API) · Docker → Coolify.

## What exists today
| Area | Status |
|---|---|
| **Multi-model chat (AI-Fiesta style)** – pick 1-4 models, answers stream side by side, each model keeps its own thread; saved history | ✅ |
| **Student / Teacher modes** in the sidebar (like GPTs/plugins): Study Buddy, Homework Helper, Quiz Me, Exam Prep, Writing Coach, Language Tutor · Lesson Planner, Quiz & Test Builder, Worksheet Maker, Grading Assistant, Parent Notices, Classroom Ideas. Each = hidden prompt + starters + optional tool. Editable in `/admin/modes` | ✅ |
| **Quiz engine** – generate MCQ / true-false quizzes (free models), interactive card in chat, instant feedback, score, review, retry wrong, "explain my mistakes", saved attempts | ✅ |
| **Smart suggestions** – 3 "ask next" chips after every answer + "Quiz me on this" (free models, costs no credits, daily cap) | ✅ |
| Streaming, markdown/code copy, Urdu RTL, live OpenRouter model catalogue, free/pro/elite tiers | ✅ |
| Shared AI credits wallet (real provider usage); daily top-up managed by ilmai.study | ✅ |
| **Admin panel** – analytics (+ learning stats), feature switches, models, study modes, users/credits, usage log, media (B2), teacher skills, settings | ✅ |
| Image generation (OpenRouter → B2) | ✅ API+UI (verify model id) |
| Presentations: topic → slide JSON | ✅ · PPTX/PDF export ⏳ |
| Video generation, Teacher test maker (photos → PDF), file upload UI, web search, voice | ⏳ scaffolded – see `docs/ROADMAP.md` |

## Feature switches
Every feature is a row in `feature_flags`; **/admin/features** controls `enabled` (API works) · `visible` (shown) · `coming_soon` (locked) · `min_plan`. Admins can always use everything. Server routes call `requireFeature(key, …)`.

## Run locally
```bash
cp .env.example .env.local      # see docs/SETUP.md
npm install && npm run dev      # http://localhost:3000
```
Database: use the **existing ilmai.study Supabase project** (`bvbipddsowwivuynuuuu`). The reviewed shared migrations live in the ilmai.study repository, `database/migrations/015_*.sql` through `023_*.sql`. Test them locally, back up production and obtain approval before applying. Do not run this repository's archived migrations. Exposed schemas must include `public`, `online`, and `wallet`.

## Shared account, wallet and billing

- `public.profiles` in ilmai.study owns account roles and feature tiers; `online.profiles` stores this app's preferences.
- `wallet` owns balances, plan credit buckets, reservations, usage, billing plans and the immutable ledger.
- `/pricing` reads `${STUDY_APP_URL}/api/public/plans?audience=online` and links to study checkout. Paid purchases, Paddle notifications and shared credit settings are managed in ilmai.study.
- Chat and photo analysis reserve credits before provider work, then settle actual usage or release the reservation. Chat settlement saves its assistant message in the same SQL transaction as the debit.
- ilmai.online `/api/cron/daily-credits` now performs upload cleanup and rate refresh only. The sole daily credit grant is study `/api/cron/wallet-daily`.
- `archive/legacy-billing` and `archive/supabase-migrations-archive` are reference material, excluded from compilation; never deploy or apply them as a second billing system.

Validation: `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`.

## Docs
`docs/SETUP.md` (Roman Urdu, step by step) · `docs/AI-ROUTER-SETUP.md` (Cloudflare Worker deployment + Coolify variables) · `docs/ARCHITECTURE.md` · `docs/ROADMAP.md` · `AGENTS.md` (rules for AI assistants)

## Reservation sizes

A reservation is a temporary hold, not the final charge. Chat and each workspace model turn cap completion output at 4,096 tokens; photo analysis caps it at 5,000. The current router has no provider token-count preflight for image/PDF content, so those requests reserve the selected model's input-context bound using its catalogue prices. This can require substantially more available credits than actual usage, especially for large-context Gemini models. An insufficient-reservation response displays the required amount and stops before provider fallback. Test photo/PDF affordability with the intended catalogue and shared settings before launch. The final debit uses reported usage and releases the unused hold. Ordinary text mentioning `image_url` or `file_data` does not trigger a media-sized reservation.

On a constrained local builder, set `NEXT_BUILD_LOW_MEMORY=true` and `NODE_OPTIONS=--max-old-space-size=2048` for `npm run build`. This reduces build concurrency only.
