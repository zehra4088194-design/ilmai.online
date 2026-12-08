# AI Workspace (persistent Linux sandbox per chat)

One conversation = one E2B sandbox, created lazily on first open, paused when idle, restored from a private B2 checkpoint if E2B has expired it.

## Where things live
| Concern | File |
|---|---|
| Table, RLS, audit log, feature flag + default limits | `ilmai.study/database/migrations/018_online_schema.sql`, `019_online_functions.sql`, `022_online_seed.sql` |
| Lifecycle (ensure/resume/restore/retire, CAS lock, rate limit) | `src/lib/workspace/manager.ts` |
| E2B SDK adapter (only file touching the SDK) | `src/lib/workspace/driver.ts` |
| Path rules, symlink guard, files API | `paths.ts`, `files.ts` |
| Terminal (stream, stdin, SIGINT, kill, port check) | `terminal.ts` |
| Checkpoint/restore to private B2 | `checkpoint.ts`, `archive.ts` |
| Compute metering (idempotent) | `billing.ts` |
| AI tool contract + loop | `tools.ts`, `agent.ts`, route `api/workspaces/[id]/agent` |
| Idle pause / lifetime / retention purge | `api/cron/workspaces` |
| Routes | `src/app/api/workspaces/**` |
| Web UI: side panel (AI, Terminal, Files, Editor, Preview) | `src/components/workspace/WorkspacePanel.tsx`, `stream.ts`; opened from the chat composer's "+" menu (`AI Workspace`) |

## Guarantees (and how they are enforced)
- Ownership is `(auth user, conversation)`; the DB has `unique (user_id, conversation_id)`. Routes take a workspace id and re-check `user_id` on every call; no client-supplied sandbox id is ever used.
- Concurrent `ensure` calls: the unique constraint prevents a second row and a compare-and-set lock (`lock_until`) lets one request create the sandbox; losers get the in-progress row and poll.
- Lifecycle: running -> reuse; paused -> `connect` (resume); gone/expired -> new sandbox + restore latest checkpoint; failure -> `error` status with a message, retry allowed.
- Checkpoints: `tar.gz` of the workspace (dot-files and `.git` kept; only `node_modules .next .nuxt dist build .cache __pycache__ .venv venv target .turbo` skipped), quota-checked before upload, previous archive deleted only after the new pointer is saved.
- Billing: compute seconds accrue in `usage`; charged via `chargeCredits` with key `workspace-compute:<id>:<cumulative seconds>` so retries cannot double-charge. Rate = admin config `credits_per_compute_minute` (default 0 = tracked, not charged). No prices are hard-coded. Each agent-model turn reserves an estimated upper bound and settles actual provider usage before its answer/tool calls reach the loop; idempotency keys include `requestId` and turn number. Failed turns release their reservation. Compute accrual remains a separate idempotent debt that is retried if credits are temporarily insufficient.
- Never inside a sandbox: Supabase service key, OpenRouter/AI-router secret, B2 credentials, any `process.env` value. Sandbox metadata holds only opaque ids.
- Network: default egress allow-list is package hosts (npm, PyPI, GitHub); private ranges and link-local/metadata (`169.254.0.0/16`) are always denied. `allow_internet` (admin) opens general internet but still denies private ranges.

## Honest limits
- The security boundary is the E2B microVM, not the path checks. Path/symlink validation only keeps the API and AI tools inside `/home/user/workspace`; code running in the sandbox can see its whole VM. Isolation reduces risk but does not remove it.
- **Terminal is a streamed runner, not a PTY.** Curses programs, line editing and resize need a WebSocket PTY worker (E2B `sandbox.pty`), which a Next.js route cannot hold open. Not built.
- **Preview URL** is the E2B host for a port that is verified listening in the caller's own sandbox. It is an unguessable capability URL, not a signed expiring proxy URL; `expiresAt` is `null`. A signed reverse proxy is the recommended follow-up.
- E2B methods used beyond what `website-sandbox.ts` already exercises (`connect` resume, `pause`, `getHost`, `commands.sendStdin/kill`, `files.list/read bytes`, `lifecycle.onTimeout: 'pause'`) were written from the v2 SDK but **not executed** here (no `node_modules`/network). Run `npm run smoke:workspace` with real credentials before enabling the flag.
- Auto model routing does not know which models support tools; if the router picks one that does not, the router's fallback tries the next candidate and the run reports the upstream error otherwise.
- The normal chat (`/api/chat`, models, comparison, history) is unchanged. The workspace is a separate side panel; the AI inside it runs through its own `/agent` endpoint, so a plain chat message never starts a sandbox. The menu entry only appears when the `ai_workspace` flag is active for the user.
- The web panel has no syntax highlighting and shows the preview in an iframe with an "Open" link; both web and mobile were written without running the apps (no `node_modules` offline).

## Deploy steps
1. Apply the reviewed shared-project migration set `015–023` from the ilmai.study repository in order, after local tests, production backup and approval. Workspace tables/functions/seeds are included; never replay the archived online `0025` migration.
2. In Coolify set `E2B_API_KEY`, `E2B_WORKSPACE_TEMPLATE`, and all `B2_*` variables. Workspace startup deliberately returns 503 unless private B2 checkpoint storage is configured; redeploy after setting them.
3. `E2B_API_KEY=... npm run build:workspace-template`, copy the printed id into `E2B_WORKSPACE_TEMPLATE`.
4. `E2B_API_KEY=... E2B_WORKSPACE_TEMPLATE=... npm run smoke:workspace` must print `SMOKE PASSED`. The smoke now explicitly opens stdin on the background `cat` command before using `sendStdin`.
5. Schedule `GET /api/cron/workspaces` every ~5 minutes with `Authorization: Bearer $CRON_SECRET` (same style as the daily-credits job).
6. `/admin/features` -> AI Workspace: set limits in config, choose plan, then enable/visible and clear `coming_soon`.
7. `npm run typecheck && npm test && npm run build`.

## Tests
`tests/workspace-core.test.ts`, `tests/workspace-manager.test.ts` and `tests/workspace-stream.test.ts` (Vitest) use in-memory fakes (`tests/workspace-fakes.ts`) for the DB, sandbox, driver and archive store. They are mocked tests, not live E2B tests. Covered: per-conversation sandbox, two chats differ, cross-user denial, no duplicates under concurrency, reuse, pause/resume, expired -> restore, failed create + retry, active-sandbox cap, rate limit, path/symlink safety, real exit codes, streaming, interrupt, tool contract, loop limits/cancel, checkpoint rules/quota, no-price billing. Not covered by automated tests: HTTP route wiring, the live E2B behaviour, B2 I/O, the cron route, deletion/retention end-to-end, Website Builder regression (its code is untouched).
