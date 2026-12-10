# Free speech-to-text for Hindi / Marathi / English / code-mixed audio in a noisy two-wheeler spare-parts shop (as of Dec 2026)

Research date: 2026-12-10. Free tiers change often. Several figures below come from third-party blogs because Google no longer publishes a fixed limits table. Each is flagged where that applies. Re-check the consoles (AI Studio rate-limit view, Groq `/settings/limits`, Sarvam dashboard) before building.

Load assumed throughout: 50–100 recordings/day × 1–2 min, so 50–200 audio-min/day (3,000–12,000 audio-s/day), or up to about 6,000 min/month.

## Which services handle Hindi, Marathi, English and code-mixed speech well?

### Takeaway
Sarvam Saaras (v3/v4) and Gemini Flash-class models are the two strongest options for Hindi and Hinglish. They are statistically close in the independent tests found, and Sarvam may be slightly ahead on Marathi. Whisper (OpenAI/Groq) is clearly weaker on conversational Indic audio. IndicConformer is the best fully open, self-hostable option for Hindi and Marathi.

### Cited Findings
**Sarvam AI (Saaras)**
- Current models: `saaras:v4` (default, recommended) and `saaras:v3` (legacy). Modes: `transcribe`, `translate` (Indic to English), `verbatim`, `translit` (Roman output) and `codemix` (English words in Latin script, Indic words in native script) — [Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)
- Supports `hi-IN`, `mr-IN`, `en-IN` and `unknown` (auto-detect, which returns `language_probability`) plus about 20 other Indic languages — [Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)
- The `/speech-to-text` endpoint default moved from `saarika:v2.5` to `saaras:v3`. Saarika v2.5 remains as a legacy model, and `saaras:v4` was added later — [Sarvam changelog (search snippet)](https://docs.sarvam.ai/changelog.md)
- Word-level timestamps for Saaras v4 were added on 26 Nov 2026 — [Sarvam changelog](https://docs.sarvam.ai/changelog.md)

**Google Gemini (AI Studio / Gemini API)**
- Gemini models accept audio and can be prompted to produce a transcript, language detection, translation, diarization and structured JSON output — [Gemini audio docs](https://aistudio.google.com/docs/audio)
- Google also lists dedicated "Gemini 3.5 Transcribe" and "Gemini 3.5 Transcribe Live" models on the pricing page — [Gemini pricing](https://aistudio.google.com/docs/pricing). The audio docs mention `gemini-3.5-transcribe` only in a CLI example and do not list its languages — [Gemini audio docs](https://aistudio.google.com/docs/audio)

**AI4Bharat IndicConformer (open source)**
- IndicConformer is MIT-licensed. The 600M multilingual model covers all 22 scheduled Indian languages, and there are per-language checkpoints for Hindi and Marathi — [AI4Bharat GitHub](https://github.com/AI4Bharat/IndicConformerASR); [AIKosh](https://aikosh.indiaai.gov.in/home/models/details/aibharat_indicconformer_600m_multi.html)
- It is a Conformer hybrid CTC + RNNT model. The Hugging Face repo is gated: you must log in and accept its conditions before downloading — [HF model card](https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual); [community CoreML port](https://huggingface.co/phequals/indic-conformer-600m-multilingual-coreml-rnnt)

**SraVaani 1.0 (2026 paper)**
- A FastConformer ASR model for 65 Indian languages and dialects, fine-tuned on 31,263 hours of labeled data. The abstract does not confirm a weights release or license — [arXiv 2608.08235](https://arxiv.org/abs/2608.08235)

**Whisper (OpenAI weights / Groq)**
- Groq hosts `whisper-large-v3` and `whisper-large-v3-turbo` — [Groq rate limits](https://console.groq.com/docs/rate-limits)
- In an independent benchmark, OpenAI `whisper-1` was "usable on read speech (FLEURS)" but "close to unusable" on held-out conversational Hindi/Hinglish: 0.783 WER on the public split and 0.476 on the held-out split — [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)

### Inferences
- For Marathi plus code-mixing, Sarvam is the most purpose-built option. It has an explicit `codemix` mode and an `mr-IN` code. Gemini is the most flexible: one call can transcribe and extract.
- The benchmark tested OpenAI's hosted whisper-1, not Groq's large-v3/turbo. Large-v3 may do somewhat better, but it is the same Whisper family, so the weak conversational result probably still applies. Treat Groq Whisper as a fallback for Hindi/English, not a primary for Marathi. No Marathi-specific Whisper WER source was found.

### Gaps
- No reliable source was found on Bhashini (Govt of India) API access, free quotas or onboarding in 2026.
- No 2026 source was found for Android Chrome's Web Speech API covering Marathi or code-mix quality, or whether it can process an uploaded file. As far as I know it only handles live microphone input and is not designed for server-side transcription, but this is not verified here.
- No verified 2026 sources were found on Hindi or Marathi quality for Google Cloud Chirp, Azure, Deepgram, AssemblyAI or ElevenLabs Scribe.

## Exact free-tier limits, card requirements, data/privacy, file limits, formats, latency

### Takeaway
Only two options cover the full load (about 100 × 2 min/day) for free, indefinitely: Groq Whisper (28,800 audio-s/day) and Gemini Flash-Lite (about 500 requests/day, a third-party reading). Both free tiers allow the provider to use the data. Gemini's free tier explicitly uses content to improve Google products. Sarvam's free offer is a small one-time credit, and Sarvam is cheap but paid after that.

### Cited Findings
**Sarvam AI**
- New verified users get ₹100 of free credits. Credits work across all APIs and never expire — [Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing). Older pages still advertise ₹1,000. The changelog snippet says it was reduced to ₹100 — [search result summary of Sarvam changelog/pricing](https://docs.sarvam.ai/changelog.md)
- STT costs ₹0.49/min pay-as-you-go (₹0.45 Pro, ₹0.41 Growth, ₹0.38 Business), billed per second. STT with diarization (batch only) costs ₹0.59/min — [Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing)
- Pricing conflict: the landing page quotes ₹1.5/min, and a search snippet showed "₹30/hour" — [sarvam.ai/speech-to-text](https://www.sarvam.ai/speech-to-text). The docs pricing page (₹0.49/min) is the most specific source.
- Rate limits (pay-as-you-go): REST 150 req/min, streaming 150 req/min, batch 20 req/min — [Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing)
- Formats: WAV, MP3, AAC, AIFF, OGG, OPUS, FLAC, MP4/M4A, AMR, WMA, **WebM** and PCM, with codec auto-detection. 16 kHz is optimal — [Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)
- The REST endpoint is meant for audio "under 30 seconds", and longer audio should use the Batch API — [Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe). An independent benchmark found Sarvam's real-time endpoint **rejects clips over 30 s** — [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)
- Latency: Saaras v4 had the fastest median of the 7 engines tested, 0.6 s per clip — [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)
- The pricing page does not mention a credit card requirement — [Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing)

**Google Gemini API (AI Studio)**
- Free tier ("Free of charge") is available for Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, 3.1 Flash-Lite, 3 Flash Preview, 2.5 Flash-Lite, Gemini 3.5 Transcribe and 3.5 Transcribe Live. For all of them, "Used to improve our products" is **Yes** on the free tier — [Gemini pricing](https://aistudio.google.com/docs/pricing)
- Paid audio input (reference): 3.5 Flash-Lite $0.30/1M tokens; 3.1 Flash-Lite $0.50/1M (audio); 3 Flash Preview $1.00/1M (audio); 3.6/3.8 Flash $0.75/1M through 31 Dec 2026, then $1.50/1M from 1 Jan 2027; Gemini 3.5 Transcribe "$2.00 or $0.003/min"; Transcribe Live "$3.50 or $0.005/min" — [Gemini pricing](https://aistudio.google.com/docs/pricing)
- Free-tier limits observed in AI Studio on 21 Oct 2026 (third-party; Google no longer publishes a table) — [imisofts](https://imisofts.com/blog/gemini-api-free-tier-limits/):
  - Gemini 3.8/3.6/3/2.5 Flash: **5 RPM, 20 RPD**, 250k TPM
  - Gemini 3.5/3.1 Flash-Lite: **15 RPM, 500 RPD**, 250k TPM
  - 2.5 Flash-Lite: 10 RPM, 20 RPD
  - Pro models: 0 (not free)
  - Limits apply per project, not per key, and reset at midnight Pacific time.
  - Older 2025 posts citing about 1,500 RPD for Flash are outdated — [aifreeapi](https://www.aifreeapi.com/en/posts/gemini-api-rate-limits-per-tier); [tokenmix](https://tokenmix.ai/blog/gemini-api-free-tier-limits)
- Free-tier quotas for the Transcribe models were not found.
- Tier 1 requires a billing account plus at least a $5 prepaid top-up. Paid-tier content is not used for training — [imisofts](https://imisofts.com/blog/gemini-api-free-tier-limits/); [Gemini pricing](https://aistudio.google.com/docs/pricing)
- Audio is metered at 32 tokens per second (1,920 tokens/min). Up to 9.5 h of audio per prompt. Inline requests are capped at 20 MB in total, and the Files API is for larger files. **WebM (`audio/webm`) and Opus are supported** — [Gemini audio docs](https://aistudio.google.com/docs/audio)

**Groq (Whisper large-v3 / large-v3-turbo)**
- Base limits for both models: **20 RPM, 2,000 RPD, 7,200 audio-s/hour, 28,800 audio-s/day** (8 h/day). Rate limits apply per organization — [Groq rate limits](https://console.groq.com/docs/rate-limits)
- Caveat: the official page labels these "base limits for the Developer plan". Third-party sources attribute the same numbers to the Free plan — [dev.to](https://dev.to/build996/free-whisper-api-groq-deepgram-assemblyai-compared-562m); [free-llm.com](https://free-llm.com/models/groq-cloud/whisper-large-v3-turbo)
- Free tier with no credit card — [Groq community forum](https://community.groq.com/t/is-there-a-free-tier-and-what-are-its-limits/790)
- Free tier accepts files up to 25 MB, and the `prompt` field is limited to 224 tokens — [Groq STT docs](https://console.groq.com/docs/speech-to-text)
- Minimum billing of 10 s per request — [search summary of Groq docs](https://console.groq.com/docs/rate-limits)
- Zero Data Retention can be enabled in Data Controls. Otherwise logs are kept up to 30 days (third-party summary) — [Groq your-data](https://console.groq.com/docs/your-data)

**ElevenLabs Scribe**
- The free plan includes "4.5 hours of Scribe batch, and 2.5 hours of realtime" (270 / 150 min). Paid batch is listed at $0.20/h and realtime at $0.22/h — [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
- Third-party sources disagree on the free allowance (10 h/month, 12 min/month) — [search summary](https://bookmarksfor.dev/ai/free-text-to-speech-and-transcription-apis)
- Monthly reset, commercial use and training terms are not stated on the pricing page.

**Deepgram / AssemblyAI** (third-party, unverified)
- Deepgram: $200 one-time credit that doesn't expire — [AssemblyAI blog](https://www.assemblyai.com/blog/the-top-free-speech-to-text-apis-and-open-source-engines); [dev.to](https://dev.to/build996/free-whisper-api-groq-deepgram-assemblyai-compared-562m)
- AssemblyAI: $50 free credits with no card, about 333 h of Universal-2 per its own blog — [AssemblyAI blog](https://www.assemblyai.com/blog/speech-to-text-api-pricing)

**Self-hosted**
- IndicConformer (MIT) and Whisper weights are free to run, but need your own CPU/GPU server — [AI4Bharat GitHub](https://github.com/AI4Bharat/IndicConformerASR)

### Inferences
- At 100 × 2 min = 12,000 audio-s/day, Groq uses about 42% of the 28,800 audio-s/day limit and about 5% of the 2,000 RPD limit. Its hourly cap of 7,200 s is only at risk if more than about 60 minutes of audio arrive in one hour.
- Gemini Flash-Lite's 500 RPD covers 100 recordings/day even with a separate extraction call each (200 requests). Token use is about 3,840 tokens per 2-minute clip, well under 250k TPM.
- Gemini full Flash (20 RPD) is **not** enough for the primary path on the free tier.
- Sarvam's ₹100 buys about 204 minutes at ₹0.49/min, which is roughly 1–4 days of load. Sarvam is therefore not a sustainable free option.
- Paid Sarvam at 6,000 min/month would cost about ₹2,940/month.
- Paid Gemini 3.5 Flash-Lite would cost about 11.5M audio tokens × $0.30/1M ≈ $3.5/month, plus output tokens. Gemini 3.5 Transcribe would cost 6,000 × $0.003 ≈ $18/month. This paid Gemini fallback is very cheap.
- ElevenLabs' 270 free minutes and the one-time Deepgram and AssemblyAI credits are only good for testing or emergency fallback.
- Privacy: customer voice recordings sent on the Gemini free tier may be used to improve Google products, and Groq retains logs unless ZDR is enabled. The shop should tell customers, or move to paid Gemini (no training) if that matters.

### Gaps
- Official current Gemini free-tier RPD per model (Google now shows limits only in the AI Studio UI). Free quotas for Gemini 3.5 Transcribe.
- Whether Groq's free plan uses exactly the "Developer plan" base limits (page wording is ambiguous).
- Sarvam data-use and training policy for API audio, and whether signup needs a card or KYC. Neither was found.
- Google Cloud STT (Chirp) and Azure free minutes for 2026. Only unreliable third-party figures were found, so none are reported.

## Accuracy evidence (WER) on Hindi, Marathi, code-mixed and noisy speech

### Takeaway
Independent 2026 evidence shows Saaras v4 at about 26% WER and Gemini 3.5 Flash at about 27% on a mixed public Indic set (including MUCS Hindi-English code-mix and Gramvaani telephony). On Marathi, Saaras v3 (20.4%) slightly beat Gemini 3 Flash (21.9%). Whisper is far behind. No benchmark covers shop-floor noise specifically.

### Cited Findings
**logatra benchmark (independent, author's product uses Sarvam — conflict of interest disclosed)** — [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)
- Public split (FLEURS 12 Indic languages including Hindi and Marathi, Gramvaani Hindi telephony, MUCS 2021 Hindi-English code-mixed), strict WER: Saaras v4 0.261, Gemini 3.5 Flash 0.265, Saaras v3 0.323, Saarika v2.5 0.373, gpt-audio 0.535, whisper-1 0.783
- Held-out conversational Hindi/Hinglish YouTube audio (about 48 min, silver references): Gemini 0.222 (inflated, because it helped create the references), Saaras v3 0.228, Saaras v4 0.258, whisper-1 0.476
- Script-agnostic WER on held-out: v4 23.8% vs v3 21.0%

**SraVaani 1.0 paper** (as summarized in search results; not verified in the abstract page)
- Average across 7 datasets: Marathi — Gemini 3 Flash 21.9% vs Saaras v3 20.4%; Hindi — both 14.5% — [arXiv 2608.08235 (via search summary)](https://arxiv.org/pdf/2608.08235)

**Other evidence**
- A practitioner "helpline" benchmark reports Saaras v4 had the lowest WER in 11 of 13 languages, with macro WER 0.149 vs about 0.21 for Gemini — [sarvam-field-test](https://github.com/shivanathd/sarvam-field-test)
- Sarvam's own claim: Saaras v3 reduced IndicVoices WER from about 22% to about 19%. This is vendor-reported — [remio summary](https://www.remio.ai/post/sarvam-ai-saaras-v4-raises-the-bar-for-indic-speech-but-benchmarks-are-only-the); [mindcat](https://mindcat.ai/blog/sarvam-saaras-v4-speech-to-text)

### Inferences
- Sarvam and Gemini are effectively tied for Hindi and Hinglish. The difference between them is smaller than the variance between datasets.
- Gramvaani telephony is the closest proxy for noisy, low-quality audio, and both did reasonably on that mix.
- Real accuracy in the shop should be validated with 20–30 recorded shop clips before committing to one service.

### Gaps
- No noise-specific (shop, traffic) WER results.
- No Marathi-English code-mix benchmark.
- No independent IndicConformer vs Saaras/Gemini numbers for 2026.
- No Groq whisper-large-v3 Marathi WER.
- The Vistaar benchmark was not re-checked for 2026.

## Vocabulary boosting / prompting for brand and part names

### Takeaway
All three main candidates accept a vocabulary hint. Gemini is the most powerful because the hint is a full prompt (a catalog list plus instructions). Sarvam v4 supports up to 50 keyterms. Whisper on Groq takes a 224-token prompt.

### Cited Findings
- Sarvam: `keyterms` accepts up to 50 terms of up to 64 characters each, as a JSON array. It works only with `saaras:v4` and biases recognition without guaranteeing the terms appear. There is no free-text prompt, and the older `keyterm`/`hotwords` fields are deprecated — [Sarvam STT docs](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe)
- Groq Whisper: `prompt` field limited to 224 tokens — [Groq STT docs](https://console.groq.com/docs/speech-to-text)
- Gemini: the transcript is requested via a natural-language prompt, and structured JSON output is supported — [Gemini audio docs](https://aistudio.google.com/docs/audio)

### Inferences
- Suggested keyterm list for Sarvam (≤50): Hero, Honda, Bajaj, TVS, Lumax, Minda, MRF, Splendor, Activa, Pulsar, "wheel bearing", "petrol pipe", "clutch cable", "head light assembly" and similar.
- For Gemini, include the shop's full parts/brand catalog in the prompt. 1–2k text tokens is cheap relative to limits.
- Whisper prompts written in Devanagari script also nudge the output script.

### Gaps
- No measured benefit (WER delta) of keyterms or prompts on Indic audio was found.

## Single multimodal call (Gemini audio-in) vs separate STT + LLM

### Takeaway
Gemini can transcribe and return structured JSON (the parts list) in a single call, and it supports webm input directly. That makes it the simplest free design. Separate STT + LLM gives an auditable transcript and lets you choose the best Indic STT engine, but it costs two calls.

### Cited Findings
- Gemini can be prompted for transcript, language detection and translation, with structured JSON output via `response_format`, in one request — [Gemini audio docs](https://aistudio.google.com/docs/audio)
- Gemini 3.5 Flash is near-parity with Saaras v4 on Indic WER — [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)

### Inferences
- Use one Gemini Flash-Lite call returning JSON `{transcript, language, items:[{brand, part, qty, vehicle_model}]}`. Asking for the transcript inside the JSON keeps it auditable.
- The risk is that the model can "hallucinate" catalog items it was primed with. Mitigations: require evidence spans or a verbatim transcript field, and fuzzy-match items against the catalog on the server.
- Separate STT + LLM is better if you want Sarvam's Marathi/codemix accuracy or need to stay within Gemini RPD limits.

### Gaps
- No head-to-head study of one-call vs two-step extraction accuracy on Indic audio was found.

## Sustainability at 50–100 recordings/day, and best primary + fallback combo

### Takeaway
Recommended setup:
- **Primary (free):** Gemini 3.5/3.1 Flash-Lite, one call with audio plus catalog prompt, returning a JSON transcript and items. It has about 500 RPD on the free tier.
- **Fallback (free):** Groq whisper-large-v3 (28,800 audio-s/day) for the transcript, followed by a text LLM for extraction.
- **Accuracy upgrade (paid, cheap):** Sarvam saaras:v4 `codemix` with keyterms, at about ₹0.49/min, especially if Marathi quality disappoints.

### Cited Findings
- Gemini Flash-Lite free tier: 15 RPM, 500 RPD (third-party reading, Oct 2026) — [imisofts](https://imisofts.com/blog/gemini-api-free-tier-limits/)
- Groq: 2,000 RPD and 28,800 audio-s/day — [Groq rate limits](https://console.groq.com/docs/rate-limits)
- Sarvam: ₹100 one-time free credit, then ₹0.49/min. The REST endpoint is limited to 30 s clips, so longer audio needs Batch or chunking — [Sarvam pricing](https://docs.sarvam.ai/api-reference-docs/getting-started/pricing); [logatra-benchmark](https://github.com/Nemukai/logatra-benchmark)
- Gemini free-tier data is used to improve products, and paid-tier data is not — [Gemini pricing](https://aistudio.google.com/docs/pricing)

### Inferences
- Both free tiers cover 100 × 2-min recordings/day with headroom. Gemini Flash-Lite is at 20–40% of RPD and Groq at about 42% of daily audio seconds.
- The risks are Google silently cutting free quotas (as happened to Flash: 1,500 RPD → 20 RPD between 2025 and 2026), free-tier data use, and per-project limits.
- Keep a configurable provider chain and log 429 errors.
- Sarvam REST clips over 30 s must be split server-side (for example with ffmpeg into ≤30 s segments) or sent to the Batch API (asynchronous, slower).
- If going paid, Gemini 3.5 Flash-Lite at about $3.5/month is the cheapest robust choice and removes the training-data concern.
- Self-hosting IndicConformer is free but needs a server. It is only worth it if privacy or quota independence matters.

### Gaps
- No guarantee of free-tier persistence from any vendor.
- No verified Bhashini free API path.
- No shop-noise field data. A local pilot is recommended.
