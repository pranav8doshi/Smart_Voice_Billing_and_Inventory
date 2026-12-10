# Voice-to-bill for a noisy Indian auto spare-parts shop: existing products, workflow/UX, privacy, inventory metrics

Research date: 10 Dec 2026. Most product evidence is vendor pages or SEO comparison blogs (several on .pages.dev / .netlify.app / vercel.app hosts that look like auto-generated content). Treat feature claims as marketing until tested hands-on. Around 17 tool calls; some questions are only partly answered and are listed under Gaps.

## 1. Existing Indian products with voice billing / voice inventory

### Takeaway
As of Dec 2026, voice-to-invoice in Hindi/Hinglish is offered mainly by newer, voice-first apps (VoiceKhata, Udyog "Maya", Chat2Bill, Vyop, KhataBhai, BillZap). I found no source showing that the big incumbents (Vyapar, myBillBook, Khatabook) ship native voice billing. I found no auto-parts-specific billing software with voice input. All the voice apps I found use a **dictate-the-order** model (one spoken sentence or command, then a pre-filled invoice), not recording of the whole customer conversation.

### Cited Findings
- **VoiceKhata**: tap the mic and dictate the whole sale (customer, items, qty, payment). The app pre-fills the invoice for review before finishing. It claims 10 Indian languages (language menu shows English plus Hindi, Bengali, Punjabi, Marathi, Gujarati, Tamil, Telugu, Kannada, Malayalam) and mixed Hindi-English/code-switching. The "AI flags matches it isn't sure about". Features: GST invoices (HSN/SAC, CGST/SGST/IGST), per-item stock, WhatsApp/PDF/Bluetooth printing, supplier bill photo-to-purchase entry, khata. Free, no offline mode (recordings queue and upload when back online), servers in Mumbai. Play Store: 4.6 stars from 2,731 ratings, 100k+ downloads (page figures dated 8 Dec 2026). No accuracy figure of its own. — [VoiceKhata](https://voicekhata.com/); [Play Store listing](https://play.google.com/store/apps/details?id=com.voice_khata.app&hl=en_IN)
- **Udyog (Maya AI)**: Hindi voice billing, e.g. "Ramesh ko 2 kilo atta, 1 litre tel, 3 soap ka bill banao", with the invoice "ready in 8 seconds". It claims to work "even in a noisy shop environment" and needs internet for voice invoices. This is the vendor's own blog (14 May 2026), and its comparison table marks Vyapar, myBillBook and Khatabook as having no Hindi voice billing. — [Udyog blog](https://udyogbook.in/blog/kirana-store-billing-software-india); [Udyog Android comparison](https://udyogbook.in/blog/best-gst-billing-app-android-india-2026)
- **Chat2Bill**: tap the mic and speak items with quantities ("do kilo cheeni, ek Amul butter"), and edit by voice ("butter hatao" = remove butter). Supports Hindi, English and Hinglish. Price, GST and stock always come from the shop's product list. Typed search handles typos and Hindi-English names. Speech is processed on the server "so it works the same on budget phones". The page contradicts itself on whether voice is a Free or Pro feature. No alias-learning or accuracy claims. — [Chat2Bill](https://www.chat2bill.com/)
- **Vyop**: advertises bilingual (Hindi/English) voice AI billing plus barcode POS. — [Vyop](https://vyop.in/)
- **KhataBhai** (a WhatsApp-based assistant) and **BillZap** both advertise voice billing that turns spoken details into invoices. — [Capterra: Khata Bhai](https://www.capterra.com/p/10039639/Khata-Bhai/); [BillZap blog](https://billzap.netlify.app/blog/best-free-gst-billing-app-india-2026/)
- **Khatabook**: one low-authority 2026 guide lists "voice-based entry in regional languages". I found no official Khatabook announcement. — [thekedarai comparison](https://thekedarai.pages.dev/articles/digital-billing-for-kirana-khatabook-vyapar-okcredit/)
- **"Vyapar AI"** (a research prototype, not the commercial Vyapar app): offline Vosk ASR (~40 MB model) on device with Hinglish only. One command at a time, with 9 rule-based intents. Speech-to-text latency under 500 ms. No accuracy figures and no user study. The paper does not describe a confirmation step and notes that ambiguous phrasing gets misclassified. Published June/July 2026. — [IJERT paper](https://www.ijert.org/vyapar-ai-voice-first-business-assistant-for-small-enterprises-ijertv15is061078)
- **Auto-parts billing software** (VasyERP with vehicle-wise part mapping, Tally automobile, myBillBook/Vyapar automobile pages with barcode spare-part inventory, ClearOne for spare-parts dealers, Optech at about Rs 15,000): none of these pages mention voice or Hindi input. — [VasyERP](https://vasyerp.com/retail/auto-spare-parts-software); [Tally](https://tallysolutions.com/billing-software/automobile/); [Vyapar automobile inventory](https://vyaparapp.in/blog/automobile-inventory-management-software/); [ClearOne](https://clear.in/clearone/invoicing-billing-software-automobile-spare-parts-dealers); [Optech on IndiaMART](https://m.indiamart.com/optechsoftware/billing-software.html)
- **Invoay**: the voice/chat assistant answers stock and sales questions in English, Hindi and other languages, but it is read-only and does not create bills. — [Invoay](https://invoay.com/business/retail/automobile-parts-shop-software)
- **Vernacular voice-commerce platforms**: Sarvam partners with Swiggy for voice-led ordering in Hindi, Tamil, Telugu, Kannada, Bengali, Marathi and other languages. Sarvam and Razorpay run voice-first conversational commerce in Sarvam's Indus app. Sarvam priced its voice agents from about Rs 1/min and launched a dictation API for English plus 22 Indian languages. These are consumer-side products, not shop billing. — [Sarvam × Swiggy](https://www.sarvam.ai/partnerships/swiggy); [Razorpay newsroom](https://razorpay.com/newsroom/razorpay-partners-with-sarvam-to-power-voice-first-conversational-commerce-for-india/); [Inc42 on the dictation API](https://inc42.com/buzz/sarvam-ai-launches-dictation-api-for-english-22-indian-languages/); [Inc42 on the voice agents platform](https://inc42.com/buzz/exclusive-sarvam-ai-to-open-voice-ai-agents-platform-for-public-use/)
- **ASR accuracy on Hinglish varies a lot**: a vendor test found Hinglish WER ranging from 26.97% to 69.53% across providers on identical audio. — [Deepgram blog (vendor)](https://deepgram.com/blog/hinglish-voice-ai-speech-recognition)
- **Vaani Benchmark V1.0** (Hindi): Whisper-large-v3 WER was 34.1. Background speech is "particularly challenging", and Google Chirp 3 performed best. — [arXiv 2606.21408](https://arxiv.org/pdf/2606.21408)
- **AI4Bharat LAHAJA**: Hindi ASR gets worse on content heavy in named entities and specialised terms, and for speakers from some regions. Part names are exactly this kind of content. — [arXiv 2408.11440](https://arxiv.org/html/2408.11440v1)
- **Humyn Labs BRIDGE (2026)** evaluated OpenAI, Google, Amazon, Microsoft, Deepgram, ElevenLabs, Sarvam and Gnani. It argues plain WER misses code-switching and adds Code-Switch F1 and Loan-Word WER. I could not get per-model numbers. — [Analytics India Magazine](https://analyticsindiamag.com/ai-news/humyn-labs-highlights-multilingual-ai-speech-recognition-gaps-with-new-benchmark-report)

### Inferences
- **Our differentiators**: whole-conversation capture, auto-parts vocabulary, alias memory, and Marathi. None of the products I found combine these, and none publicly claim to learn per-shop aliases (Chat2Bill only maps speech to the product list).
- Every competitor has a review/confirm step before saving and takes price/GST from the item master, not from speech. Our checkbox review screen matches this norm. Prices spoken in conversation (bargaining) should be shown as hints, not used as the billed price unless staff edit them.
- Part names (e.g. "Splendor clutch plate", "6203 bearing", brand codes) are named-entity-heavy and English loanwords inside Hindi/Marathi speech. This is where Indic ASR is weakest, so catalogue-constrained matching (fuzzy plus phonetic plus alias) after ASR matters more than which ASR provider we pick.

### Gaps
- No independent accuracy numbers for any Indian voice-billing app. No public Play Store review analysis was done (worth a manual pass on the VoiceKhata and Udyog reviews).
- Could not verify current voice features of OkCredit, Swipe, Dukaan, Zoho (Zoho Invoice/Books), Marg ERP or Bharat Billing. No sources surfaced.
- No Bhashini-based shop billing app found. No auto-parts voice-billing product found anywhere.
- Did not obtain Sarvam Saarika or IndicConformer code-mixed WER numbers.

## 2. Whole-conversation recording vs push-to-talk per item

### Takeaway
I found no controlled study comparing the two for retail billing. The available engineering evidence, all of it weak (patents and vendor blogs), favours push-to-talk or deliberate dictation in noise: fewer false activations and less background speech. All shipping Indian voice-billing apps use "dictate the order" rather than passive conversation capture. Whole-conversation capture is the bigger bet. It reduces staff effort but adds multiple speakers, chatter, negotiation, items asked about but not bought, and privacy exposure.

### Cited Findings
- Voice-activated capture "typically fails to operate accurately" in noise because loud noises are read as voice. Another patent notes low accuracy and high false activation rates. — [USPTO 7616936](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/7616936); [USPTO 12401972](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12401972)
- Voice activity detection struggles most when the background noise is other people talking. — [AssemblyAI](https://www.assemblyai.com/blog/noise-cancellation-stt-pros-cons)
- Noise cancellation can improve turn-taking but *degrade* transcription accuracy. The recommendation is to tune VAD first. — [AssemblyAI](https://www.assemblyai.com/blog/noise-cancellation-stt-pros-cons)
- Vendor claim: push-to-talk often gives better transcription than always-on dictation even on the same model, because it avoids ambient capture. — [Tap2Talk (vendor)](https://tap2talk.pages.dev/blog/push-to-talk-vs-always-on-dictation)
- A hybrid is recommended: push-to-talk for deliberate use, a clear listening-state indicator and a mute control. — [positioniseverything](https://www.positioniseverything.net/push-to-talk-vs-always-listening-voice-interfaces-which-works-better-for-ai/)
- A button press can add impulse noise at the start of the audio. — [USPTO 8645131](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/8645131)
- Background speech is the hardest condition in the Hindi Vaani benchmark. — [arXiv 2606.21408](https://arxiv.org/pdf/2606.21408)
- Competitor workflows: VoiceKhata (one dictation per sale, then review), Chat2Bill (items plus voice edits like "butter hatao"), Udyog (one sentence per bill). — [VoiceKhata](https://voicekhata.com/); [Chat2Bill](https://www.chat2bill.com/); [Udyog](https://udyogbook.in/blog/kirana-store-billing-software-india)

### Inferences (design recommendations, not evidence)
- **Keep Start/Stop conversation capture as the default, but add a "confirm aloud" convention.** Before tapping Stop, staff repeat the final list ("final: do clutch plate Splendor, ek 6203 bearing, ek litre engine oil"). The extractor should weight the last staff utterance or summary segment above earlier chatter, using speaker diarisation and recency. This gets most of the push-to-talk accuracy benefit without changing the habit.
- **Add an optional hold-to-talk "add item" button** on the review screen for quick fixes ("aur ek air filter"). This is push-to-talk scoped to one item, which is the most reliable mode in noise.
- **Live or near-live partial transcript** with detected-item chips appearing during the recording. Staff can then spot misses before the customer leaves. Cheapest version: show a waveform/level meter and a "hearing you" indicator to catch a dead mic or a phone in a pocket.
- **Handle conversation-specific failure modes in extraction**: items asked about but out of stock or refused ("nahi chahiye", "rehne do"), price negotiation numbers mistaken for quantities, vehicle model numbers (e.g. "150", "220") mistaken for quantities, and quantities in Marathi/Hindi number words ("dedh", "adhe", "sava"). Show these as unticked "mentioned, maybe not bought" rows rather than dropping them.
- **Hardware**: a cheap clip-on or lanyard mic on the staff member, or the phone held near the counter, helps more than server-side denoising, given the AssemblyAI point that noise suppression can hurt WER.
- **Cap recording length** (e.g. auto-stop after N minutes with a warning) to avoid accidental all-day recordings that cost money and raise privacy risk.

### Gaps
- No study measuring staff adoption or speed for conversation capture vs per-item push-to-talk in Indian retail. A one-week A/B test in the shop is advisable: time from Stop to Submit, ticks vs manual adds, abandonment rate.

## 3. Legal/privacy (India, DPDP Act 2023 and DPDP Rules 2025)

### Takeaway
The DPDP Rules were notified on 13/14 Nov 2025. Most substantive obligations (notice, consent, security, breach notification, retention/erasure) apply from about **13 May 2027**, so not yet in force as of Dec 2026, but they are close. A recorded voice of an identifiable customer, stored digitally, is very likely "digital personal data". I found no guidance specific to shop audio. The practical posture: give notice by signage and a verbal line, minimise data (transcribe, then delete the audio quickly), keep text only, and secure it. This is not legal advice. Have a lawyer confirm before May 2027.

### Cited Findings
- The Rules were notified on 14 Nov 2025 (gazette dated 13 Nov 2025) with an 18-month phased rollout. — [YourStory](https://yourstory.com/2025/11/digital-personal-data-protection-dpdp-rules-2025-rollout-over-18-months); [Chambers](https://chambers.com/articles/s-r-data-india-s-digital-personal-data-protection-regime-takes-effect)
- Rules 1, 2 and 17–21 (Data Protection Board) applied immediately. Rule 4 (consent managers) applies at a later date. Rules 3 and 5–16, 22 and 23 apply 18 months after publication. — [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/)
- The main compliance date is 13 May 2027. Sections 7–17 of the Act (including "certain legitimate uses") fall in that batch. Until then, the IT Act and the older Privacy Rules (SPDI Rules) govern. — [Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/); [Linklaters](https://www.linklaters.com/en/insights/data-protected/data-protected---india)
- Section 4: processing is lawful only with consent or under a Section 7 "legitimate use". — [Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/)
- Rule 3 notice: standalone, clear, plain language. It must state the personal data, the purpose, contact details, and how to withdraw consent or complain. — [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/)
- Rule 6 security: encryption, access controls, logging, backups, and these also bind processors. Rule 7 breach: notify affected people without delay and the Board promptly. Rule 8: delete data once the purpose is served unless law requires retention, and keep processing logs for at least 1 year. The 48-hour pre-deletion notice applies to the classes listed in the schedule (e-commerce, gaming and social media above set thresholds). — [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/); [Mondaq](https://www.mondaq.com/india/data-protection/1706890/a-closer-look-at-the-dpdp-rules-2025)
- Penalties: up to Rs 250 crore for failing to take reasonable security safeguards, up to Rs 200 crore for breach-notification or children's-data failures, and up to Rs 50 crore for other violations. One source calls Rs 250 crore an aggregate cap, which conflicts with the others. — [exchange4media](https://www.exchange4media.com/digital-news/dpdp-act-2025-penalties-for-confirmed-violations-can-reach-rs-250-crore-149360.html); [Taxmann](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/)
- CCTV footage of identifiable people is personal data, and lack of notice is a common risk. — [Mondaq (real estate/proptech)](https://webiis08.mondaq.com/india/privacy-protection/1743308/data-privacy-risks-for-real-estate-and-proptech-businesses-under-dpdp-regime-surveillance-kyc-and-customer-trust)
- A suggested signage format (low-authority blog): entrance sign stating that recording is in operation, the retention period, and a QR code or link to the privacy notice. — [restaurantdaily blog](https://restaurantdaily.vercel.app/blog/dpdpa-for-restaurants-india-2026)

### Inferences (practical checklist; confirm with counsel)
- **Signage at the counter** in Hindi, Marathi and English, for example: "Billing ke liye baatcheet record hoti hai. Audio X ghante mein delete. Sawal: [phone/QR]." Add a QR code linking to a one-page notice (what is recorded, why (billing only), how long, contact, how to object).
- **Verbal opt-out**: staff should not press Start if a customer objects. Keep a manual-billing path that is always one tap away.
- **Data minimisation is the strongest control**: delete raw audio after successful transcription and bill submission (hours, not months). Keep only the transcript snippet needed for alias learning. Strip customer names and phone numbers from stored transcripts unless needed for khata. Do not use recordings for any other purpose (staff surveillance, marketing).
- **Vendor/processor**: if a third-party ASR or LLM API is used, prefer India-region processing and contractual no-training/no-retention terms. Note that processors are bound under Rule 6.
- **Security**: encrypted storage, access limited to the owner, access logs kept at least 1 year (Rule 8 log retention).
- **Staff voices are also personal data**. Tell employees in writing too.

### Gaps
- No authoritative source on whether shop audio recording for billing can rest on a Section 7 "voluntarily provided" legitimate use instead of consent. The primary text (PIB PDF) could not be parsed.
- I did not confirm whether any small-business/MSME exemption has been notified under Section 17(3).
- Wiretap-style laws (e.g. Telegraph Act) do not obviously apply to in-person recording. Not researched.

## 4. UX patterns for the review screen

### Takeaway
Human-in-the-loop extraction UIs converge on: confidence-based triage (auto-accept high, flag low), clear visual flags on uncertain fields, inline editing without leaving the screen, links from each extracted value back to its source evidence, and storing the AI output and the human correction as separate records. For one-handed counter use, targets should be at least 48dp (Android) / 44pt (iOS), and about 9–10 mm for thumb use.

### Cited Findings
- Route by confidence: auto-approve high confidence, flag low-confidence critical fields, and send very unreliable values to manual entry. — [DEV: iterationlayer](https://dev.to/iterationlayer/human-in-the-loop-using-confidence-scores-to-build-reliable-document-extraction-3pnb); [Docsumo](https://docsumo.com/blog/human-in-the-loop-systems)
- Mark flagged items visibly and allow inline correction. Show the source next to the extracted values with highlighting. — [AWS Builder Center](https://builder.aws.com/content/3HR4WZAl4gsTJ02TR1ACFzwJ2Gb/building-a-human-in-the-loop-review-system-for-ai-document-extraction); [Box](https://support.box.com/hc/en-us/articles/50863269944595-Confidence-levels-and-human-in-the-loop-review-for-Box-Preview)
- Ground each value to its source location so reviewers jump straight to the evidence. — [Landing AI](https://landing.ai/llms/building-human-in-the-loop-review-workflows-for-document-ai)
- Store `ai_extraction` and `user_corrections` separately so corrections become training data ("user corrections always win"). — [DEV: romiteld](https://dev.to/romiteld/user-corrections-always-win-the-streaming-outlook-add-in-ui-that-turns-human-edits-into-training-2m2h)
- Calibrate thresholds on real production samples and start conservative. — [Docsumo](https://docsumo.com/blog/human-in-the-loop-systems)
- Touch targets: at least 48x48dp with 8dp spacing (Android). Apple: 44x44pt. — [Google Accessibility](https://support.google.com/accessibility/android/answer/7101858)
- One-handed thumb use: 9.2 mm targets for discrete taps, 9.6 mm for serial tasks. — [Microsoft Research (Parhi et al. 2006)](https://www.microsoft.com/en-us/research/?p=155150)
- Thumb-zone placement heuristics. — [Smashing Magazine](https://www.smashingmagazine.com/2016/09/the-thumb-zone-designing-for-mobile-users); [Smashing 2020](https://smashingmagazine.com/2020/02/design-mobile-apps-one-hand-usage/)
- Chat2Bill pattern: typed search tolerant to typos and Hindi/English names, and voice edit commands. — [Chat2Bill](https://www.chat2bill.com/)

### Inferences (concrete recommendations for our screen)
- **Three tiers instead of a uniform checkbox list**:
  - high confidence: pre-ticked, normal style
  - medium: pre-ticked, amber marker plus a "?" chip
  - low or "mentioned, not clearly bought": unticked, grey, collapsed under "Maybe"

  Pre-ticking high-confidence items makes the common case one tap (Submit). Track whether staff untick pre-ticked items: a high untick rate means thresholds are too loose.
- **Do not show raw % confidence**. Use colour plus an icon. Shop staff do not interpret numbers. Text labels too ("pakka" / "check karo").
- **Alternatives**: tap the item name to open a bottom sheet with the top 3–5 candidate catalogue matches (same part, other vehicle variant or brand) and their stock. Choosing an alternative is a strong alias-learning signal.
- **Evidence snippet**: under each row, show the transcript fragment it came from ("...do clutch plate Splendor wala...") with a play-from-timestamp button (2–3 s clip). This is the audio equivalent of document grounding.
- **Qty stepper**: big − / + buttons of at least 48dp on the row, long-press to type. Show units (pcs, set, litre, metre). Highlight when the detected qty is above stock.
- **Price**: default from the item master. Show the spoken price as a hint if it differs ("bola: 450"). Editing price should be possible but visually distinct (discount).
- **Add missing item**: a sticky bottom search bar in the thumb zone. Search must handle Devanagari, Roman transliteration ("kalach plet"), phonetic variants, part numbers and aliases. Show recent and frequently sold items as chips before typing. Hold-to-talk mic inside the search field.
- **Undo, not confirm dialogs**: after Submit, show the bill with a 5–10 s "Undo / Edit bill" snackbar and keep stock reversal possible (void bill). Swipe-to-remove a row with undo.
- **Running total and item count** fixed at the bottom next to Submit, so staff can quote the total to the customer before submitting.
- **Language**: a UI toggle (Hindi/Marathi/English). Item names show the catalogue name plus the matched local alias.

### Gaps
- No published UX study of voice-billing review screens in Indian retail. No data on whether pre-ticking increases silent errors (automation bias). Measure it in a pilot.

## 5. Inventory dashboard for small auto-parts shops

### Takeaway
The core formulas are standard: reorder point = average daily sales × lead time + safety stock; ABC by annual consumption value (Pareto). Spare-parts demand is long-tail and intermittent, and about 80% of activity comes from about 20% of parts. Dead-stock rules are a convention (one vendor uses no movement in 24 months, which is too long for retail). Small shops need a short list of actionable views, not analytics.

### Cited Findings
- Reorder point = (average daily usage × lead time) + safety stock. Example: 2/day × 14 days + 5 = 33. — [Automa](https://automa.net/blog/1870/how-to-calculate-spare-parts-safety-stock-levels); [Oxmaint](https://oxmaint.com/industries/manufacturing-plant/plant-store-reorder-rule-design-for-spare-parts-teams)
- Safety stock = Z × σ(daily demand) × √(lead time) (the common textbook form). A variant uses σ of lead-time demand. — [Automa](https://automa.net/blog/1870/how-to-calculate-spare-parts-safety-stock-levels); [NetSuite](https://www.netsuite.com/portal/resource/articles/inventory-management/spare-parts-inventory.shtml)
- ABC analysis classifies items by annual consumption value, with A as high value. Pareto: about 80% of repairs use about 20% of parts. — [Software Advice](https://www.softwareadvice.com/resources/optimize-inventory-control-system); [Oxmaint ABC/VED](https://oxmaint.com/article/maintenance-inventory-spare-parts-optimization-abc-ved-analysis)
- Dead stock: one vendor's rule is no issue in 24 months and no open demand. This is a maintenance-store convention. — [Oxmaint](https://oxmaint.com/industries/fleet-management/fleet-parts-inventory-optimization-guide)
- Auto-parts retail tools emphasise vehicle-wise part mapping and multi-outlet stock. — [VasyERP](https://vasyerp.com/retail/auto-spare-parts-software)

### Inferences (recommended metrics and formulas; standard definitions, not sourced above)
- **Days of cover** = on-hand qty ÷ average daily sales (e.g. over the last 30 or 90 days, choose per item; use 90 for slow movers). Flag when days of cover is below supplier lead time plus a buffer.
- **Suggested reorder qty** = target days of cover × average daily sales − on-hand − on-order, rounded to pack size (boxes of 10, sets).
- **Min qty**: keep the user-set per-item minimum as an override. Show a "suggested min" (= reorder point) next to it so the owner can accept. Many slow parts sell 0–2 per month, so moving-average formulas are noisy. For items with fewer than about 5 sales in 90 days, fall back to the manual minimum.
- **ABC by sales value**, plus an **XYZ or frequency** dimension (how many days in 90 had a sale) to separate fast movers from lumpy movers.
- **Dead and slow stock**: no sale in 90 / 180 / 365 days, with the value tied up (qty × cost). This is the money-recovery view (return to distributor, discount).
- **Lost-sale log**: parts asked for but out of stock, captured free from the conversation ("nahi hai"). This is unique to whole-conversation capture and a strong reorder signal.
- **Dashboard order (owner's morning view)**: (1) out-of-stock and below-min list with one-tap "add to supplier order / WhatsApp to supplier", (2) top movers this week, (3) lost sales, (4) dead stock value, (5) today's sales.
- **Stock accuracy**: voice billing errors corrupt stock. Show a "stock check" nudge for A items (cycle counting) and track count adjustments.

### Gaps
- No India-specific auto-parts retail data on lead times, seasonality (monsoon, festival-season two-wheeler service), or typical SKU counts. The sources were maintenance/MRO-oriented.

## 6. Metrics to track AI quality

### Takeaway
I found no source with a standard metric set for voice billing. Practitioner HITL guidance says to log the AI output and the human correction separately and to calibrate thresholds on production data. From that, item-level precision/recall per bill and correction rate over time follow directly.

### Cited Findings
- Store the AI extraction and the user corrections as separate records, to be used as training and evaluation data. — [DEV: romiteld](https://dev.to/romiteld/user-corrections-always-win-the-streaming-outlook-add-in-ui-that-turns-human-edits-into-training-2m2h)
- Calibrate confidence thresholds on representative production samples. — [Docsumo](https://docsumo.com/blog/human-in-the-loop-systems)
- WER alone misses code-switching errors. Code-Switch F1 and Loan-Word WER have been proposed. — [Analytics India Magazine (BRIDGE)](https://analyticsindiamag.com/ai-news/humyn-labs-highlights-multilingual-ai-speech-recognition-gaps-with-new-benchmark-report)

### Inferences (proposed metric definitions)
- Per bill, with A = AI-proposed items (SKU-level) and F = final submitted items:
  - **Item precision** = |A ∩ F| / |A|; **item recall** = |A ∩ F| / |F|; plus F1.
  - Count an item as correct only if the SKU matches. Track qty accuracy (exact qty match among matched SKUs) and price-override rate separately.
- **Zero-touch bill rate**: % of bills submitted with no edits. This is the headline adoption metric.
- **Correction rate** = (unticks + manual adds + SKU swaps + qty edits) per bill, trended weekly. It should fall as alias memory grows. Break it down by staff member, hour (noise), and item category.
- **Alias memory hit rate**: % of matched items resolved through a learned alias. Also count alias conflicts (the same phrase mapped to different SKUs by different staff).
- **Time from Stop to Submit** (median and p90), and the abandon rate (recording made but bill done manually or discarded).
- **Pipeline latency** (Stop → list shown). Competitors claim about 8 s per bill (Udyog), so the target is under 10 s.
- **Downstream error**: stock-count discrepancies found during cycle counts, and bill voids or returns caused by a wrong item.
- Keep a small **gold set** (for example 50 recorded conversations with hand labels, with consent) for regression tests whenever the ASR or LLM model or prompt changes.

### Gaps
- No public benchmarks for item-extraction F1 from Indian retail conversations.

## 7. Common pitfalls

### Takeaway
The evidence is thin and anecdotal. The pitfalls below mostly come from the sources' stated limitations plus reasoning. The big ones: ASR weakness on named entities, code-mixing and background speech; no offline mode; rule-based intent brittleness; and automation bias on review screens.

### Cited Findings
- Rule-based voice NLP misclassifies ambiguous phrasing. Regional languages need region-specific acoustic data. — [IJERT Vyapar AI](https://www.ijert.org/vyapar-ai-voice-first-business-assistant-for-small-enterprises-ijertv15is061078)
- Voice apps need connectivity. VoiceKhata queues recordings offline and uploads them later. Udyog requires internet. — [VoiceKhata](https://voicekhata.com/); [Udyog](https://udyogbook.in/blog/best-gst-billing-app-android-india-2026)
- Hinglish WER varies 27–70% across providers. — [Deepgram (vendor)](https://deepgram.com/blog/hinglish-voice-ai-speech-recognition)
- Hindi ASR degrades with named-entity-heavy, specialised-term content and regional accents. — [LAHAJA, arXiv 2408.11440](https://arxiv.org/html/2408.11440v1)
- Noise suppression can reduce ASR accuracy. — [AssemblyAI](https://www.assemblyai.com/blog/noise-cancellation-stt-pros-cons)
- Spelling variation in code-mixed transcripts distorts WER, so normalise before matching. — [arXiv 2603.00941](https://arxiv.org/abs/2603.00941)

### Inferences
- **Catalogue hygiene is the hidden prerequisite**: duplicate SKUs, vague names ("bearing small") and missing vehicle fitment make matching impossible. Budget onboarding time to clean the item master and seed aliases (brand plus vehicle plus part type, local names like "kalach plet", "gaadi ka naam").
- **Alias poisoning**: a wrong correction (staff tick the wrong SKU in a hurry) becomes a learned alias. Mitigate with alias weights that need 2+ confirmations, per-staff provenance, an owner review screen for new aliases, and decay.
- **Automation bias**: pre-ticked items get submitted unchecked, so the stock drifts. Mitigate with amber flags and periodic cycle counts on A items.
- **Rush-hour abandonment**: if Stop → list takes more than about 10–15 s or the review takes longer than typing, staff revert to paper. Always keep a fast manual bill path and measure the abandon rate.
- **Forgotten Stop or Start**: auto-stop on silence or a time limit, and a persistent recording indicator.
- **Multiple simultaneous customers** at one counter: conversations overlap. Allow parallel sessions per staff phone, or a "split" action.
- **Returns and exchanges, credit (udhaar), and mechanic bulk buyers with special prices** need explicit flows. Otherwise voice bills get edited heavily.
- **Cost creep**: whole-conversation audio at Rs 1–2/min (Sarvam's indicative agent price is Rs 1/min) adds up. Long chatter-heavy sessions cost more than dictation. Monitor minutes per bill. — price point from [Inc42](https://inc42.com/buzz/exclusive-sarvam-ai-to-open-voice-ai-agents-platform-for-public-use/)
- **Privacy surprise**: customers or staff discovering recordings without signage damages trust. Put signage up from day 1, even before May 2027.

### Gaps
- No post-mortems or case studies of failed voice-billing rollouts in India were found. Play Store 1-star reviews of VoiceKhata/Udyog/Chat2Bill would be the best available source and were not analysed.
