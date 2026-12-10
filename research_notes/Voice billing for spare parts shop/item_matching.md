# Item matching: code-mixed Hindi/Marathi/English shop transcript to catalog rows (free tools, as of Dec 2026)

Scope note: research run on 2026-12-10. The model landscape in Dec 2026 differs a lot from 2025. Gemini 2.5 models are closed to new keys. Current names include Gemini 3.x Flash/Flash-Lite, Gemini 4, Qwen 3.8 27B and gpt-oss. Sarvam-M is deprecated. Several provider pages no longer publish free-tier numbers. Each number below carries its source, and conflicts are flagged.

Local catalog profile (from E:/shop/items.csv, computed by me, no external source): 389 rows. Brand spelling varies for the same brand: "HONDA" 113, "Honda" 41, "Hero" 48 vs "hero" 4, "Gulf" / "Gulf pride" / "Gulf Multi", "Tvs" / "Tvs Tyre". Description tokens include abbreviations and misspellings: IGN (ignition), TL/TT (tubeless/tube-type), NGP, ASSM, ACC, RR (regulator-rectifier), BREAK (for BRAKE, 12 times vs BRAKE 4 times), LINNER, PAIDEL, RUBER. In some rows car_model holds the brand ("hero"). Multi-model cells look like "activa 110het , 3G" and "PULSAR/DIS". 3 part numbers and 5 models are blank. A compact "id|brand|model|description" dump of all 389 rows is 11,681 characters.

## 1. Best free LLMs for structured JSON extraction (Hindi/Marathi/English), limits, schema support, context

### Takeaway
As of Dec 2026, the most usable free options are Groq's free plan (gpt-oss-120b/20b and Qwen 3.8 27B, with strict JSON-schema mode, but only about 8K TPM and 1K RPD) and Gemini Flash-Lite on the AI Studio free tier (about 15 RPM / 500 RPD as measured by third parties; Flash is only about 20 RPD). OpenRouter `:free` models (Gemma 4 and Nemotron) are a fallback at 50 RPD without credits. Cerebras, Sarvam and Mistral are not truly free or come with caveats. A shop that bills a few dozen to a few hundred times a day fits within Gemini Flash-Lite or Groq. For an 8K-TPM provider, retrieving a shortlist first (section 2) is required, not optional.

