# CLAUDE.md — Shop Voice Billing

Guidance for Claude Code working in this repo. Read `PLAN.md` for the roadmap and `WORKFLOW.md` for the shop flow. Research behind the decisions: `reports/Voice billing for spare parts shop.md` (sources in `research_notes/`).

## What this is
Mobile-first web app (Android Chrome) for a local two-wheeler spare-parts shop.
1. Staff tap **Start** when a customer arrives, then **Stop** when done. This records one conversation in Hindi, Marathi, English or a mix.
2. The server transcribes it and extracts the requested catalog items.
3. On the **review screen**, staff tick correct items, fix quantities and add missing items, then submit.
4. The app creates the **bill**, decrements **stock**, and learns **aliases** from the corrections.
5. The owner sees an **inventory dashboard**: stock, low stock, reorder suggestions and lost sales.

## Stack (all free tiers)
| Layer | Choice |
|---|---|
| Frontend + API | Next.js 16 (App Router, TypeScript), Tailwind v4 (component classes in `app/globals.css`), Zod |
| Hosting | Vercel Hobby (GitHub → auto-deploy). ⚠ Hobby is "non-commercial"; fallback is Pro ($20/mo) or Cloudflare Workers |
| DB / Auth / Storage | Supabase Free: Postgres (`pg_trgm`, RLS), Auth, Storage bucket `recordings` |
| Speech + extraction (primary) | Google Gemini Flash-Lite (3.5 / 3.1), one call: audio (webm/opus) → JSON `{transcript, mentions[]}` |
| Fallback | Groq `whisper-large-v3(-turbo)` transcript → Groq `gpt-oss-120b` JSON extraction |
| Optional accuracy upgrade (paid) | Sarvam `saaras:v4` codemix STT |

Keep every provider behind `lib/ai/` interfaces (`transcribeAndExtract`, `transcribe`, `extract`) so models can be swapped through env vars.

## Config constants (single source: `lib/config.ts`)
```ts
export const AUDIO_RETENTION_DAYS = 10;      // delete audio after N days (daily cron)
export const MAX_RECORDING_SECONDS = 300;    // auto-stop
export const SILENCE_AUTOSTOP_SECONDS = 45;  // auto-stop on silence
export const AUDIO_BITRATE = 32_000;         // MediaRecorder audioBitsPerSecond (webm/opus)
export const DEFAULT_MIN_QTY = 2;            // reorder level for new items
export const ALIAS_MIN_CONFIRMATIONS = 2;    // alias auto-applies only after N confirmations
export const VELOCITY_WINDOW_DAYS = 30;      // sales-speed window
export const SLOW_MOVER_MIN_SALES = 5;       // below this (per 90d), use min_qty not velocity
export const FULL_CATALOG_PROMPT_MAX_ITEMS = 1500; // above this, use shortlist (2-stage) matching
```
Never hard-code these values anywhere else.

## Business rules (do not break)
- **Bill price = `mrp`** (mandatory, `not null`, ≥ 0). Customer and mechanic prices were removed in 0012 (old values kept in `items_price_backup`, readable only from the Supabase dashboard). **Only the owner** may override the price or give a per-line discount; the override is stored on `bill_items.unit_price`. For staff, `submit_bill` ignores any sent price and uses `mrp`.
- UI says **Company** (not Brand) for `items.brand`. Column order everywhere: Company, Part Number, Part Name, Bike Model, …
- **Only the owner** edits prices or stock (stock in, counted qty, bulk edit), edits item details (`owner_save_item`, every column; add new item; retire with `active=false`), sees the Dashboard and Settings, and manages staff (add, rename, reset password, disable/enable via `/api/users`).
- **Staff** record and make bills, and **see available quantities** (Stock tab is view-only for them), but can't change any stock, price or item detail. Their bills reduce stock through sales.
- Staff profiles are written by `/api/users` itself: Supabase sets `app_metadata` after the auth insert, so the signup trigger can't see `shop_role`. Disabled staff (`profiles.disabled`) fail `is_member()` and `requireCaller`.
- **Never delete items.** At qty 0 they show "Out of stock". Use `active=false` to retire an item.
- **Every stock change writes a `stock_movements` row** (sale, purchase, adjustment, return) in the same DB transaction as the change. Stock must never go negative without an explicit owner adjustment.
- **The AI can only propose `item_id`s that exist.** Validate them on the server and drop or flag unknown IDs.
- Store the **AI proposal** (`recording_sessions.ai_items`) and the **final bill** separately. Never overwrite the AI output; it is the training signal.
- **Roles:** `staff` can record, review and bill, and can view stock qty. `owner` can do everything, including cost price, margins, stock edits, alias review, reports and users. Enforce this with Supabase RLS, not only in the UI.
- Hide `cost_price` from staff responses.
- UI language is English. Voice input can be Hindi, Marathi or English.

