# Workflow

How the shop uses the app, and what the system does at each step.

## 1. Counter flow (per customer)

```mermaid
sequenceDiagram
    actor S as Staff (phone)
    participant App as Web app
    participant St as Supabase Storage
    participant API as /api/sessions
    participant AI as Gemini Flash-Lite (fallback: Groq)
    participant DB as Supabase Postgres

    S->>App: Tap START (customer arrives)
    App->>API: create session (status=recording)
    Note over App: MediaRecorder webm/opus 32kbps<br/>mic level meter, auto-stop on silence/max time
    S->>App: (repeats final list aloud) Tap STOP
    App->>St: upload audio via signed URL
    App->>API: process(session_id)
    API->>DB: load aliases + catalog/candidates
    API->>AI: audio + catalog + alias examples → JSON
    AI-->>API: transcript + mentions[] + item_ids
    API->>DB: validate IDs, save ai_items (status=review)
    App-->>S: Review screen
    S->>App: tick / untick, change qty, swap item, add missing, payment mode
    S->>App: SUBMIT
    App->>API: submit bill
    API->>DB: TX: bill + bill_items + stock_movements(qty−) + aliases learned + lost_sales
    App-->>S: Bill screen (undo/edit for a short window)
```

### Review screen rules
| Group | Shown as | Default |
|---|---|---|
| High confidence (alias hit or clear match) | Green, "Pakka" | ✅ ticked |
| Medium confidence | Amber, "Check karo", tap → 3–5 alternatives with stock | ✅ ticked |
| Mentioned but declined / price-only | Grey "Maybe" group | ⬜ unticked |
| Out of stock | Red badge, can't be billed | ⬜; logged to lost sales |

- Each row shows: item, brand, model, **customer_price**, qty stepper (±), and the **heard text** snippet.
- The sticky bottom bar shows search (English, Hinglish, Devanagari, part no., aliases), the running **total** and **Submit**.
- Optional fields: customer name and phone, and payment mode **Cash / UPI / Credit** (credit requires a name or phone).

## 2. Session states
```
recording → uploaded → processing → review → submitted
                         ↓              ↓
                       failed        discarded
```
- `failed`: retry with the fallback provider, or open an empty review so staff can bill by search.
- Manual billing (no recording) is always one tap away from the home screen.

## 3. Learning loop (alias memory)
On submit, the app compares the AI proposal with the final bill line by line:

| Case | Recorded as | Learning |
|---|---|---|
| AI item kept, same qty | `ai_correct` | alias confirmations +1 |
| AI item kept, qty/price changed | `ai_edited` | alias +1 (qty mistakes logged) |
| AI item swapped for another | `ai_edited` | new alias `heard_text → chosen item` (+1) |
| AI item unticked | (not billed) | negative example stored on the session |
| Staff added item manually | `manual` | missed mention; alias created if a heard_text was linked |

- An alias auto-applies only after **`ALIAS_MIN_CONFIRMATIONS` (2)** confirmations, or once the owner approves it.
- The owner sees new or conflicting aliases (the same phrase mapped to different items) under **Settings → Aliases**.
- The 3–5 most similar past corrections are added to the prompt as few-shot examples.

## 4. Stock & inventory
- Every change writes a `stock_movements` row: sale (bill), purchase (stock-in screen), adjust (count correction, owner only), return.
- Dashboard order (owner):
  1. **Out of stock / below `min_qty`**, with a supplier reorder list (copy or share)
  2. **Runs out soon**: days of cover = qty ÷ avg daily sales over `VELOCITY_WINDOW_DAYS`. Items with fewer than `SLOW_MOVER_MIN_SALES` sales use `min_qty` only.
  3. **Top movers** (7 and 30 days)
  4. **Lost sales**: items asked for that were out of stock or not carried
  5. **Dead stock**: no sale in 90/180/365 days, with value held
  6. Today's sales total and bill count
- Staff can see qty but not cost or margin.

## 5. Daily jobs (Vercel cron, once/day)
- Delete audio older than `AUDIO_RETENTION_DAYS` using the Supabase Storage API `remove()`. Never use SQL deletes on `storage.objects`. Clear `audio_path` on the session but keep its transcript and `ai_items`.
- The cron also keeps Supabase from pausing.

## 6. Quality metrics (owner → Reports → AI accuracy)
- Precision = AI items kept ÷ AI items proposed. Recall = AI items kept ÷ final bill items.
- Bills submitted with **zero edits** (%) is the headline number.
- Corrections per bill over time, by staff member.
- Average time from Stop → review screen (target < 10 s) and from Stop → Submit.
- Alias hit rate.
- The labelled eval set (`eval/`) is re-run on every prompt or model change.

## 7. Privacy (DPDP Act; most obligations apply from ~May 2027)
- Put a counter sign in Hindi, Marathi and English: "Conversations may be recorded to prepare your bill." Add a QR code linking to a short notice.
- Customers can opt out verbally. Staff then use manual billing.
- Audio is auto-deleted after `AUDIO_RETENTION_DAYS`. Customer name and phone are never sent to AI APIs.
- Inform staff in writing that their voices are recorded.
