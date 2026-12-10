# Record each customer, let Gemini draft bills

The best free design for this shop works like this. Staff press Start/Stop once per customer on an Android PWA. The Opus audio goes straight to Supabase Storage. One **Gemini 3.5/3.1 Flash-Lite** call (free tier, about **15 RPM / 500 requests per day**) returns a transcript plus a JSON list of parts. The server checks that list against the catalog using a learned alias table and pg_trgm fuzzy search, and staff confirm it on a checkbox review screen before the bill is saved at `c_price`. **Groq whisper-large-v3** (28,800 audio-seconds/day free) plus Groq's free gpt-oss/Qwen text models is the fallback chain. The stack is Next.js on Vercel deployed from a personal GitHub repo, with Supabase Free for Postgres, Auth, Storage and roles. It handles 50–100 recordings a day at 1–2 minutes each, with every free quota at or below about 40% use. Three risks need decisions up front. First, **Vercel Hobby is limited to non-commercial use**, and a shop billing tool almost certainly breaks that rule. Second, **free-tier Gemini data is used to improve Google's products**. Third, the **DPDP Rules' main obligations start around 13 May 2027**. Accuracy is the other open question. Sarvam and Gemini are statistically tied on Hindi/Hinglish (about 26% WER), and no benchmark covers a noisy parts counter. So the first two weeks should be a measured pilot on the shop's own recordings, not a launch. Nothing below is legal advice.

## Gemini Flash-Lite wins on free capacity, not on raw accuracy

Accuracy is close among the top two engines, and quota decides the choice. On an independent public Indic test set (FLEURS, Gramvaani telephony, MUCS Hindi-English code-mix), **Sarvam saaras:v4 scored 0.261 WER and Gemini 3.5 Flash 0.265, while OpenAI whisper-1 scored 0.783** and was "close to unusable" on conversational Hinglish ([logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)). The benchmark's author builds on Sarvam and discloses that conflict. On Marathi, Saaras v3 (20.4%) edges Gemini 3 Flash (21.9%), and the two tie on Hindi at 14.5% ([SraVaani paper, arXiv 2608.08235](https://arxiv.org/pdf/2608.08235)). Sarvam is the more purpose-built engine. It has a `codemix` mode, an `mr-IN` code and up to 50 `keyterms` for brand and part names ([Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)). But it is not free. New users get **₹100 of one-time credit**, and STT then costs ₹0.49/min ([Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing)). That credit covers roughly 200 minutes, or one to four days of this shop's volume. Its REST endpoint also rejects clips longer than 30 seconds, so a 2-minute conversation needs chunking or the slower Batch API ([logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)).