## Data model (summary; full SQL in `supabase/migrations/`)
- `items`: id, brand, brand_norm, part_number, vehicle_models text[], description, description_norm, category, keywords (incl. Hindi/Marathi/Devanagari terms), mrp (required), discount_pct, cost_price, qty, min_qty, rack_location, active, timestamps
- `item_aliases`: phrase_key (order-insensitive normalized), phrase, item_id, confirmations, approved_by_owner, rejected, last_used_at
- `recording_sessions`: id, staff_id, audio_path, duration_s, transcript, ai_items jsonb, model_used, status (`uploaded|processing|review|submitted|failed|discarded`), error, latency_ms, created_at, audio_expires_at
- `bills`: id (= bill number), session_id, staff_id, customer_name, customer_phone, payment_mode (`cash|upi|credit`), total, created_at
- `bill_items`: bill_id, item_id, description (snapshot), qty, unit_price, line_total, source (`ai_correct|ai_edited|manual`), heard_text
- `stock_movements`: item_id, delta, reason (`sale|purchase|adjust|return|import`), ref_id, by, created_at
- `lost_sales`: session_id, mention text, item_id nullable, reason (`out_of_stock|not_carried`)
- `profiles`: user_id, name, role (`owner|staff`)

## Matching pipeline (lib/matching/)
1. **Extract mentions** (LLM): heard_text, english_name, brand, vehicle_model, qty, status (`requested|declined|price_only`). Give the staff's spoken summary at the end of the conversation more weight.
2. **Alias lookup**: if `phrase_key` hits an alias with ≥ `ALIAS_MIN_CONFIRMATIONS` confirmations (or one the owner approved), it overrides the AI's pick. Trusted aliases are also sent in the prompt.
3. **Candidates**: while the catalog is ≤ `FULL_CATALOG_PROMPT_MAX_ITEMS`, the compact catalog (`id|brand|model|desc`) goes in the prompt. Above that, hybrid search (pg_trgm + full-text) gives the top 20 per mention.
4. **Choose**: the LLM picks `item_id` from the candidates (schema `enum`) and returns `confidence` plus up to 3 alternatives.
5. **Validate** on the server, then save `ai_items`.

## Conventions
- TypeScript strict. Validate every API input and every LLM output with Zod.
- Server-only code (API keys, service role) lives in `app/api/**` and `lib/server/**`. Never import it into client components.
- Audio goes direct to Supabase Storage via a signed upload URL. Don't send audio through a Vercel function body (4.5 MB limit).
- Money is in rupees as `numeric(10,2)`. Format with `Intl.NumberFormat('en-IN')`.
- Normalize text with `lib/text/normalize.ts`: lowercase, trim, collapse spaces, expand abbreviations (ASSM→assembly, BREAK→brake, ACC→accelerator…).
- Don't call setState synchronously inside effects (React Compiler lint). Fetch in the effect and set state in the `.then`; reload with a counter.
- Touch targets are ≥ 48dp, layout is one-hand friendly, the primary action is at the bottom.

## Commands
```bash
npm run dev                         # local dev (http://localhost:3000)
npm run build                       # production build
npm run lint && npm run typecheck
npm test                            # vitest: normalization, catalog cleaning, matching, SQL (PGlite)
npm run import:csv [-- --dry-run]   # clean + upsert items.csv into Supabase
npm run try:audio -- file.webm      # run the AI pipeline on a local recording (no DB needed)
npx next typegen                    # regenerate RouteContext/LayoutProps types after adding routes
```
- Run tests from `E:\shop` (uppercase drive). A lowercase `e:` cwd can load Vitest twice on Windows ("failed to find the current suite").
- Next.js 16.5 with Cache Components is on. Read `node_modules/next/dist/docs/` before using unfamiliar Next APIs (see AGENTS.md).