### Cited Findings
**Google Gemini (AI Studio free tier)**
- Google's rate-limit docs now redirect to aistudio.google.com/docs/rate-limits. The page lists no free-tier numbers for Flash, Flash-Lite or embedding models and says to check the AI Studio rate-limit page per project. Limits apply per project, not per API key. RPD resets at midnight Pacific. Preview models get tighter limits. — [Google AI Studio rate limits](https://aistudio.google.com/docs/rate-limits)
- A third-party measurement read the limits from the `quotaValue` field of 429 errors on a fresh no-billing project (2026-09-02). Results: gemini-3.7/3.6/3.5-flash and 3-flash-preview at 5 RPM / 20 RPD; gemini-3.5-flash-lite and 3.1-flash-lite at 15 RPM / 500 RPD; gemini-embedding-2 at 100 RPM / 1000 RPD. gemini-2.5-pro/flash/flash-lite return 404 for new keys. TPM was not reported. — [aiplug.work: Gemini free tier measured](https://aiplug.work/en/blog/gemini-free-tier-limits)
- Other articles still quote 1,500 RPD / 15 RPM. Those figures mostly describe Gemini 2.5 and are likely outdated (FLAG: older info). — [search summary incl. imisofts](https://imisofts.com/blog/gemini-api-free-tier-limits/); [aifreeapi](https://www.aifreeapi.com/en/posts/google-gemini-api-free-tier)
- The Gemini structured-output docs support JSON Schema types string/number/integer/boolean/object/array/null, plus `enum`, `required`, `anyOf`, `additionalProperties`, `format`, `prefixItems`, `minItems`/`maxItems`, `minimum`/`maximum` and recursive `$ref`. `minLength`, `maxLength`, `uniqueItems` and `contains` are NOT enforced, so validate those in your app. The page also mentions "Gemini Decision 1" (Decisions API) for single-select choices and probabilities. — [Gemini structured output](https://aistudio.google.com/docs/structured-output)
- "Gemini Decision 1" is listed with free-tier limits of 200 RPM / 50,000 TPM / 10,000 RPD. — [Google AI Studio rate limits](https://aistudio.google.com/docs/rate-limits)
- Gemini API free-tier prompts may be used by Google to improve products. I did not verify this in this session (see Gaps).

**Groq (free plan)**
- Limits page table: openai/gpt-oss-120b, openai/gpt-oss-20b and qwen/qwen3.8-27b each at 30 RPM, 1K RPD, 8K TPM, 200K TPD. whisper-large-v3(-turbo) at 20 RPM, 2K RPD, 7.2K audio-seconds/hour, 28.8K audio-seconds/day. CAVEAT: the page text says the table shows "base limits for the Developer plan" while placing it under Free/Developer tabs, and directs users to /settings/limits for exact free numbers. No Llama chat models or Kimi are listed now. — [Groq rate limits](https://console.groq.com/docs/rate-limits)
- Groq structured outputs: strict mode (`strict: true`, constrained decoding) works on gpt-oss-20b, gpt-oss-120b, qwen3.8-27b and muse-spark-open. Other models get only JSON Object mode. Strict mode requires every property in `required` and `additionalProperties: false`; optional fields become nullable unions. Structured outputs do not support streaming or tool use. Best-effort mode can return 400 errors or invalid JSON, so retry. — [Groq structured outputs](https://console.groq.com/docs/structured-outputs)

**OpenRouter (`:free` models)**
- Free models allow 20 RPM. The daily cap is 50 RPD if you bought fewer than 10 credits lifetime, or 1,000 RPD with at least 10 credits (a one-time purchase of about $10). — [OpenRouter limits](https://openrouter.ai/docs/api/reference/limits)
- Free models listed in Dec 2026 include Google Gemma 4 31B and Gemma 4 26B A4B (262K context), NVIDIA Nemotron 3 Ultra / 3.5 Super VL / 3.5 Lightning (1M context), Meta Muse Ember 1.1 (1M), and free Nemotron 3.5 Embed 1B/8B embeddings plus Rerank 8B. No free Llama, Qwen, gpt-oss, DeepSeek or Mistral models were listed. — [OpenRouter free models](https://openrouter.ai/models?max_price=0)

**Cerebras**
- No permanent free tier. The Free Trial is $5 of credits that expire 30 days after grant and requires a verified payment method. Trial limits: gpt-oss-120b at 5 RPM, 30K uncached TPM, 90K total TPM, 1M TPH/TPD; qwen-3.8-27b at 300 RPM, 150K uncached TPM, 750K total TPM (temporarily raised). — [Cerebras rate limits](https://inference-docs.cerebras.ai/support/rate-limits). Some aggregator sites claim a free 14,400 RPD, which contradicts the official docs. — [search summary](https://www.mintlify.com/cheahjs/free-llm-api-resources/providers/free/cerebras)

**Sarvam (Indian-language models)**
- No chat model is free. sarvam-105b costs ₹10 input / ₹0.25 cached / ₹25 output per 1M tokens (introductory price through end of 2026). New verified users get ₹100 in free credits that never expire, down from ₹1,000 (May 2026 changelog). Sarvam-M is deprecated. The Transliteration API costs ₹2 per 1,000 characters. EmbeddingGemma 2 costs ₹2 per 1M tokens. — [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing.md); [Sarvam changelog 2026-05-01](https://docs.sarvam.ai/changelog/2026/5/1)
- Sarvam's chat rate limits: Starter 60 req/min, with sarvam-105b at 40 req/min. 429 means rate limited and 402 means credits exhausted. — [Sarvam rate limits](https://docs.sarvam.ai/api/getting-started/ratelimits)
- Older sarvam.ai/api-pricing pages describe Sarvam-M as free and show different prices (FLAG: outdated). — [sarvam api-pricing](https://www.sarvam.ai/api-pricing)

**Mistral**
- The official help center gives free-tier (Experiment plan) limits of 1 request/second, 500,000 tokens/min and 1 billion tokens/month. Experiment-plan requests may be used to train Mistral's models. — [Mistral help: free tier limits](https://help.mistral.ai/en/articles/225174-what-are-the-limits-of-the-free-tier); [Mistral Experiment plan](https://help.mistral.ai/en/articles/450104-how-can-i-try-the-api-for-free-with-the-experiment-plan)

### Inferences
- Primary: Gemini Flash-Lite (3.5 or 3.1) with `responseSchema`. 500 RPD covers about 500 bills a day at one LLM call per bill. Fallback: Groq gpt-oss-120b or qwen3.8-27b in strict mode (1K RPD, but 8K TPM caps the prompt at about 6K tokens, so a shortlist is needed). Tertiary: an OpenRouter Gemma 4 31B `:free` model. Use an OpenAI-compatible client and switch providers on 429.
- Mistral's free tier has the most generous token budget, but requests may be used for training. Shop conversations include customer chatter, so this is a privacy consideration. The same applies to Gemini's free tier (unverified here).
- Sarvam's ₹100 credit at ₹10/₹25 per 1M tokens buys roughly a few thousand short extractions. Treat it as a quality comparison for heavy Marathi, not the main engine.
- I did not find a published benchmark of these specific free models on code-mixed Hindi/Marathi product extraction. Choose by testing 30–50 real shop transcripts (see section 5 metrics).
- Keep the JSON schema simple: no deep `anyOf` unions, which Google warns add complexity. Groq strict mode also needs nullable fields rather than optional ones.

### Gaps
- Gemini Flash-Lite free-tier TPM and context window as of Dec 2026: no official number found. Google no longer publishes them, and the project's AI Studio rate-limit page is the authority.
- The exact Groq free-plan numbers (vs Developer) are ambiguous on the official page.
- Whether Gemini's free-tier data is used for training (Dec 2026 terms) was not verified in this session.
- No head-to-head accuracy data for Hindi/Marathi code-mixed extraction among these models.

## 2. Architecture: whole catalog in prompt vs retrieve shortlist then LLM picks IDs

### Takeaway
Use a two-stage approach. (1) An LLM pass extracts mentions from the transcript as a list of {heard_text, normalized_english_name, brand, bike_model, qty, status}. (2) For each mention, run a hybrid search (trigram plus full-text plus optional embeddings, fused with RRF) to get the top 10–20 rows. (3) A second LLM call, or a deterministic rule when the top score is decisive, picks item_id from those candidates. Whole-catalog-in-prompt works at 400 items on Gemini (about 3–4K tokens), but it breaks at 5,000 items (about 40–50K+ tokens per call) and on Groq's 8K TPM.

### Cited Findings
- Supabase's documented hybrid search runs keyword full-text search (tsvector, `websearch_to_tsquery`, `ts_rank_cd`, GIN index) and vector search (pgvector HNSW), then merges them with Reciprocal Rank Fusion. The `hybrid_search(query_text, query_embedding, match_count, full_text_weight=1, semantic_weight=1, rrf_k=50)` function caps each sub-query at `least(match_count,30)*2` candidates. — [Supabase hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)
- pg_trgm: `similarity()` and `word_similarity()` (best match of query trigrams against any contiguous extent of the target, useful when "petrol pipe" is part of "PETROL PIPE HERO SPLENDOR"), and `strict_word_similarity()`. Default thresholds: `%` 0.3, `<%` 0.6, `<<%` 0.5. GIN or GiST indexes; KNN `ORDER BY t <-> 'q' LIMIT 10` is efficient only with GiST. Non-alphanumeric characters are ignored, and comparison is case-insensitive by default. Docs say nothing about Devanagari, so test or transliterate to Latin first. — [PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)
- Free embedding options: gemini-embedding-2 free at 100 RPM / 1000 RPD (measured) — [aiplug.work](https://aiplug.work/en/blog/gemini-free-tier-limits). BAAI bge-m3 is MIT-licensed, 100+ languages, dense + sparse + multi-vector, up to 8192 tokens, and can be self-hosted — [bge-m3 model card](https://huggingface.co/BAAI/bge-m3). Free NVIDIA Nemotron 3.5 Embed 1B/8B and Rerank 8B are on OpenRouter — [OpenRouter free models](https://openrouter.ai/models?max_price=0).
- Peeters & Bizer: the best LLMs need no or only a few training examples to match fine-tuned PLMs on entity/product matching, but many LLMs are sensitive to prompt variations. Stating higher-level matching rules gives similar gains to in-context examples. — [Entity Matching using LLMs, arXiv:2310.11244](https://arxiv.org/abs/2310.11244v2); [Using ChatGPT for Entity Matching, arXiv:2305.03423](https://arxiv.org/html/2305.03423v2)

### Inferences (token math is my estimate; heuristic of ~3–4 chars/token for English and IDs, not from a cited source)
- At 389 rows, the compact "id|brand|model|desc" dump is 11,681 characters, roughly 3–4K tokens. Adding instructions, a 1–2K-token transcript and output gives about 6–8K tokens per call. That fits Gemini Flash-Lite and, just barely, Groq's 8K TPM (about one bill per minute). At 5,000 items it is roughly 150K characters, about 40–50K tokens per call: impossible on Groq free (8K TPM), heavy on the Gemini free tier, and needle-in-haystack accuracy drops with long lists. Shortlisting (20 candidates × about 5 mentions ≈ 100 rows ≈ 1–1.5K tokens) scales and stays inside every free tier.
- Shortlisting also limits hallucinated IDs. Constrain the output with a JSON-schema `enum` of the candidate IDs (Gemini supports `enum`; Groq strict mode supports schemas) so the model can only return IDs that exist.
- At this catalog size, embeddings are optional. Trigram + FTS + an alias table (section 5) will handle most brand/part lookups. Embeddings mainly help with paraphrases ("gaadi ki batti" to "HEAD LIGHT ASSM"). That gap can also be closed by having the stage-1 LLM output a normalized English part name, which costs nothing extra.
- Client-side alternative with no database: Fuse.js or MiniSearch (BM25) over 5,000 rows in the browser is instant. I did not fetch the Fuse.js docs in this session.
- Scoring: combine brand match (exact after normalization) + bike-model match + description similarity. If the customer named the brand, filter on it strictly. Otherwise return candidates grouped by brand so staff can pick.

### Gaps
- No published benchmark comparing whole-catalog prompting vs RAG shortlisting for small retail catalogs on free models. Validate on your own transcripts.
- Fuse.js and MiniSearch docs were not fetched in this session.

## 3. Transliteration, Hindi/Marathi number words, synonyms, abbreviations

### Takeaway
Normalize everything to lowercase Latin before searching. Transliterate Devanagari to Latin with indic-transliteration (rule-based, fast, free) or with AI4Bharat IndicXlit (neural, top-k candidates, MIT). Let the stage-1 LLM translate Hindi/Marathi words to English part names and quantities. Keep a small hand-made lexicon (number words, synonyms, abbreviations) as a deterministic backstop that also expands catalog text at import.

### Cited Findings
- `indic-transliteration` (Python, MIT, PyPI 1.6.7) converts between Devanagari and ITRANS, Harvard-Kyoto, IAST and other schemes, e.g. `transliterate("गच्छ", sanscript.DEVANAGARI, sanscript.HK)`. A JS port (sanscript.js / @indic-transliteration/sanscript) exists for browser use. — [indic_transliteration_py GitHub](https://github.com/indic-transliteration/indic_transliteration_py); [PyPI 1.6.7](https://www.pypi.org/project/indic-transliteration/1.6.7/); [sanscript npm README](https://app.unpkg.com/@indic-transliteration/sanscript@1.3.3/files/README.md)
- AI4Bharat `ai4bharat-transliteration` (IndicXlit) covers 21 Indic languages including hi and mr. Usage: `XlitEngine("hi", beam_width=10)` and `translit_word("...", topk=5)` give top-k Roman-to-Devanagari candidates. Version 1.1.x adds Indic-to-English (`src_script_type="indic"`); 1.0.0 did not. Models are MIT. Latest seen: 1.1.3, which may need `pip install --upgrade numpy`. — [PyPI ai4bharat-transliteration](https://pypi.org/project/ai4bharat-transliteration); [1.1.1](https://pypi.org/project/ai4bharat-transliteration/1.1.1)
- Sarvam offers a paid Transliteration API at ₹2 per 1,000 characters, payable from the ₹100 free credit. — [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing.md)

### Inferences
- Scheme-based transliteration (ITRANS/HK) gives "peTrola" style output, not how shopkeepers spell ("petrol"). For matching, apply a light "loose Latin" normalization after transliteration: drop schwa/terminal 'a', map aa→a, ee→i, oo→u, w→v, ph→f, z→j, remove doubled letters. Use the same function on catalog text and queries so trigram similarity works. IndicXlit's Indic-to-English mode gives more natural spellings but needs PyTorch, which is heavy for a small shop server.
- The simpler and better path is usually to instruct the stage-1 LLM to output `english_name` (e.g. "पेट्रोल की पाइप" → "petrol pipe") and keep `heard_text` verbatim for the alias table. Use the transliteration libraries only to normalize Devanagari text stored in aliases and in the Hindi-name column.
- Starter lexicon (my compilation, not sourced; verify with staff):
  - Numbers in Hindi: ek 1, do 2, teen 3, char 4, paanch 5, chhe 6, saat 7, aath 8, nau 9, das 10, darjan 12. In Marathi: ek 1, don 2, teen 3, chaar 4, paach 5, saha 6, saat 7, aath 8, nau 9, daha 10. Also "jodi"/"pair" = 2, "set". Ambiguity: "do" is also English, so accept it as a number only before a noun.
  - Synonyms: batti/light/lamp → light; gaadi/gadi = bike/vehicle (ignore); "headlight" = "HEAD LIGHT" = "HEAD LIGHT ASSM"; "petrol ki pipe" / "petrol nali" → PETROL PIPE; "break"/"brake"; tyre/tayar; "tube"; "chain set"/"chain kit"/"chain sprocket"; "silencer"; "accelerator wire" → "ACC CABLE"; "clutch wire" → "CLUTCH CABLE"; "plug" → "spark plug"; "meter" → "speedometer".
  - Abbreviations: ASSM/ASSY → assembly; ACC → accelerator; IGN → ignition; TL → tubeless; TT → tube type; RR → regulator rectifier; CDI; F/R → front/rear; LINNER → liner; RUBER → rubber; PAIDEL → pedal; BREAK → brake. NGP is unclear; ask staff.
- Bike model aliases: "Splendor"/"splender", "Passion Pro"/"PASS PRO", "Discover"/"DIS", "CB Shine"/"Shine", "Activa 3G". Brand aliases: "Hero Honda" → Hero (older bikes), "Bajaj" from "Pulsar".

### Gaps
- No tested data on IndicXlit quality for Devanagari-to-Latin on auto-part vocabulary.
- No authoritative source found for a Hindi/Marathi auto-parts slang dictionary. It must be built from shop corrections.

## 4. Ambiguity, candidates with confidence, and declined items

### Takeaway
Have the LLM output each mention with a `status` enum (requested / declined / price_inquiry_only / uncertain), a quantity, and the transcript evidence span. Then show staff the top 3 candidate rows per mention with a match score, pre-selecting only when the score clears a threshold. Do not rely on LLM self-reported confidence alone. Derive confidence from retrieval-score margin plus alias-table hits.

### Cited Findings
- Gemini structured output supports `enum` and `required`, so a status field can be constrained to fixed values. — [Gemini structured output](https://aistudio.google.com/docs/structured-output)
- Groq strict mode requires all fields to be required, with nullable types for optional values (e.g. `"qty": ["integer","null"]`). — [Groq structured outputs](https://console.groq.com/docs/structured-outputs)
- Google offers "Gemini Decision 1" (Decisions API) for yes/no probabilities and single-select choices. It could return a calibrated probability over the candidate list rather than a free-text confidence. Free tier: 200 RPM / 10,000 RPD. — [Gemini structured output](https://aistudio.google.com/docs/structured-output); [AI Studio rate limits](https://aistudio.google.com/docs/rate-limits). OpenRouter also lists free "decision" models (Perplexity Decider, LingDT Decision). — [OpenRouter free models](https://openrouter.ai/models?max_price=0)
- LLM matching is sensitive to prompt wording, so prompts should be fixed and tested. — [arXiv:2310.11244](https://arxiv.org/abs/2310.11244v2)

### Inferences
- Suggested stage-1 schema: `items: [{heard_text, english_name, brand|null, bike_model|null, qty|null, status: enum[requested, declined, price_only, uncertain], evidence: string}]`. Prompt rules: "an item mentioned and then rejected ('nahi chahiye', 'rehne do', 'nako', 'cancel', 'baad mein') is declined"; "price questions without commitment = price_only"; "the latest statement wins"; "ignore greetings and chatter". Show declined and price_only items greyed out so staff can re-add them with one tap.
- Confidence = f(top-1 hybrid score, gap to top-2, exact brand match, exact model match, alias hit). Auto-select if alias hit OR (score ≥ T and gap ≥ G); otherwise show the top 3. Tune T and G on logged corrections.
- When brand and model are missing ("petrol pipe" matches Hero, Bajaj, Honda and KSPL rows at different prices), show all variants grouped by brand rather than guessing. This is a business decision more than an AI one.

### Gaps
- I found no published case study of voice ordering for Indian auto-parts or kirana stores with measured accuracy.
- No source on calibrating LLM confidence for this task. The Decisions API documentation was not examined in depth.

## 5. Learning from corrections without fine-tuning, and measurement

### Takeaway
Store every staff correction as (heard_text normalized → item_id, plus brand/model context) in an alias table. Check it first, before fuzzy search (exact or trigram ≥ 0.6 on alias), and also add alias text to the item's search keywords. Retrieve the 3–5 most similar past corrections as few-shot examples for the LLM. Measure precision and recall of the AI line items against the final submitted bill, per bill and over time.

### Cited Findings
- Selecting in-context demonstrations by similarity (Jaccard) to the current pair improved LLM entity matching. Stating explicit matching rules had a similar positive effect. — [Using ChatGPT for Entity Matching, arXiv:2305.03423](https://arxiv.org/html/2305.03423v2)
- The best LLMs need no or only a few examples to reach fine-tuned performance on entity matching, so no fine-tuning is needed. — [arXiv:2310.11244](https://arxiv.org/abs/2310.11244v2)
- pg_trgm `word_similarity` / `%` operators with GIN/GiST indexes give fast fuzzy lookup over an alias table. — [PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)

### Inferences
- Tables: `item_alias(alias_norm, item_id, source[staff|import|llm], hits, last_used, created_by)` and `match_log(bill_id, heard_text, english_name, suggested_ids[], chosen_id, status_ai, status_final, latency, model)`. Create an alias only when staff replace or pick a non-top-1 suggestion, or add an item the AI missed with the heard phrase. Do not create one for every confirmation. Promote an alias to "auto-select" after N≥2 consistent uses. Demote an alias if it is later corrected away.
- Few-shot retrieval: take the 3–5 most similar logged phrases (trigram similarity on heard_text) together with their chosen items, and add them to the stage-2 prompt as "previously in this shop, 'X' meant item Y". This costs about 100–300 tokens.
- Metrics per bill: precision = AI lines that survive in the final bill (same item_id) / AI lines; recall = final lines that the AI proposed / final lines; F1. Also qty accuracy, declined-item false positives, top-1 and top-3 hit rate (was the chosen item in the shortlist?), and staff edit count/time. Track weekly. A rising alias hit rate should show recall improving.
- Keep a frozen test set of about 50 real transcripts with gold bills to re-run whenever the prompt, model or provider changes. Free-tier models get deprecated (as with Gemini 2.5 and Sarvam-M in 2026).

### Gaps
- No found papers specifically on human-in-the-loop alias learning for voice retail. The design above is inferred from the entity-matching literature and standard practice.

## 6. Data cleaning before import

### Takeaway
Before import, normalize brand case and variants into a `brand` table, split multi-model cells into a `fits_models` array, fix misspellings, expand abbreviations into a `search_text` column, and add `keywords_hi`/`aliases` columns (Latin and Devanagari). Store numbers as numerics. The original description stays untouched for printing on the bill.

### Cited Findings
- pg_trgm ignores non-alphanumeric characters and is case-insensitive by default, so punctuation and case noise matter less. Spelling variants (BREAK/BRAKE, LINNER/LINER) still reduce similarity. — [PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)
- Supabase hybrid search uses a generated `tsvector` column (`fts`) plus an `embedding` column on the same table. That pattern suits a generated `search_text` column. — [Supabase hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)

### Inferences (from profiling E:/shop/items.csv)
- CSV has padded whitespace in headers and cells: trim every field (`skipinitialspace` plus strip). Quoted multi-model cells ("activa 110het , 3G", "Shine, dream yuga") and slash forms ("PULSAR/DIS") should be split into `fits_models text[]`.
- Brand canonicalization: HONDA/Honda → Honda; Hero/hero → Hero; Tvs/"Tvs Tyre" → TVS (keep "tyre" as category); Gulf/"Gulf pride"/"Gulf Multi" → Gulf (variant in description); Jk → JK; Ngk → NGK. Rows where car_model = "hero" mean "fits Hero bikes (generic)", so set model to null and add a `generic=true` flag.
- Description: uppercase-normalize, fix spellings (BREAK→BRAKE, LINNER→LINER, RUBER→RUBBER, PAIDEL→PEDAL), and expand abbreviations into search_text (ASSM→assembly, ACC→accelerator, IGN→ignition, TL→tubeless, TT→tube type, RR→regulator rectifier, F/R→front/rear). Keep the original text in `description_raw`.
- Add a `category` (bearing, cable, light, tyre, oil, lock, chain kit, ...) and `keywords` (English synonyms + Hindi/Marathi Latin + Devanagari, e.g. "batti, बत्ती, light"). A one-time batch LLM pass can draft these for staff to review. Around 400–5000 rows in batches of 100 fits Flash-Lite's 500 RPD in one day.
- Prices: mrp/discount/final_price/c_price/m_price are numeric. m_price = 0 means unknown, so convert to null. Verify final_price = mrp × (1 − discount/100) and flag mismatches.
- Deduplicate near-identical rows (same brand+part_number) and keep `part_number` searchable. Staff may say part numbers, and many are Honda/Hero OEM codes like "17681KWA940S".

### Gaps
- Meanings of some shop abbreviations (NGP, SSPEC, Sam, Ask as brands) are unknown. Confirm with staff.