Gemini can do the whole job in one request. It takes WebM/Opus audio directly, bills 32 tokens per second of audio, accepts 20 MB inline, and returns schema-constrained JSON with `enum` and `required` ([Gemini audio docs](https://aistudio.google.com/docs/audio); [Gemini structured output](https://aistudio.google.com/docs/structured-output)). Two independent measurements of free-tier quotas agree. **Flash-Lite 3.5/3.1 gets 15 RPM and 500 RPD, while full Flash models get only 20 RPD**, which is useless for production ([aiplug.work](https://aiplug.work/en/blog/gemini-free-tier-limits); [imisofts](https://imisofts.com/blog/gemini-api-free-tier-limits/)). Google no longer publishes these numbers. Limits apply per project and reset at midnight Pacific ([AI Studio rate limits](https://aistudio.google.com/docs/rate-limits)). Older posts quoting 1,500 RPD describe Gemini 2.5, which now returns 404 for new keys.

| Role | Service (free tier) | Why | Key limit |
|---|---|---|---|
| Primary: audio to transcript + items | Gemini 3.5 / 3.1 Flash-Lite | One call, WebM input, JSON schema, accepts the full catalog in the prompt | 15 RPM, 500 RPD (measured, not published) |
| Fallback STT | Groq whisper-large-v3 | No card needed, generous audio quota | 20 RPM, 2,000 RPD, 7,200 s/hour, 28,800 s/day ([Groq](https://console.groq.com/docs/rate-limits)) |
| Fallback text extraction | Groq gpt-oss-120b / qwen3.8-27b, strict JSON | Constrained decoding | 30 RPM, 1K RPD, **8K TPM** ([Groq](https://console.groq.com/docs/rate-limits)) |
| Tertiary text | OpenRouter Gemma 4 31B `:free` | Last resort | 20 RPM, 50 RPD ([OpenRouter](https://openrouter.ai/docs/api/reference/limits)) |
| Accuracy benchmark only | Sarvam saaras:v4 `codemix` + keyterms | Best Marathi/code-mix evidence | ₹100 one-time credit |

Whisper is a weaker fallback than Gemini on conversational Indic speech. On the Hindi Vaani benchmark, whisper-large-v3 reached 34.1 WER, and background speech was the hardest condition ([arXiv 2606.21408](https://arxiv.org/pdf/2606.21408)). Still, a weak transcript followed by strong catalog matching beats no bill when Gemini returns 429. Groq's 8K TPM cap is binding. The compact catalog dump (`id|brand|model|description` for all 389 rows) is 11,681 characters, about 3–4K tokens, so the Groq path must send a shortlist of candidates, not the whole catalog ([Groq structured outputs](https://console.groq.com/docs/structured-outputs)).

The ASR engine matters less than the matching layer behind it. Hindi ASR degrades on named-entity-heavy, specialised vocabulary ([LAHAJA, arXiv 2408.11440](https://arxiv.org/html/2408.11440v1)), and "17681KWA940S", "Splendor" and "RR unit" are exactly that kind of vocabulary.

## Per-customer recording beats live streaming and hourly batches

Three capture modes were on the table, and per-customer Start/Stop recording is the right one. **Hourly batch** fails on workflow and on the platform. The review screen exists so staff can fix the list while the customer is still at the counter and can quote a total. A bill drafted an hour later forces staff to reconstruct sales from memory. That is worse than paper. Vercel Hobby cron also runs only once a day, with ±59-minute precision, and a more frequent schedule "will fail deployment" ([Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing)). **Live streaming** transcription adds cost and complexity for little gain. The free Gemini path works on whole files, and Sarvam streaming is paid. The useful part of "live" can be had cheaply: a level meter and a "hearing you" indicator that catch a dead mic or a phone in a pocket.

Per-customer recording is also a real step beyond today's Indian voice-billing apps. VoiceKhata, Udyog's Maya and Chat2Bill all use a **dictate-the-order** model with a review step before saving ([VoiceKhata](https://voicekhata.com/); [Udyog](https://udyogbook.in/blog/kirana-store-billing-software-india); [Chat2Bill](https://www.chat2bill.com/)). No auto-parts billing product found offers voice input at all ([VasyERP](https://vasyerp.com/retail/auto-spare-parts-software); [ClearOne](https://clear.in/clearone/invoicing-billing-software-automobile-spare-parts-dealers)). Capturing the whole conversation brings in chatter, bargaining, and items asked about but never bought. Voice activity detection struggles most when the background noise is other people talking ([AssemblyAI](https://www.assemblyai.com/blog/noise-cancellation-stt-pros-cons)). Two habits close most of that gap. Staff say a **"final:" summary aloud** before tapping Stop, and the prompt tells the model the latest statement wins. A **hold-to-talk "add item" mic** on the review screen handles single-item corrections, which is the most reliable mode in noise. Keep the browser's own processing (`echoCancellation`, `noiseSuppression`) but add no server-side denoising, because noise suppression can lower ASR accuracy ([AssemblyAI](https://www.assemblyai.com/blog/noise-cancellation-stt-pros-cons)). A cheap lanyard mic on the staff member helps more.

The review screen follows the same pattern as human-in-the-loop extraction tools: confidence triage, visible flags, inline edits, and a link back to the source evidence ([AWS Builder Center](https://builder.aws.com/content/3HR4WZAl4gsTJ02TR1ACFzwJ2Gb/building-a-human-in-the-loop-review-system-for-ai-document-extraction); [Docsumo](https://docsumo.com/blog/human-in-the-loop-systems)). Rows fall into three tiers:

- **Confident** rows (alias hit, or a decisive fuzzy match) are pre-ticked.
- **Check** rows are pre-ticked with an amber marker.
- **Maybe** rows (declined, price-only, or uncertain mentions) are unticked, greyed out and collapsed.

Tapping a row opens a bottom sheet with the top 3–5 catalog candidates and their stock. This matters for this catalog. "Petrol pipe" matches Hero, Bajaj, Honda and KSPL rows priced from ₹17 to ₹53 `c_price`, so the screen should group variants by brand, not guess. Each row shows its transcript snippet. A big ± quantity stepper uses touch targets of **at least 48dp** ([Google Accessibility](https://support.google.com/accessibility/android/answer/7101858)).

Zero-stock items stay selectable with a red "0 in stock" flag, as the user decided. A sticky bottom search bar handles "add missing item" by part number, alias, or typo-tolerant name. The running total sits beside Submit, and Submit is followed by an Undo snackbar instead of a confirm dialog. Prices always come from the item master's `c_price`. A spoken price appears only as a hint, which matches every competitor's design. The UI is English only. Search still accepts Roman spellings of Hindi/Marathi words because aliases are stored that way.

## Corrections become alias memory without any fine-tuning

The learning loop needs no model training. Entity-matching research shows the best LLMs reach fine-tuned performance with zero or few examples. Choosing in-context examples by similarity to the current case, or stating explicit matching rules, improves results further ([arXiv 2310.11244](https://arxiv.org/abs/2310.11244v2); [arXiv 2305.03423](https://arxiv.org/html/2305.03423v2)). So each submitted bill is compared against the AI draft. When staff swap a suggestion for another SKU, choose a non-top candidate, or add an item the AI missed, the app writes `(heard_text normalized → item_id, staff_id)` to an `item_alias` table. AI output and human corrections are stored as separate records, so corrections become evaluation data ([DEV: romiteld](https://dev.to/romiteld/user-corrections-always-win-the-streaming-outlook-add-in-ui-that-turns-human-edits-into-training-2m2h)).

On the next bill, matching runs in this order:

1. **Exact or trigram alias hit.** pg_trgm `word_similarity` with a GIN index gives fast fuzzy lookup. It is case-insensitive and ignores punctuation, but its docs say nothing about Devanagari, so normalize to lowercase Latin first ([PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)).
2. **Fuzzy search** over a cleaned `search_text` column.
3. **The LLM's own pick**, constrained to real catalog IDs.

The 3–5 most similar past corrections are also added to the prompt as "in this shop, 'X' meant item Y", at a cost of about 100–300 tokens.

Two safeguards stop one rushed tap from teaching the system a wrong mapping. An alias only **auto-selects after two consistent confirmations**, and the owner gets a screen to review new aliases.

Catalog hygiene is the prerequisite that is easy to underestimate. In `items.csv`, **Honda appears as "HONDA"/"Honda" across 154 rows and Hero as "hero"/"Hero" across 52**. "BREAK" appears 12 times for BRAKE. Abbreviations include ASSM, ACC, IGN, TL/TT and RR. Some cells list several models ("PULSAR/DIS", "activa 110het , 3G"). `m_price = 0` means unknown, and `car_model = "hero"` means a generic fit. Before import:

- canonicalize brands
- split model cells into a `fits_models` array
- fix spellings, expand abbreviations into `search_text`, and keep `description_raw` for printing
- convert `m_price = 0` to null

Run one batch LLM pass to draft Hindi/Marathi keywords (e.g. "batti, light") for staff to review. Some meanings (NGP, "Sam", "Ask" as brands) are unknown and must come from staff.

At 389 rows the whole catalog fits in the Gemini prompt (about 3–4K tokens), and the output schema can be restricted to a JSON `enum` of valid item IDs, which prevents invented SKUs. At about 5,000 items (roughly 40–50K tokens) the design must switch to **retrieve a top-20 shortlist per mention, then let the LLM pick**. Supabase's documented hybrid search (full-text plus optional pgvector, fused with Reciprocal Rank Fusion) is the ready-made pattern ([Supabase hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)).

## Supabase plus Next.js fits every free quota, with one policy problem

**Supabase Free** is the best single backend:

- **500 MB Postgres, 1 GB storage, 50 MB per file, 5 GB egress and 50,000 MAU** ([Supabase pricing](https://supabase.com/pricing))
- built-in Auth, row-level security (RLS) for owner and staff roles, pg_trgm and pg_cron

Its one weakness is that projects **pause after a week of inactivity** ([Supabase pausing](https://supabase.com/docs/guides/platform/free-project-pausing)). Daily shop use plus a daily cron query prevents that.

The alternatives each fall short:

- **Vercel Blob is ruled out.** Hobby allows 2,000 advanced operations a month, and 100 uploads a day is about 3,000. Going over locks Blob for 30 days ([Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)).
- **Firebase Storage** now requires the Blaze billing plan ([Firebase FAQ](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)).
- **Neon** never pauses but provides no auth or storage.

The architecture:

1. **Android Chrome PWA.** Records with `MediaRecorder` at `audio/webm;codecs=opus` and `audioBitsPerSecond: 32000`, checked with `isTypeSupported` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/MediaRecorder)). Gemini, Groq and Sarvam all accept WebM without transcoding. The app holds a screen wake lock while recording and auto-stops after a set limit.
2. **Upload.** The app calls `POST /api/upload-url`, gets a Supabase `createSignedUploadUrl` token, and the browser uploads directly to `audio/{yyyy-mm-dd}/{uuid}.webm` ([Supabase uploads](https://supabase.com/docs/guides/storage/uploads/standard-uploads)). A 2-minute file at 32 kbps is about 480 KB, well under Vercel's **4.5 MB request-body limit**. Direct upload still means a retry on a flaky network hits storage, not a function ([Vercel Functions limits](https://vercel.com/docs/functions/limitations)).
3. **Transcribe.** `POST /api/transcribe` (`maxDuration = 120`; Hobby allows up to 300 s) pulls the file with the service key and calls Gemini with the catalog, past-correction examples and the schema `{transcript, items:[{heard_text, english_name, brand, bike_model, qty, status: requested|declined|price_only|uncertain, evidence, item_id}]}`. On a 429 it falls back to Groq. It then validates the output with Zod, runs the alias/trigram check and computes the tier for each row.
4. **Submit.** A Postgres RPC inserts the bill, its line items at `c_price` and the stock movements in **one transaction**, so a partial bill cannot happen. It also writes `match_log` for the metrics below.
5. **Roles.** `profiles.role in ('owner','staff')` plus RLS. Staff create bills and read inventory. Only the owner edits prices or stock, voids bills, approves aliases and sees the dashboard. Staff log in with a short-password "PIN" on a pre-created account, which avoids paid SMS OTP.
6. **Retention.** A daily Vercel cron at `30 20 * * *` UTC (02:00 IST) reads `settings.audio_retention_days` (default **10**) and deletes old files with the Storage API `remove()`. **Do not use SQL deletes**: they orphan files that keep counting against quota ([Supabase delete objects](https://supabase.com/docs/guides/storage/management/delete-objects)). Supabase lifecycle rules cannot expire files by age ([Supabase lifecycle](https://supabase.com/docs/guides/storage/buckets/lifecycle-policies.md)).

Set the Vercel function region to `bom1` and Supabase to `ap-south-1`. The GitHub repo must belong to a personal account, because Hobby cannot connect to repos owned by a GitHub organization ([Vercel limits](https://vercel.com/docs/limits)).

**Free-tier capacity at the high end (100 recordings × 2 min = 12,000 audio-seconds/day)**

| Quota | Free limit | Projected use | Headroom |
|---|---|---|---|
| Gemini Flash-Lite requests | 500/day, 15/min | 100–200/day (one call per bill, plus retries or add-item clips) | 20–40% used; a rush-hour peak of 15/min is far above counter speed |
| Gemini tokens per call | 250k TPM reported | ~3,840 audio + ~4K catalog + ~1K output ≈ 9K | Comfortable |
| Groq Whisper audio (fallback) | 28,800 s/day, 7,200 s/hour | 12,000 s/day if every bill falls back | 42% |
| Vercel invocations / Active CPU | 1M/month, 4 CPU-hours | ~10K/month; time spent waiting on AI calls is not billed ([Vercel](https://vercel.com/docs/functions/limitations)) | Under 1% |
| Supabase storage (10-day retention) | 1 GB | ~360 MB at 1.5 min average; ~720 MB if every clip is 2–3 min | OK only if 32 kbps is enforced; the bitrate Chrome picks by default could exceed 1 GB |
| Supabase egress | 5 GB/month | ~1–1.5 GB of server downloads | OK |
| Supabase DB | 500 MB | A few MB per month of bills, lines, movements and logs | Lasts years |

The weakest point is not any number in the table but the fact that **Google can cut free quotas silently**. Full Flash dropped from roughly 1,500 RPD to 20 RPD between 2025 and 2026. That is why the provider chain is configurable and every 429 is logged.

The inventory dashboard is the owner's morning view. It lists, in order:

1. out-of-stock and below-minimum items, with a one-tap supplier list
2. fast movers this week
3. **lost sales**: items customers asked for that were declined as "nahi hai". Only whole-conversation capture yields this signal for free.
4. dead stock value (no sale in 90/180/365 days)
5. today's sales

Reorder logic uses the standard **reorder point = average daily sales × lead time + safety stock** ([Automa](https://automa.net/blog/1870/how-to-calculate-spare-parts-safety-stock-levels)), with **days of cover** = on-hand ÷ average daily sales over 30 or 90 days. Spare-parts demand is long-tail: roughly 80% of activity comes from 20% of parts ([Oxmaint](https://oxmaint.com/article/maintenance-inventory-spare-parts-optimization-abc-ved-analysis)). So the owner's manual `min_qty` stays the authority for slow items. A computed "suggested min" appears beside it only once an item has about five or more sales in 90 days.

## Three risks need a decision before the pilot

**Vercel Hobby commercial use.** Vercel's terms restrict Hobby to "non-commercial personal use only" and say "all commercial usage of the platform requires either a Pro or Enterprise plan" ([Vercel Terms](https://vercel.com/terms); [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines)). In 2026, three community threads asked about exactly this case: internal tools for a small business, one being a two-person invoice app on Supabase. **None had a staff answer** ([thread](https://community.vercel.com/t/hobby-plan-eligibility-for-a-private-internal-business-application-used-by-two-people/1000000436)). Read plainly, a shop's billing tool is commercial use. The realistic enforcement is an account pause, and a paused Hobby team does not resume on its own ([Vercel Hobby](https://vercel.com/docs/plans/hobby)). Because all data lives in Supabase, a pause would take down the app but would lose no bills. The strictly free way out is to keep the Next.js code portable and be ready to deploy it to **Cloudflare Workers via OpenNext**. The Workers free plan gives 100k requests/day and 10 ms of CPU per request, which suits I/O-bound handlers ([Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits)). Cloudflare's own position on commercial use of the free plan was not verified in this research. The only fully compliant option on Vercel is Pro at $20/month. Recommendation: pilot on Hobby, since the user chose it and it is the fastest path from GitHub, with the owner explicitly accepting the risk. Move before the app becomes something the shop cannot run without.

**Free-tier data used for training.** For every free Gemini model, Google's pricing page answers "Used to improve our products: Yes". Paid-tier content is not used ([Gemini pricing](https://aistudio.google.com/docs/pricing)). Customer and staff voices recorded at the counter would therefore reach Google's improvement pipeline. Groq keeps logs for up to 30 days unless Zero Data Retention is turned on in Data Controls ([Groq your-data](https://console.groq.com/docs/your-data)). Turn ZDR on from day one. Mistral's free tier has a large token budget but may also train on requests ([Mistral help](https://help.mistral.ai/en/articles/450104-how-can-i-try-the-api-for-free-with-the-experiment-plan)). The cheapest fix breaks the "strictly free" rule only slightly: paid Gemini 3.5 Flash-Lite audio costs **$0.30 per 1M tokens, about $3.5/month at full load**, and ends the training use ([Gemini pricing](https://aistudio.google.com/docs/pricing)). If the owner holds to free, signage must say that audio is processed by a third-party AI service.

**DPDP Act.** The DPDP Rules were notified in November 2025. Notice, security, breach-reporting and erasure obligations apply from about **13 May 2027** ([SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/); [Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/)). After that date:

- Rule 3 requires a plain-language notice that states the purpose and gives a contact.
- Rule 6 requires encryption, access control and logging.
- Rule 8 requires deleting data once its purpose is served, while keeping processing logs for at least a year.
- Penalties reach up to ₹250 crore for security failures.

A recorded, identifiable voice is very likely personal data, but no guidance specific to shop audio exists. Practical steps:

- Put up counter signage in Hindi, Marathi and English from day one, with a QR code to a one-page notice.
- Skip recording for any customer who objects; the manual bill path is always one tap away.
- Tell staff in writing.
- Keep transcripts free of names and phone numbers.

The 10-day `AUDIO_RETENTION_DAYS` is defensible for resolving bill disputes and for building the evaluation set. But Rule 8's minimisation logic points shorter. Plan to cut it to 1–3 days once the gold set is collected, ahead of May 2027.

The pilot runs in five phases:

| Phase | Activities | Exit criterion |
|---|---|---|
| Days 1–5: setup | Clean and import the catalog. Seed aliases and keywords. Put up signage. Record 30–50 real conversations (with consent) and hand-label each final bill as a frozen gold set. | Gold set exists |
| Days 6–8: bake-off | Run the gold set through (a) Gemini Flash-Lite single-call, (b) Groq Whisper + gpt-oss shortlist, and (c) Sarvam saaras:v4 codemix using the ₹100 credit. Score item precision, recall and F1, quantity accuracy, and latency. | Pick a primary; confirm Marathi quality |
| Weeks 2–3: shadow | Staff record and review every bill while still writing paper bills. Log `match_log`. | Median Stop-to-list time under 10 s (Udyog claims about 8 s ([Udyog](https://udyogbook.in/blog/kirana-store-billing-software-india))); abandon rate falling |
| Week 4: live | Voice bills become the record and stock moves. Run weekly cycle counts on the top 20% of items. | Correction rate per bill trending down; alias hit rate rising |
| Ongoing | Re-run the gold set whenever a model, prompt or provider changes. Free models get deprecated, as Gemini 2.5 and Sarvam-M were in 2026. | No regression |

The numeric go/no-go targets are proposals, not published benchmarks. No public item-extraction benchmark exists for Indian retail conversations. Use the zero-touch bill rate, item recall and the abandon rate as headline metrics, and set thresholds after the bake-off.

## Conclusion

The free AI tiers are not the bottleneck: at this shop's volume every quota sits under half its limit. The constraints are policy and data quality. Vercel's commercial-use rule and Google's free-tier training clause are where "free" really breaks, and each costs only $3.5–$20 a month to fix. Plan around them deliberately. The single biggest lever on accuracy is a clean catalog plus alias memory, not the choice of ASR engine. The two leading engines are within a WER point of each other, and both stumble on the part names and codes that matter.

Two features have no equivalent in any Indian billing app found: recording the whole conversation, and the lost-sales log that comes free with it. That log turns every "nahi hai" into a reorder signal, which may make it more valuable to the owner than faster billing.
