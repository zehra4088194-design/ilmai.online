# Setup guide (Roman Urdu)

## 1. Shared Supabase (ilmai.study ka existing project)
1. Supabase dashboard mein study project `bvbipddsowwivuynuuuu` open karo; naya project ya paid branch na banao.
2. `GO_LIVE_GUIDE.md` ke mutabiq production backup lo aur exact SQL approve karo.
3. ilmai.study repository ke `database/migrations/015_*.sql` se `023_*.sql` tak order mein apply karo; online archive migrations run na karo.
4. Settings → API mein Exposed schemas mein `public`, `online`, `wallet` rakho; pehle se exposed zaroori schemas preserve karo.
5. Study project URL/anon key/service-role key ko online Coolify ki corresponding Supabase variables mein set karo; service key sirf server runtime secret hai.
6. Auth → URL Configuration mein Site URL `https://ilmai.study` rakho.
7. Redirect URLs mein `https://ilmai.study/api/auth/callback`, `https://ilmai.study/**`, `https://ilmai.online/auth/callback`, `https://ilmai.online/reset-password`, `https://ilmai.online/**` add karo.
8. `STUDY_APP_URL=https://ilmai.study` aur `NEXT_PUBLIC_SITE_URL=https://ilmai.online` set karo.
9. Dono apps mein same owner `ADMIN_EMAILS` rakho; user-controlled signup metadata se admin role kabhi set na karo.

## Email and contact addresses

- Owner/admin login: `ilmai.store2@gmail.com` (`ADMIN_EMAILS`). Use this address when creating the first administrator account.
- General support and privacy requests: `contact@ilmai.online` (`SUPPORT_EMAIL`, `PRIVACY_CONTACT_EMAIL`).
- Product feedback and suggestions: `feedback@ilmai.online` (`FEEDBACK_EMAIL`).
- Transactional sender: `Ilm AI <contact@ilmai.online>` (`EMAIL_FROM`). Verify the `ilmai.online` sending domain in Resend and publish its required SPF/DKIM DNS records before expecting delivery. The two domain addresses must exist as mailboxes or forwarding aliases if they are to receive replies.

## 2. Cloudflare Turnstile + shared Auth
1. Shared Supabase mein Authentication → Bot and Abuse Protection check karo.
2. Project-level CAPTCHA **OFF** rakho jab tak study login/signup/reset forms bhi valid Supabase CAPTCHA tokens na bhejein; online ka old-project CAPTCHA setup shared project par copy karne se study auth toot sakta hai.
3. Online ke existing `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` aur `TURNSTILE_HOSTNAMES` values Coolify mein configure karo; public sitekey Build Variable bhi hai.
4. Cloudflare widget ke allowed hostnames deployed online hostname se match karo.
5. Email sign-in, signup, reset-password aur Google OAuth dono apps par test karo. OAuth callbacks shared Supabase project use karte hain; browser sessions har domain par alag rehti hain.

## 3. OpenRouter
https://openrouter.ai/keys → key banao. Isay Coolify mein nahi, Cloudflare → Workers & Pages → `ilmai-ai-router` → Settings → Variables and Secrets → Add → Secret mein `OPENROUTER_API_KEY` naam se save karo. OpenRouter Settings → Limits mein monthly spend limit zaroor lagao.

### Free models (suggestions + quiz)
Suggestions aur quizzes **free models** se chalte hain (user ke credits nahi katte). Dhyan rakho:
- Agar free model par "no endpoints / data policy" jaisa error aaye to OpenRouter → **Settings → Privacy** mein free models allow karo.
- Free models par rate limit / daily limit hoti hai (OpenRouter docs mein current limits dekho; credits add karne se limit barh sakti hai) aur ye limit **tumhare saare users mein share** hoti hai. Isliye app mein per-user daily caps hain (`/admin/settings`).
- Free models aate-jate rehte hain. App automatically live catalogue se best free models chunti hai aur ek fail ho to agla try karti hai. Chaho to `/admin/settings → Free models` mein apni list pin kar do (comma separated).