## Code map
| Path | What |
|---|---|
| `lib/config.ts` | all tunables |
| `lib/text/normalize.ts` | normalization, abbreviations, Hindi/Marathi words, `phraseKey` for aliases |
| `lib/catalog/clean.ts` | CSV parsing + cleaning (brands, models, categories, prices) |
| `lib/ai/*` | prompt, Gemini (primary), Groq (fallback), provider chain |
| `lib/matching/resolve.ts` | validate AI ids, apply aliases, group lines for review |
| `app/api/sessions/*` | create session + signed upload URL; process recording |
| `app/api/cron/cleanup` | daily audio deletion |
| `app/api/users` | owner creates staff logins |
| `components/Recorder.tsx` | MediaRecorder, level meter, auto-stop, upload |
| `components/BillEditor.tsx` | bill / voice-review screen: picks the phone view or the laptop view (`lib/useIsDesktop.ts`, ≥1024px) |
| `components/bill/useBillEditor.ts` | all billing state + logic shared by both views (balance, bill no, pricing helpers, submit) — change behaviour here, not in a view |
| `components/bill/DesktopBillView.tsx` | laptop estimate screen: header fields, keyboard item grid (Code/Item/Company/Stock/Qty/Rate/Disc/Net/Amount), F2 / Enter / F10 / Ctrl+S / Ctrl+Del |
| `components/Nav.tsx` | bottom bar on phones, left sidebar on laptops (`lg:`) |
| `supabase/migrations/0001_init.sql` | schema, RLS, `search_items`, `submit_bill`, `change_stock`, `dashboard`, `ai_accuracy` |
| `supabase/migrations/0003_bulk_stock.sql` | `bulk_update_stock()`: owner bulk set/add qty, min qty, price (atomic, logged) |
| `app/inventory/bulk` + `lib/inventory/bulk.ts` | in-app bulk stock editor (no Excel) |
| `components/AppHeader.tsx` | top bar: logged-in user, role, Log out |
| `app/inventory/purchase` + `components/PurchaseEditor.tsx` | stock in from supplier bill: photo/PDF → `/api/purchases/upload` + `/scan` (Gemini reads bill) → review → `record_purchase()`; or manual entry |
| `lib/ai/billScan.ts`, `lib/matching/purchase.ts` | bill reading + matching: unique part number → supplier's learned code (`supplier_item_codes`) → AI pick |
| `app/inventory/purchases` | supplier bill history |
| `app/inventory/excel` + `lib/inventory/excel.ts` | Excel export/import: edit stock file (match by ID; blank = keep) or add-stock sheet (ID → part no → brand+description; else new item); preview → `apply_item_changes()` |
| `supabase/migrations/0008_purchases.sql`, `0009_excel_import.sql` | purchases, purchase_items, supplier_item_codes, `record_purchase()`, bucket `supplier-bills`; `apply_item_changes()` |
| `supabase/migrations/0002_grants_and_hardening.sql` | explicit Data API grants (new projects don't auto-expose tables), hardened policies |
| `scripts/sql.test.ts` | runs migrations on PGlite; tests RPCs and grants/RLS as the real `authenticated`/`anon` roles |

## Security model
- Keys: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (browser) and `SUPABASE_SECRET_KEY` (server only, never `NEXT_PUBLIC_`). Legacy anon/service_role names are still read as a fallback; Supabase retires them in early 2027.
- Every table and function the app uses is **granted explicitly** (0002). Supabase no longer exposes new `public` tables by default, so any new table or RPC needs its own `grant` plus RLS.
- Use the `supabase` and `supabase-postgres-best-practices` skills (in `.agents/skills`) for any DB change.
- **Owners (one or more co-owners).** The first owner is created once in the Supabase dashboard (Authentication → Add user); the first auth user becomes owner. Owners promote staff to owner or demote owners via Manage Team → `/api/users/role`, which re-checks the caller's password and logs to `role_changes`. The trigger `guard_last_owner` (0007) makes it impossible to demote, disable or delete the last active owner. Emergency access: `RECOVERY.md` / `npm run recover:owner`. **Only the owner adds users**, always as staff, via Manage Team → `/api/users`, which sets `app_metadata.shop_role=staff`. Any other account gets no profile and no access. The app has no sign-up screen (log in only), and nobody can change roles from the app (0004). Keep "Allow new users to sign up" off in Supabase.
- Staff can't read `cost_price`: column grants on `items`. The owner reads them through the `owner_items()` / `dashboard()` RPCs.
- All stock changes go through `submit_bill` / `change_stock` / `bulk_update_stock` (security definer, role-checked).
- Each new migration file in `supabase/migrations/` must also be run in the Supabase SQL Editor (in order). `scripts/sql.test.ts` runs all of them.

## Free-tier limits to respect
- Gemini Flash-Lite: about 15 RPM and 500 RPD (unofficial, Oct 2026). Use one call per recording.
- Groq: 20 RPM, 2k RPD, 28,800 audio-sec/day (Whisper); 1k RPD, 8k TPM (gpt-oss).
- Supabase Free: 500 MB DB, 1 GB storage, and it pauses after 7 days idle.
- Vercel Hobby: 300 s function max, 4.5 MB body, cron once per day.
- Free-tier AI data may be used for training by providers. Don't send customer phone numbers or names to AI APIs.

## Files
- `items.csv`: the real shop catalog, **git-ignored** because it has buying prices and margins. Keep it only locally; the data lives in Supabase.
- `sample-items.csv`: small public sample with fake prices, used by tests and `try:audio` when `items.csv` is absent.
- `research_notes/`, `reports/`: background research (read-only reference)
