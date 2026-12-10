# Free web stack and hosting for a mobile-first voice billing and inventory app (Next.js on Vercel), as of Dec 2026

Research date: 2026-12-10. Vercel doc pages fetched show `last_updated` from 2026-07 to 2026-11, so they are current. Every item below is from a source fetched or searched on that date unless it is marked as an inference.

## 1. Vercel Hobby plan limits (functions, body size, cron, bandwidth, commercial use)

### Takeaway
Hobby gives 300 s max function duration, a 4.5 MB request-body limit, daily-only cron (±59 min), 100 GB Fast Data Transfer, 4 Active-CPU-hours and 1M invocations per month. That is technically plenty for 50–100 bills/day. The real risk is the rule that Hobby is for personal, non-commercial use only. A shop's internal billing tool very likely counts as commercial, and I found no Vercel staff ruling that says otherwise.

### Cited Findings
- **Function max duration, Hobby (Fluid compute):** "300s (5 minutes) default and max". Pro gets 800 s, or 1800 s in beta. Memory/CPU on Hobby is 2 GB / 1 vCPU, default and max. — [Vercel Limits](https://vercel.com/docs/limits); [Vercel Functions Limits](https://vercel.com/docs/functions/limitations)
- **Request body limit:** "Vercel Functions accept request bodies up to **4.5 MB** by default". 20 MiB is in public beta, but it requires setting function memory to "Performance (4 GB), available on Pro and Enterprise plans". So Hobby stays at 4.5 MB. Requests over the limit get `413 FUNCTION_PAYLOAD_TOO_LARGE`. The response body limit is also 4.5 MB, except for streamed responses. — [Vercel Functions Limits](https://vercel.com/docs/functions/limitations)
- **Active CPU billing:** "Waiting for I/O (e.g. calling AI models, database queries) does not count towards active CPU time". — [Vercel Functions Limits](https://vercel.com/docs/functions/limitations)
- **Hobby monthly included usage:** 100 GB Fast Data Transfer, 10 GB Fast Origin Transfer, 1,000,000 CDN requests, 4 CPU-hrs Active CPU, 360 GB-hrs Provisioned Memory, 1,000,000 function invocations, and 5,000 image transformations. — [Vercel Hobby Plan](https://vercel.com/docs/plans/hobby)
- **What happens when you exceed a limit:** "if you exceed your usage limits on the Hobby plan, you will have to wait until 30 days have passed before you can use the feature again". Also, "a paused Hobby team doesn't resume on its own when that period ends". — [Vercel Hobby Plan](https://vercel.com/docs/plans/hobby); [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines)
- **Other Hobby limits:** 100 deployments/day, 200 projects, 1 hour of runtime logs, up to 3 WAF custom rules. Storage on Hobby is "Blob" only (Vercel Postgres is no longer a first-party product). — [Vercel Hobby Plan](https://vercel.com/docs/plans/hobby)
- **Git repos:** "Vercel does not support connecting a project on your Hobby team to Git repositories owned by Git organizations". The repo must sit under a personal GitHub account. — [Vercel Limits](https://vercel.com/docs/limits)
- **Region:** functions run in one region, `iad1` by default. The default can be changed; multiple regions are Pro-only. — [Vercel Functions Limits](https://vercel.com/docs/functions/limitations)
- **Cron on Hobby:**
  - 100 cron jobs per project. Minimum interval is "Once per day", with "Per-hour (±59 min)" precision.
  - Expressions that would run more often "will fail deployment".
  - Cron Jobs are now labelled "a legacy feature and will be migrated to Schedules".
  - Source: [Vercel Cron usage & pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- **Commercial use:**
  - Search-result extracts of Vercel's fair-use guidelines and Terms state that Hobby is "restricted to non-commercial personal use only" and that "All commercial usage of the platform requires either a Pro or Enterprise plan". A community post quotes the definition as any deployment "used for the purpose of financial gain of anyone involved in any part of the production of the project". — [Vercel Terms](https://vercel.com/terms); [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines)
  - Caveat: the "Examples of fair use / Never fair use" sections rendered empty in my fetch, so I could not verify the verbatim definition myself.
  - Several 2026 community threads ask exactly this question and had **no staff reply** when fetched:
    - a 25-employee internal tool, Sept 2026 — [thread](https://community.vercel.com/t/is-an-internal-only-tool-for-a-small-company-allowed-on-the-hobby-plan/49097)
    - a 2-user internal sales/invoice app on Supabase, Nov 2026 — [thread](https://community.vercel.com/t/hobby-plan-eligibility-for-a-private-internal-business-application-used-by-two-people/1000000436)
    - a single-user tool supporting a business, Oct 2026 — [thread](https://community.vercel.com/t/is-vercel-hobby-allowed-for-a-private-single-user-tool-that-supports-a-business/50396)
- **Alternative: Cloudflare Workers free plan.** It includes 100k requests/day, 10 ms CPU per request, 50 subrequests per invocation, and 1 GB of KV. D1 free-tier daily row read/write limits are enforced (queries fail) from 2026-09-01. — [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits); [D1 free tier enforcement changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)

### Inferences
- **Load is tiny.** ~100 transcription calls/day is about 3,000 invocations/month, well under 1M. Most of each call's time is spent waiting on the STT/LLM API, which does not count as Active CPU, so 4 CPU-hrs is ample. 300 s covers a 3-minute recording's STT+LLM round-trip, but keep STT calls under ~60 s and use streaming where possible.
- **Region:** set the function region to `bom1` (Mumbai) and put Supabase in `ap-south-1` to cut latency for India.
- **Commercial-use risk:** a shop's billing and inventory tool directly supports the shop's revenue. By the plain wording it is commercial use. Hobby is a policy risk, not a technical one. The worst-case enforcement is account pause.
- **Mitigations:** (a) accept the risk; (b) Vercel Pro at $20/month, which is not free; (c) host the Next.js app on Cloudflare Workers via the OpenNext adapter, keeping Supabase. That gives up Vercel's GitHub flow, but Cloudflare offers its own Git integration. The 10 ms CPU limit is fine for I/O-bound handlers, but heavy SSR may hit it.
- **Cron:** daily-only Hobby cron is enough for a "delete audio older than N days" job.

### Gaps
- I could not fetch the verbatim "Commercial usage" section of the fair-use page; it rendered empty.
- No official Vercel ruling found on internal small-business tools.
- Not researched for lack of budget: Netlify free plan (credits-based since 2025) and Render free terms on commercial use and current limits.
- Not confirmed: whether Cloudflare's free plan allows commercial use (historically it does, but unverified here), and the R2 free-tier numbers (the snippet was cut off; commonly cited as 10 GB, but unverified).

## 2. Database, storage and auth comparison (free tiers)

### Takeaway
**Supabase Free is the best single fit.** It gives Postgres (relational data, pg_trgm fuzzy search, RLS for owner/staff roles), Auth, Storage (1 GB) and pg_cron in one place. Its main drawback is pausing after 7 days of inactivity, which a daily-used shop app or a daily cron avoids. Neon has more database storage and never pauses, but it has no storage or auth. Firebase Storage now needs a Blaze (billing-enabled) account.

### Cited Findings
- **Supabase Free:**
  - Limits: 500 MB database per project, 1 GB file storage, 50 MB max per-file upload, 5 GB egress plus 5 GB cached egress, 50,000 MAU, 2 active projects. Free projects are "paused after 1 week of inactivity". — [Supabase Pricing](https://supabase.com/pricing)
  - Also included: 500,000 Edge Function invocations, 2M Realtime messages, 200 peak Realtime connections. Image transformations are unavailable. "Paused projects do not count towards your free project limit." — [Supabase billing docs](https://supabase.com/docs/guides/platform/billing-on-supabase)
- **Supabase pausing:**
  - Low activity over 7 days triggers a pause.
  - Current docs say a paused project can be restored for up to 1 year. A 2024 changelog said 90 days, which is superseded.
  - Pro and higher plans never pause.
  - Sources: [Supabase Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing); [90-day changelog (older)](https://supabase.com/changelog/27497-paused-free-plan-projects-are-restorable-for-90-days); [restore after pause](https://supabase.com/docs/guides/troubleshooting/restore-project-after-90-days-pause)
  - Keep-alive: community workarounds ping it on a schedule (GitHub Actions and similar). — [Supabase_Keepalive](https://github.com/OpenSourcePatents/Supabase_Keepalive)
- **Neon Free:**
  - 100 projects, 100 CU-hours per project per month, 1 GB storage per project (20 GB account cap), 5 GB egress per project.
  - Scale-to-zero after 5 minutes is always on. "Neon doesn't pause Free projects for inactivity."
  - Exceeding storage blocks writes; no data is deleted.
  - Source: [Neon Pricing](https://neon.com/pricing)
- **Firebase Storage:** Cloud Storage for Firebase "requires the Blaze plan… This requirement went into effect starting February 03, 2026". "No-cost usage is still available even on the Blaze pricing plan", but a card or billing account is needed. — [Firebase Storage FAQ](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)
- **Vercel Blob, Hobby:**
  - Included: 1 GB/month storage, 10,000 simple operations, 2,000 advanced operations (uploads, lists and copies count), 10 GB data transfer.
  - Over the limit you "will not be able to access Vercel Blob" for 30 days.
  - TTL can be set per blob, at +1 advanced operation per 60 days, and "Blobs deleted by their TTL are free to delete". Deletes are free.
  - Source: [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)
- **Cloudflare D1:** SQLite. Free-plan daily row read/write caps reset at midnight UTC, and queries fail once they are exceeded (from 2026-09-01). — [D1 changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/); [D1 FAQ](https://developers.cloudflare.com/d1/reference/faq)

### Inferences
- **Database size:** 5,000 items plus aliases, ~3,000 bills/month and their bill items and stock movements comes to a few MB/month in Postgres. 500 MB lasts years.
- **Why Supabase:**
  - pg_trgm (fuzzy alias matching), RLS (owner vs staff) and pg_cron are all native.
  - One SDK covers auth, the database and storage.
  - Daily shop use keeps the project active. A daily Vercel cron that queries the database is a further safeguard.
- **Neon + Vercel Blob is the runner-up.** It never pauses and offers 1 GB of DB, but you would need separate auth (e.g. Auth.js or Better Auth), and Blob's 2,000 advanced operations/month allowance is tight. 100 uploads/day ≈ 3,000/month, which exceeds 2,000. This makes Vercel Blob **unsuitable** at 100 recordings/day on Hobby.
- **Not recommended:** Firebase (now requires billing setup, and Firestore is non-relational). Turso and Appwrite were not researched in depth.

### Gaps
- Turso and Appwrite Cloud 2026 free limits not fetched.
- The exact definition of "inactivity" for Supabase pausing is unclear: the FAQ says database activity, while third parties say any API request.

## 3. Uploading audio larger than the Vercel body limit

### Takeaway
Use direct-to-storage signed upload URLs:
1. A server action creates a Supabase `createSignedUploadUrl`.
2. The browser calls `uploadToSignedUrl`.
3. The server function downloads the object (or makes a signed read URL) and sends it to the STT API.

At 24–32 kbps Opus, even a 3-minute file is under 1 MB, so the 4.5 MB limit is not actually binding. Direct upload is still cleaner and avoids Vercel transfer.

### Cited Findings
- **How Supabase signed uploads work:**
  - The server calls `supabase.storage.from(bucket).createSignedUploadUrl(path, { upsert: true })` and passes `data.token` to the client.
  - The client calls `uploadToSignedUrl(path, token, file)` and needs no session.
  - Policies are checked when the URL is created, not at upload.
  - Standard uploads suit files up to 6 MB; resumable (TUS) uploads are for larger files.
  - Source: [Supabase standard uploads](https://supabase.com/docs/guides/storage/uploads/standard-uploads)
- **Vercel Blob client uploads:** "Uploads do not incur data transfer charges when using Client Uploads". Server uploads incur Fast Data Transfer. — [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)
- **Vercel body limit:** 4.5 MB (see section 1). Vercel's KB guide for bypassing it is linked from [Functions Limits](https://vercel.com/docs/functions/limitations).

### Inferences
- **Size math:** 3 min × 32 kbps = 720 KB, and even at 128 kbps it is 2.9 MB. Both pass through a function under 4.5 MB. Direct upload is still recommended for flaky mobile networks, because a retry hits storage and not a function.
- **Recommended flow:**
  1. Record.
  2. `POST /api/upload-url` returns a token.
  3. Upload to the `audio/{shopId}/{yyyy-mm-dd}/{uuid}.webm` path.
  4. `POST /api/transcribe {path}`: the server downloads the file with the service key and sends it inline (base64) to Gemini or as multipart to Groq or Sarvam.
- **Egress:** 100 files × ~0.36 MB × 30 days ≈ 1 GB/month of server download from Supabase, within the 5 GB egress allowance.

### Gaps
- Default expiry of a Supabase signed upload URL was not stated on the page fetched (commonly 2 hours, unverified).

## 4. Browser audio recording on Android Chrome and STT format compatibility

### Takeaway
Record with `MediaRecorder` using `audio/webm;codecs=opus` (check with `isTypeSupported` first) and set `audioBitsPerSecond` explicitly to 24000–32000. Gemini, Groq Whisper and Sarvam all accept WebM/Opus directly, so no transcoding is needed.

### Cited Findings
- **MediaRecorder options:**
  - `mimeType`; `audioBitsPerSecond`; `bitsPerSecond`; `audioBitrateMode` ("constant" or "variable", default variable).
  - The audio default bitrate "is adaptive, depending upon the sample rate and the number of channels".
  - The constructor throws `NotSupportedError` for unsupported types, so use `MediaRecorder.isTypeSupported()`.
  - Source: [MDN MediaRecorder()](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/MediaRecorder)
- **Chrome/Android support:** Chrome has supported MediaRecorder on Android since Chrome 49. Chromium defaults to WebM/Opus for audio, and MP4 output depends on platform encoders, so probe at runtime (third-party claim). — [Chrome MediaRecorder blog](https://developer.chrome.com/blog/mediarecorder.md.txt); [MDN isTypeSupported](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static); [Intent to ship: MP4 for MediaRecorder](https://groups.google.com/a/chromium.org/g/blink-dev/c/p1OMVj1FrMI)
- **Gemini API:**
  - Supported formats: WAV, MP3, AIFF, AAC, OGG, FLAC, MPEG, M4A, L16, **Opus (`audio/opus`)**, ALAW, MULAW, **WebM (`audio/webm`)**.
  - Inline requests are capped at 20 MB in total; use the Files API above that.
  - 32 tokens per second of audio (1 min = 1,920 tokens); up to 9.5 h of audio per prompt.
  - Source: [Gemini audio docs](https://aistudio.google.com/docs/audio)
- **Groq STT:**
  - Formats: flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, **webm**.
  - 25 MB max on the free tier.
  - Billed for a minimum of 10 s per request.
  - Models: `whisper-large-v3-turbo`, `whisper-large-v3`.
  - Source: [Groq speech-to-text](https://console.groq.com/docs/speech-to-text)
- **Sarvam STT:**
  - Accepts "WAV, MP3, AAC, AIFF, OGG, OPUS, FLAC, MP4/M4A, AMR, WMA, WebM, and PCM".
  - The REST endpoint is meant "for quick responses under 30 seconds". Longer audio goes to the Batch API.
  - Source: [Sarvam STT API](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)

### Inferences
- **Recommended setup (from standard Web APIs, not individually cited above):**
  - `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })`
  - `new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 })`
  - `recorder.start(1000)` to get timeslice chunks, so a crash loses at most 1 s.
  - Use the Screen Wake Lock API (`navigator.wakeLock.request('screen')`) while recording, because Android may suspend capture when the screen sleeps.
  - Use a PWA manifest plus a service worker for install-to-home-screen and a full-screen feel.
- **Sarvam REST's ~30 s design limit** conflicts with 30 s–3 min recordings. Use Sarvam Batch, or chunk the audio, or use Gemini (which takes the whole file inline) or Groq.
- **Token cost:** a 3-minute file is 5,760 Gemini audio tokens, which is small.

### Gaps
- Not fetched: the caniuse / MDN pages for the Wake Lock API and the constraint pages.
- Not verified: Chrome's actual default Opus bitrate on Android. Measure it with a test recording.
- Not confirmed: whether Android Chrome reports `audio/mp4` as supported.

## 5. Auth with roles (owner/staff) on the free tier

### Takeaway
Supabase Auth (50k MAU free) plus a `profiles.role` column and RLS policies is the zero-cost path. For a shop with 2–5 users, a phone/email + password login is simplest; a staff "PIN" is best built as a short password on a pre-created account.

### Cited Findings
- **Free-plan auth limits:** 50,000 MAU, plus 50,000 third-party MAU. SSO is unavailable. — [Supabase billing docs](https://supabase.com/docs/guides/platform/billing-on-supabase)
- **Signed URLs and RLS:** Storage checks policies when a signed upload URL is created, so RLS on `storage.objects` (by role and path) gates who can create upload URLs. — [Supabase standard uploads](https://supabase.com/docs/guides/storage/uploads/standard-uploads)

### Inferences
- **Pattern:**
  - Tables: `profiles(id uuid references auth.users, role text check (role in ('owner','staff')))`.
  - Add a SQL helper `is_owner()`.
  - Use RLS so staff can insert bills and read inventory, while only the owner can edit prices or stock adjustments, delete bills, or manage users.
  - Optionally put the role in JWT custom claims via an Auth Hook.
- **PIN login:**
  - Create users with synthetic emails (`staff1@shop.local`) and passwords of 6+ digits. Turn off email confirmation and use `signInWithPassword`.
  - SMS OTP costs money (third-party SMS provider), so avoid it.
  - Rate-limit PIN attempts.

### Gaps
- Not fetched: the Supabase RLS, Custom Claims Auth Hook and password minimum-length docs. Verify the minimum password length (default 6).

## 6. Scheduled deletion of audio after N days

### Takeaway
Do **not** delete rows from `storage.objects` with SQL. That orphans the files, and they keep counting against the quota. Instead, run a daily job that lists old objects and calls the Storage API `remove()`. Two options:
- a Vercel Hobby daily cron route using the service key (simplest), or
- Supabase pg_cron + pg_net calling an Edge Function.

Supabase lifecycle policies cannot expire objects by age.

### Cited Findings
- **Don't use SQL deletes:** Supabase says deleting objects "should always be done via the Storage API and NOT via a SQL query". SQL deletes leave orphaned files that still count toward usage. One user's pg_cron SQL delete led to a storage-quota block (402). — [Supabase Delete Objects](https://supabase.com/docs/guides/storage/management/delete-objects); [Supabase troubleshooting: storage usage](https://supabase.com/docs/guides/troubleshooting/storage-unexpectedly-high-usage-or-exceed_storage_size_quota-errors-ae21a5); [AnswerOverflow report](https://www.answeroverflow.com/m/1466800144749039687)
- **Lifecycle policies don't fit:** Supabase lifecycle policies only expire **noncurrent versions** ("Expiring noncurrent versions is the only action a rule supports"). They are public alpha and require versioning, so there is no age-based expiry. — [Supabase lifecycle policies](https://supabase.com/docs/guides/storage/buckets/lifecycle-policies.md)
- **Community workaround:** supa-file-helper marks rows for deletion and uses cron + pg_net to call the API. — [supa-file-helper](https://www.github.com/GaryAustin1/supa-file-helper)
- **Cron options:** Vercel Hobby cron runs once/day with ±59 min precision. — [Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing). pg_cron is available on Supabase. — [Supabase pg_cron](https://supabase.com/docs/guides/database/extensions/pgcron)
- **Vercel Blob alternative:** native per-blob TTL; TTL deletions are free. — [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)

### Inferences
- **Recommended job:**
  1. Keep an `audio_files(id, path, created_at, bill_id, deleted_at)` table.
  2. Store retention in `settings.audio_retention_days` (default 10).
  3. A daily cron at `/api/cron/purge-audio`, protected by a `CRON_SECRET` header check, selects paths older than N days.
  4. It calls `supabase.storage.from('audio').remove(paths)` in batches and marks `deleted_at`.
- **Side benefit:** the same daily cron touches the database, which also guards against Supabase pausing during shop holidays.

### Gaps
- No official Supabase example of an age-based storage purge was found.

## 7. Storage math

### Takeaway
At 32 kbps Opus, 100 recordings/day × 1.5 min × 10 days ≈ 360 MB. At 24 kbps it is ≈ 270 MB. Both fit Supabase's 1 GB free storage. At Chrome's unknown default bitrate (if ~128 kbps) it would be ~1.4 GB and would not fit, so set the bitrate explicitly.

### Cited Findings
- **Storage allowances:** Supabase Free storage is 1 GB with a 50 MB max file size. — [Supabase Pricing](https://supabase.com/pricing). Vercel Blob Hobby is 1 GB storage but only 2,000 advanced operations (uploads) per month. — [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)

### Inferences
- **Arithmetic:** 32 kbps = 4 KB/s = 240 KB/min. 1.5 min = 360 KB per file × 1,000 files (10 days) = ~360 MB. 24 kbps gives 180 KB/min, so ~270 MB.
- **Worst case:** every recording 3 min at 32 kbps gives 720 MB. That still fits, but with little headroom; cap retention or the bitrate.
- **Opus quality:** Opus at 24–32 kbps mono is generally considered good for speech. This was not separately sourced, so validate STT accuracy on real shop audio, with noise, at 24k vs 32k.
- **Vercel Blob at 100 uploads/day** (~3,000/month) exceeds 2,000 advanced operations/month, which would lock Blob for 30 days. Supabase Storage is the safer choice.

### Gaps
- Chrome Android's actual default Opus bitrate is unverified.

## 8. Recommended project structure and libraries (brief)

### Takeaway
Use Next.js App Router + TypeScript, Tailwind + shadcn/ui, Zod for validation of both forms and LLM output, react-hook-form, and supabase-js (`@supabase/ssr`) for auth, storage and simple queries. Drizzle is optional for typed SQL and migrations. Prisma is heavier and less useful when RLS is the auth boundary.

### Cited Findings
- **Function size:** the bundle size limit is 250 MB uncompressed, so lean dependencies matter little. — [Vercel Functions Limits](https://vercel.com/docs/functions/limitations)

### Inferences
- **Suggested layout:**
  - `app/(auth)/login`
  - `app/(app)/record`, `app/(app)/bills/[id]/review`, `app/(app)/inventory`, `app/(app)/settings`
  - `app/api/upload-url/route.ts`, `app/api/transcribe/route.ts` with `export const maxDuration = 120`
  - `app/api/cron/purge-audio/route.ts`
  - `lib/supabase/{client,server,admin}.ts`, `lib/stt/`, `lib/schemas.ts` (Zod)
  - `supabase/migrations/*.sql` for tables, RLS, pg_trgm indexes and the `adjust_stock` RPC
  - `vercel.json` with the crons entry `{ "path": "/api/cron/purge-audio", "schedule": "30 20 * * *" }`, which is ~02:00 IST
- **Stock updates:** do them in a Postgres function (RPC) inside one transaction. It should insert the bill, insert the bill items, insert stock movements and decrement quantities, so partial bills are impossible.
- **Fuzzy search:** `create extension pg_trgm`, a GIN index on `items.name` and `aliases.alias`, and `similarity()` / `%` queries via RPC.
- **LLM output:** validate structured output from the LLM with Zod before showing the review screen.

### Gaps
- No 2025–2026 developer posts comparing Drizzle, Prisma and supabase-js were fetched. These recommendations are general practice, not sourced.