## 4. Cloudflare AI Router (required for all AI inference)
1. Worker `ilmai-ai-router` is deployed at `https://ilmai-ai-router.ilmai.workers.dev`; its `RequestGate` and `KeyPool` SQLite Durable Objects are provisioned.
2. Cloudflare Worker Secrets: `AI_ROUTER_SECRET`, `OPENROUTER_API_KEY`, `GAMMA_API_KEY` and `PICSART_API_KEY` must be configured as Secrets. Live account check found `AI_ROUTER_SECRET`, `OPENROUTER_API_KEY` and `GAMMA_API_KEY`, but **`PICSART_API_KEY` is missing** — add the Picsart API Platform key from Picsart as a Worker Secret before deploying image/video transfer changes.
3. In Coolify, set only `AI_ROUTER_URL=https://ilmai-ai-router.ilmai.workers.dev` and `AI_ROUTER_SECRET` to the exact same value as the Worker's secret. Deploy the Worker first; then redeploy the app. After the Worker and Gamma route are verified, remove `OPENROUTER_API_KEY` and `GAMMA_API_KEY` from the Coolify app.
4. Optional Cloudflare Worker secrets: `GROQ_API_KEY_1` ... `GROQ_API_KEY_10` and `GEMINI_API_KEY_1` ... `GEMINI_API_KEY_10`. Groq keys are reserved for prompt enhancement, generating a new chat title from its first prompt, and summaries of multi-model comparisons. Suggestions and normal chat inference use OpenRouter; Auto chooses a suitable OpenRouter candidate deterministically. Gemini keys are used for chat-image understanding, not as general text-chat models.
5. Never put provider keys or router secrets in browser-side `NEXT_PUBLIC_*` variables. Full deployment notes: `docs/AI-ROUTER-SETUP.md`.

## 5. Gamma API (Presentation Studio)
1. Gamma API v1.0 use karne ke liye Gamma Pro, Ultra, Teams ya Business account par **Settings → My API keys** se API key banao.
2. Cloudflare → Workers & Pages → `ilmai-ai-router` → Settings → Variables and Secrets → Add → Secret. Name `GAMMA_API_KEY` rakho aur Coolify mein pehle se configured Gamma key ki same value paste karo. Secret values chat/GitHub mein share mat karna.
3. Worker redeploy karo. Presentation Studio mein **Gamma** engine select karo, Gamma theme, visual style aur optional PPTX/PDF export choose karo. App ke baad ke deployment mein `GAMMA_API_KEY` Coolify se remove kar dena.
4. Gamma generation asynchronous hai: app status poll karti hai. Completed presentation Gamma workspace ke **API Generated** section mein milti hai.
5. Gamma API credits tumhare Gamma account se alag deduct hote hain. Cards aur AI-generated images ki wajah se usage badal sakta hai; Gamma usage status response mein milta hai. Ilm AI users ke liye app ka `presentations.generation_cost` (aur optional `gamma_generation_cost`) alag set karo, taa-ke Gamma API cost ke mutabiq user pricing control kar sako.
6. Gamma export link temporary hota hai (taqriban ek haftay ke aas paas); file jaldi download kar lo. Ek generation request mein sirf ek export format (PPTX ya PDF) select hota hai.

## 6. Backblaze B2
1. Buckets → Create bucket `ilmai-media`, **Private**.
2. App Keys → Add key (sirf us bucket ke liye, Read & Write) → `keyID` = `B2_KEY_ID`, `applicationKey` = `B2_APPLICATION_KEY` (sirf ek baar dikhti hai).
3. Bucket detail mein **Endpoint** dikhega (e.g. `s3.us-west-004.backblazeb2.com`) → `B2_ENDPOINT=https://s3.us-west-004.backblazeb2.com`, `B2_REGION=us-west-004`.
4. User attachments browser se same-origin Ilm AI API (`POST /api/media/:id/upload`) par upload hoti hain; app server un bytes ko AWS SDK ke zariye B2 mein store karta hai. Isliye attachment uploads ke liye browser-to-B2 CORS rule ki zaroorat nahi. B2 endpoint/region aur Read/Write application key phir bhi sahi honi chahiye. Direct browser uploads kisi future integration mein add hon to us integration ke origin ke liye S3-compatible API CORS rule alag se configure karna hoga.

## 6. Local chalana
```bash
cp .env.example .env.local   # values bharo
npm install && npm run dev
```

