# PLAN.md — Roadmap

Status key: ⬜ todo · 🟨 in progress · ✅ done

## Decisions log
| # | Decision | Why |
|---|---|---|
| D1 | Mobile-first **website** (PWA-ready) first, native Android app later | Fastest to ship; Vercel + GitHub |
| D2 | **One recording per customer** (Start/Stop), not live or hourly | Hourly batches can't be split into bills. Live needs a constant stream. Per-customer gives a clean review step and training data. |
| D3 | **Gemini Flash-Lite** single call (audio → transcript + items JSON); **Groq Whisper + gpt-oss** fallback | Both free tiers cover about 100 × 2-min recordings/day. Gemini roughly ties the best Indic STT on Hindi in 2026 benchmarks. Whisper is weaker on Hindi. |
| D4 | **Supabase Free** (Postgres + Auth + Storage) | Relational data, pg_trgm fuzzy search, RLS roles and audio storage in one place. 10 days of audio is about 360 MB, which fits in 1 GB. |
| D5 | Bill price = MRP (customer/mechanic prices removed in 0012); owner may discount per line | User decision |
| D6 | Learning = **alias memory + few-shot examples**, no fine-tuning | Free, works from day 1. Fine-tuning can be revisited later. |
| D7 | Audio kept `AUDIO_RETENTION_DAYS = 10` (config) | User decision; keeps storage within the free tier |
| D8 | Zero-stock items are kept and flagged; never deleted | Still recognisable; gives lost-sales and reorder data |
| D9 | Low stock = per-item `min_qty` + sales-velocity days-of-cover | User decision ("both") |
| D10 | Roles: owner + staff | Staff can't see cost or margin, or edit stock |

## Open questions / risks
- ⚠ **Vercel Hobby is non-commercial only.** A shop billing tool likely counts as commercial. Options: accept the risk for the pilot, Vercel Pro ($20/mo), or Cloudflare Workers (free). **Decide before go-live.**
- ⚠ Free-tier Gemini data may be used by Google for training. Send only audio and catalog, never customer name or phone.
- ⚠ Free-tier limits change often. Re-check Gemini, Groq and Supabase limits before each phase.
- ❓ Need the real full catalog: how many items, and does a supplier export exist?
- ❓ Abbreviation meanings to confirm with the owner: NGP, SSPEC, TL/TT, RR, IGN.
- ❓ Supplier lead times, for the reorder-point formula.
- ❓ Bill number format and shop header on the bill (name, address, phone, GSTIN later?).
- ❓ Is a clip-on/lapel mic for staff possible? It is likely the biggest accuracy gain in a noisy shop.

## Phases

### P0 — Foundations ✅ (except deploy)
- [x] Scaffold Next.js + TS + Tailwind.
- [ ] GitHub repo (personal account) → Vercel deploy.
- [x] Supabase project, migrations for all tables (see CLAUDE.md), RLS policies, `pg_trgm` indexes.
- [x] `lib/config.ts` constants. Env vars: `GEMINI_API_KEY`, `GROQ_API_KEY`, Supabase keys.
- [x] **Catalog cleaning + import script** (`scripts/import-items.ts`):
  - trim, normalize brand (HONDA/Honda→Honda, hero→Hero, Tvs Tyre→TVS + category tyre)
  - fix spellings (BREAK→BRAKE, RUBER→RUBBER, LINNER→LINER, PAIDEL→PEDAL) and expand abbreviations (ASSM, ACC, IGN)
  - split multi-model cells (`PULSAR/DIS`) into `vehicle_models[]`; when the model column says "hero", treat it as all models
  - `m_price = 0` → null; `final_price` → cost_price; `mrp` (or `c_price` if MRP blank) → mrp
  - add `qty` (default 0), `min_qty` (default `DEFAULT_MIN_QTY`), `keywords` (Hindi/Marathi/Devanagari terms)
- [x] Auth: owner email login; staff accounts created by the owner (simple PIN-style login).

### P1 — Inventory ✅
- [x] Item list with search and filters (all/low/out); owner edits price and min qty.
- [ ] Add new item / retire item screen (for now use `import:csv` or Supabase table editor).
- [x] **Stock-in** (purchase) and set-counted-qty adjustment (owner), all logged in `stock_movements`.
- [x] Bulk stock edit in-app (set counted / add received, min qty, price; one atomic save).
- [x] Header with logged-in user + Log out.
- [x] Stock in from supplier bills: photo/PDF read by AI (part no → learned supplier codes → AI), review, duplicate-invoice check, optional cost update; manual entry; purchase history.
- [x] Excel: download stock file, upload edited file (diff preview → confirm), add-stock sheet (add qty / create new items, preview → confirm).
- [ ] Movement history view per item.
- [x] Dashboard v1: out of stock, below min_qty, today's sales, total stock value (owner).

### P2 — Voice capture + AI extraction ✅ (needs pilot data)
- [x] Recorder component: MediaRecorder `audio/webm;codecs=opus` at 32 kbps, echo cancellation and noise suppression on, wake lock, mic level meter, timer, auto-stop.
- [x] Signed upload to the Supabase `recordings` bucket; session state machine.
- [x] `lib/ai/gemini.ts`: one call with audio, compact catalog, alias few-shots and JSON schema → `{transcript, mentions[]}`.
- [x] `lib/ai/groq.ts` fallback: Whisper (prompt with brand/part vocabulary) → gpt-oss strict JSON.
- [x] Server validation of item IDs. Store `ai_items`, `model_used` and latency.
- [ ] **Pilot data:** record 20–30 real counter conversations and label them into `eval/`.

### P3 — Review → Bill → Stock ✅
- [x] Review screen (confidence groups, alternatives sheet, qty stepper, heard-text snippet (audio replay: later), add-item search, total, payment mode, optional customer).
- [x] Submit in one DB transaction (RPC): bill, bill_items, stock_movements, lost_sales, alias updates.
- [x] Bill view (print), bill history list and search.
- [ ] Undo/edit window after submit (needs a `void_bill` RPC that returns stock).
- [x] Manual bill (no recording) path.

### P4 — Learning + analytics 🟨
- [x] Alias learning rules (confirmations, owner approval, conflict view).
- [ ] Few-shot retrieval of similar past corrections into the prompt.
- [ ] Switch to two-stage shortlist matching when the catalog exceeds `FULL_CATALOG_PROMPT_MAX_ITEMS`.
- [x] AI accuracy on dashboard (items kept %, found-by-AI %, zero-edit bills %).
- [ ] Offline eval on a labelled set (`eval/` + `npm run eval`) once pilot recordings exist.
- [x] Sales velocity: days of cover, runs-out-soon list, top movers, dead stock, lost sales.
- [x] Daily cron: audio cleanup (retention) + keep-alive.

### P5 — Polish & later ⬜
- [ ] PWA install, offline queue for uploads if the network drops.
- [ ] Share bill on WhatsApp / PDF; Bluetooth thermal printer.
- [ ] GST invoice (HSN, tax breakup), mechanic pricing (`mechanic_price`), returns, credit (udhaar) ledger.
- [ ] Consider Sarvam saaras:v4 (paid) if Marathi accuracy is weak; consider fine-tuning on the shop's labelled audio.
- [ ] Native Android app.

## Success criteria for the pilot
- Review screen appears in under 10 s after Stop.
- At least 70% of AI-proposed items are kept (precision). Recall improves week over week.
- At least 40% of bills are submitted with zero edits after 4 weeks of alias learning.
- Usage stays within free tiers at the real daily volume.