## 7. Coolify pe deploy (purane app ko delete kiye baghair)
1. Purana `ilm-ai-production` **Stop** (Delete nahi) – RAM free ho jayegi. Auto Deploy band rakho.
2. Coolify → **New Resource → Public/Private Repository** → `https://github.com/zehra4088194-design/ilmai.online`, branch `main`.
3. **Build Pack = Dockerfile**, **Port = 3000**.
4. Domain attach karte waqt apna production domain configure karo; DNS record ko apne Coolify server par point karo.
5. **Environment Variables**: `.env.example` ki values daalo. `NEXT_PUBLIC_*` wali values ko **Build Variable** bhi tick karo.
   - `EXCHANGE_RATE_API_KEY` ko server-side runtime secret ke taur par add karo. Ye old ilmAI app ka existing ExchangeRate-API key reuse kar sakta hai; agar available na ho to ExchangeRate-API ka Free plan key banao. Isay `NEXT_PUBLIC_*` ya Build Variable mat banana.
6. Deploy. Health check: `/api/health`.

### Online housekeeping cron (required; daily credits study par)
1. PowerShell mein 32-byte random secret generate karo:
   ```powershell
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $bytes = New-Object byte[] 32
   $rng.GetBytes($bytes)
   $rng.Dispose()
   ([BitConverter]::ToString($bytes)).Replace("-", "").ToLower()
   ```
2. Is value ko Coolify main app ke `CRON_SECRET` environment variable mein save karo aur app redeploy karo. Secret ko kisi aur ke saath share mat karo.
3. Main app → **Scheduled Tasks** → **Add**:
   - Name: `Online daily housekeeping`
   - Command (Run in shell ON):
     ```bash
     node -e "fetch('http://127.0.0.1:3000/api/cron/daily-credits',{headers:{authorization:'Bearer '+process.env.CRON_SECRET}}).then(async r=>{const t=await r.text();console.log(r.status,t);if(!r.ok)process.exit(1)}).catch(e=>{console.error(e);process.exit(1)})"
     ```
   - Frequency: run shortly after **00:00 UTC** each day. Check the Coolify server timezone with `date` in the app container: use `5 0 * * *` when its timezone is UTC; use `5 5 * * *` when its timezone is Asia/Karachi (PKT).
   - Timeout: `60` seconds; leave Container empty for the single main app container.
4. Click **Execute Now** once and inspect Scheduled Tasks → Executions. HTTP 200 mein `topped_up` study cron ki taraf point karta hai; actual cleanup `stagingCleanup` aur rate status `exchangeRate` mein hai. A 401 means `CRON_SECRET` is missing or mismatched.
5. This endpoint is UTC-day idempotent, so run it once daily. Coolify evaluates task schedules in the deployment server's configured timezone. The same daily call also refreshes the saved USD/PKR rate from ExchangeRate-API; its JSON response includes an `exchangeRate` status. If it says `not_configured`, add `EXCHANGE_RATE_API_KEY`; if it says `fallback`, the previous saved rate is kept. Daily free credits study `/api/cron/wallet-daily` se grant hote hain.
6. Shared wallet economics aur manual rate controls study Billing & Credits mein manage karo. Online ka old billing admin removed hai; yahan doosra daily credit grant enable na karo.

## 8. Test Studio PDF renderer (required for PDF downloads)
1. Coolify mein isi repository ka doosra resource banao.
2. Build context repository root rakho; Dockerfile path `workers/pdf-renderer/Dockerfile`; internal port `3400`.
3. PDF service par `PDF_RENDERER_SECRET` ko 32+ random bytes ka secret set karo. `/render` ko public domain par expose mat karna.
4. Next.js app par `PDF_RENDERER_URL=http://<internal-service-name>:3400` aur bilkul wahi `PDF_RENDERER_SECRET` set karo.
5. Dono services ko private Coolify Docker network mein rakho. Pehle PDF service healthy karo, phir Next.js app redeploy karo.
6. Test Studio `/test-studio` par khulta hai. Pehle test ko topic ya verified textbook source se generate karo. Question Paper PDF sirf questions rakhta hai; Answer Key aur Teacher Copy ko current answer key chahiye.
7. English, Urdu aur mixed-language exports ko visually check karo. Urdu rendering Noto Nastaliq fonts par depend karti hai.

## 9. Purana app dobara chalana
Naye app ko stop/limit karo (ya domain alag rakho), phir purane resource par **Start**. Pehli baar rebuild hoga to naya app band rakho (RAM).

## Checklist
- [ ] SQL run · [ ] admin banaya · [ ] `/admin/models` mein models check · [ ] `/admin/features` mein jo features dikhane hain on kiye
- [ ] OpenRouter spend limit · [ ] B2 bucket private · [ ] `.env` kabhi git mein commit nahi
