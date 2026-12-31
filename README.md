# Shop Voice Billing

A voice-to-bill and inventory web app for a two-wheeler spare-parts shop. Staff record the customer conversation in Hindi, Marathi, English or a mix. AI proposes the parts, staff confirm them, and the app creates the bill and updates stock. An owner dashboard shows stock levels, reorder suggestions and lost sales.

> Status: **MVP built (P0–P3)**: recording, AI extraction, review, billing, stock and dashboard. Next comes the pilot with real recordings. See [PLAN.md](PLAN.md) for the roadmap and [WORKFLOW.md](WORKFLOW.md) for how it works at the counter.

## Features
- 🎙️ **One-tap recording** per customer (Android Chrome), with auto-stop and a mic level meter
- 🤖 **AI extraction**: transcript plus matched catalog items with confidence (Gemini Flash-Lite; Groq Whisper fallback)
- ✅ **Review screen**: tick or untick items, change qty, swap matches, add missing items, choose payment mode
- 🧾 **Bills** at customer price, with optional customer name and phone, and Cash/UPI/Credit
- 📦 **Inventory**: stock-in, adjustments, full movement history; items at zero are kept and flagged
- 📊 **Dashboard**: out of stock, below min qty, runs-out-soon (sales velocity), top movers, dead stock, lost sales
- 🧠 **Learns** from staff corrections (alias memory), with an AI accuracy report
- 👥 **Roles**: owner (everything) and staff (record, review and bill; no cost or margin)

## Tech stack
Next.js 16 (App Router, TypeScript) · Tailwind v4 · Supabase (Postgres, Auth, Storage) · Google Gemini API · Groq API · Vercel. No own server or GPU needed: every AI model runs on free hosted APIs.

## Getting started

### Prerequisites
- Node.js 20+
- Free accounts on Supabase, Google AI Studio (Gemini API key), Groq and Vercel

### Setup
1. **Supabase**: create a free project at supabase.com.
   - Apply `supabase/migrations/` in filename order using the Supabase CLI so each version is recorded. For an existing project, compare local and remote migration history first. The customer migrations formerly numbered 0013 and 0014 are now recorded as `20261214181548_0013_customers.sql` and `20261214182240_0014_customers_delete.sql`. Skip them if already applied under the old names.
   Shop name / tagline / address printed on bills: `lib/config.ts` (`SHOP_NAME`, `SHOP_TAGLINE`, `SHOP_ADDRESS`).
   - Under **Authentication → Sign In / Providers → Email**, turn **off** "Confirm email" so the owner can sign in straight away.
2. **API keys**: copy `.env.example` to `.env` and fill it in (see the table below). You need at least a Gemini key or a Groq key.
3. **Install and load the catalog**:
   ```bash
   npm install
   npm run import:csv -- --dry-run   # check the cleaning result
   npm run import:csv                # load your private items.csv into Supabase (format: see sample-items.csv)
   npm run dev                       # http://localhost:3000
   ```
4. **Owner account (once)**: in Supabase → **Authentication → Users → Add user → Create new user**, enter the owner's email and password, and tick *Auto confirm*.
   - The first user becomes the **owner**. More owners can be added later in the app (Manage Team → Edit → Make owner).
   - Turn **off** "Allow new users to sign up" under **Authentication → Sign In / Providers**.
   - Log in to the app with that email. Owners add staff logins from the profile menu under **Manage Team**. The app has no sign-up screen.
   - Locked out? See [RECOVERY.md](RECOVERY.md).
5. Items start at quantity 0. Use **Stock → Count & Receive Stock → Set counted qty** for a physical count. Enter a number or use − and +, then **Save all**. Use **Add received qty** only for extra units that have not already been recorded on a supplier bill.

Try the AI on a recording without the database: `npm run try:audio -- my-recording.webm`.

### Supplier bill import

Apply [the supplier bill migration](supabase/migrations/20261220170940_supplier_bill_import.sql) once after the earlier migrations. Sign in as an owner, open **Supplier Bills → New Bill**, choose one invoice PDF or photos of its pages and select **Read and review bill**. On phones the tab is called **Suppliers**.

The app reads text PDFs for Shiv Auto Agency (Price), New Shiv Automobile (Rate), Shiva Sales (List Price), Jain Auto Spares (Rate) and Kesari Automotives (MRP). It joins New Shiv continuation pages, skips the separate Kesari HSN summary and accepts a trailing blank sheet on Jain invoices. For Jain, the regular discount sets the buying cost. For Kesari, the discount is a rupee amount, so the app calculates the percentage from the pre-tax amounts and the unit cost from the final line amount. Rounding unit costs to paise can leave a small difference from the printed total.

Description of Goods becomes the part name. A missing part number stays blank. Estimates in the Shiva layout omit the seller, so the app uses Shiva Sales. Repeated lines keep their individual prices in history and the final line sets the current catalog price.

Enter dates as **DD/MM/YYYY** or use the calendar. The app displays timestamps in Indian Standard Time. When a scan cannot read the invoice date, the date field stays blank.

Every upload opens an editable draft. Compare the table with the original, correct the values, choose a part for ambiguous matches and uncheck any rows to skip. **Review total** shows the selected quantity and amount. Only **Confirm & add stock** saves the purchase, creates missing parts and updates inventory. A duplicate invoice requires separate confirmation. Cancel discards the draft without changing inventory.

Use **Take photo** or **Photos or PDF** to add up to six photos of one bill in page order. Check the thumbnails before scanning. During review, switch pages or zoom in to compare small print with the table. If Gemini cannot read the photos, choose **Enter items from photos** to keep the images visible while adding existing items or drafting new parts.

Photos, other layouts and PDFs that fail reconciliation use Gemini for extraction. For estimate photos, check wrapped item codes and any handwritten corrections. Rows flagged as crossed out or unclear start unchecked, even when the part matches the catalog. Keep private sample PDFs in the ignored `bills/` folder for local import tests. Tests use an isolated PostgreSQL database and never import the samples into live stock.

### Correcting a saved supplier bill

Apply [the corrections migration](supabase/migrations/20261221023734_supplier_bill_corrections.sql) after the supplier bill import migration and before deploying the app. In **Supplier bills**, expand an invoice and choose **Edit bill**. Change the printed details, use **Change part** to move stock to a different catalog item, or uncheck a line to remove it. Select **Review changes** to see the net stock changes, then **Save changes**.

**Cancel bill** reverses the corrected receipt in full and keeps the invoice, uploaded files and change history. Turn on **Show cancelled** to find those invoices. Catalog prices stay unchanged. A cancelled invoice number can be used again. Corrections and cancellations are owner-only and fail together if any item would go below zero or the bill changed since it was opened.

Printed names and part numbers are specific to the bill. For existing parts, price corrections apply only when the bill is the latest receipt for that part and the catalog still matches its previous prices. When a part appears more than once, the last line supplies its prices.

### Customer permissions

Apply the customer permissions, bill deletion and account ledger migrations in order before deploying. Staff can create customers with a zero balance, edit contact details and record payments. Only owners can manage supplier accounts, merge, archive, delete or adjust a balance manually.

### Accounts and statements

- In **Customers**, use **⋮ → Receive payment** to record cash, UPI or bank payments made outside checkout. Payments already recorded on a bill are included automatically. Saving produces a receipt and updates the next bill’s previous balance.
- In **Suppliers**, use **Bills** to open supplier invoices. Total purchased includes all non-cancelled invoices, using the printed total or the line total if no printed total was entered. Choose a date range in purchase history to see that period’s total.
- Owners can open an account to view its ledger, filter dates, reprint receipts or share an A4 statement. Customer opening balances include manual corrections. **Manage** supports bulk statements, contact exports, archiving and merging. A merge combines balances and keeps the chosen contact. Only empty, zero-balance accounts can be deleted from the directory.
- In **Past Bills**, **Manage** applies to the current page. Deleting bills restores stock, reverses the net balance changes and reserves their bill numbers. It does not issue refunds.

### Checking voice accuracy without extra API calls

Owners can open **Dashboard → Advanced reports** for the 30-day AI accuracy report.

Before stopping, say "Final", then the part brand, bike model and variant, part name, side and quantity. Give the part number for look-alikes. Keep names and mobile numbers out of recordings. Review unchecked suggestions and select the correct part before saving. Search manually if there is no compatible row.

For a practical accuracy check, use 20 typical orders with known correct part numbers. Count how many first suggestions match the exact part number, how many ordered parts are missing and how many wrong items are preselected. Compare the same orders after changes. Use the transcript on the review screen to distinguish misheard speech from a catalog mismatch.

Run the local matching tests with `npm test -- lib/matching`. They use fixtures and do not contact an AI provider. Normal voice billing still needs a configured provider with available quota. Use free-tier projects only to avoid API charges. Leave `GROQ_STT_LANGUAGE` unset for mixed-language speech. For a mostly Hindi or Marathi counter, compare `hi` or `mr` with automatic detection on the Groq fallback.

### Input checks

Apply `supabase/migrations/20261215162116_validate_customer_details.sql` after the search migration. This checks new bills, customer writes and catalog prices without modifying historical records. Update older profiles with a valid mobile in Customers before billing them. Customer profiles and credit bills need a 10-digit mobile. Cash and UPI sales can remain anonymous when all customer fields are empty.

Owners and staff can open **Security → Change Password** and confirm their current password. New passwords need at least fifteen characters, including one uppercase letter and one special character, within 72 UTF-8 bytes. The app checks new passwords against Pwned Passwords using a five-character hash prefix. Configure the Supabase Auth project password policy separately for credentials changed outside this app.

For **Forgot password?**, configure the production site URL and allow its exact root URL in Supabase Auth. Use the standard recovery confirmation link and configure custom SMTP for staff outside the Supabase project team. New links can open on a different device. Never forward a reset link. The app clears the URL fragment and keeps the recovery session in memory, separate from billing. Two-step login still requires the authenticator. A successful reset signs out existing sessions. The one-minute resend delay does not override the provider's project-wide email quota.

Owners enroll an authenticator on first access. Under **Security**, a signed-in user can replace their authenticator by verifying a new code, or turn off two-step login with their current code. Turning it off signs out other devices and allows password-only login for that account. Store a protected backup of the setup key. A password reset alone does not replace a lost authenticator. For recovery, a trusted project administrator must verify the account holder before removing a lost factor in Supabase.

Pending quick-counter receipts use AES-GCM with a separate key per login. The browser keeps the key in memory and retrieves it again after authentication. Older pending receipts are encrypted when their operator next opens the app online. Sync outstanding receipts before deleting an account, clearing storage or changing devices. Sign out on shared devices. Encryption does not protect an unlocked session.

Owners can review account changes and password confirmation limits under Security. The header shows recent activity and overdue backups. The daily restore drill reconstructs saved rows in temporary tables and compares values and counts. Monitor the shop-restore-drill job in Supabase Cron. This drill does not recover Auth, Storage, receipt keys or a lost database.

Open **Security** from the account menu on any device. Staff can opt into two-step login. **My sessions** lists only the signed-in person's sessions. **Sign out other devices** keeps the current one. The failed login warning counts recent attempts in this browser only. Clearing browser storage also clears this warning. Use the Supabase Auth logs for a project-wide investigation.

### Search performance

Apply `supabase/migrations/20261215161450_search_indexes.sql` after 0014 for partial mobile numbers, addresses and past bills. Schedule index creation outside busy hours because it can block writes. The UI changes also work before the migration. Each search box keeps up to 16 results in memory for five seconds. Selecting a customer refreshes their balance from the database.

### Verification

Run `npm run check` for lint, Next.js route type generation, TypeScript, Vitest and a production build. Database tests use local PGlite. Run `npm audit` separately to check the locked dependencies against the npm registry.

### Security rollout

Apply the session controls migration before deploying the API changes. Changing a role or disabling or re-enabling a login invalidates earlier shop sessions. The person must sign in again, including on shared devices. Server checks run on protected requests. An open tab also checks when visible, after reconnection and once a minute while online. Previously displayed data on a disconnected device cannot be remotely erased. Lock the device when unattended.

The app enforces the following per-account limits across devices. They are operational defaults for this shop. Successful requests also count. Supabase applies separate authentication limits.

| Operation | Allowance |
| --- | --- |
| Password confirmations for team changes | 10 per 5 minutes |
| Recording uploads | 20 per minute |
| Transcriptions | 12 per minute |
| Supplier file uploads | 36 files per minute |
| Supplier scans | 24 files per minute |

When a limit is reached, the API returns HTTP 429 with the wait time in seconds. Check actual usage before changing these defaults. Counters store the user ID, operation, window start and usage count. Normal bill saves and stock queries do not use these counters.

The Dependabot configuration proposes weekly npm upgrades on GitHub after merging into the default branch. Review and test updates before merging. Configure repository security alerts separately.

Apply the audited roles migration before deploying the role management route. Owner changes require password confirmation, a server-only database call and a successful audit entry in the same transaction.

For a new project, verify that `NEXT_PUBLIC_SUPABASE_URL` and the server key point to the intended database. Run `node --env-file=.env --import tsx scripts/secure-storage.ts` after creating both private buckets. This configures and checks upload restrictions through the Storage API. Recordings and supplier documents have a 20 MiB limit per file. Supplier photos have a 6 MiB application limit after resizing. Existing files are preserved.

The production content security policy allows the configured Supabase origin for API calls and private previews. Rebuild when changing that origin. Static Next.js pages use inline bootstrap scripts, so the policy still permits inline scripts and restricts external sources and event attributes.

### Counter and reports

- Open the app while online before using **New Bill → Quick counter**. Keep the signed-in tab open during an outage. The counter uses a stock snapshot for paid cash or UPI walk-ins at MRP. Pending receipts use browser storage on this device, scoped to the signed-in operator. Do not clear site data before synchronization. Reconnect with the same login. The server checks prices and stock before assigning a final bill number. Resolve any conflicts in the pending list before billing again.
- Stock scanning and the history, rack and barcode finder are temporarily disabled. To restore the controls and camera permission, set `NEXT_PUBLIC_STOCK_SCANNING=true` before building. Existing stock history and codes are preserved.
- Open an individual **Past Bill** to inspect gross profit and changes recorded after tracking was enabled. Missing historical costs use the current catalog cost as an estimate. These owner-only details are excluded from the customer printout.
- In **Dashboard**, daily closing calculates cash differences from the opening and counted amounts entered for that session. Reorder suggestions use 30 days of sales. Age measures days since the last sale or item creation. In **Customers**, the actions menu prepares a WhatsApp reminder for a positive balance. Verify the amount before sending.

### Daily database snapshots

On hosted Supabase the scheduled job `verified-shop-backup` runs at 02:00 India time and keeps seven verified daily snapshots in `private.shop_archives`. Owners can see the latest verification in Security. Only trusted database administrators can read archive contents. If the latest date is stale, check Supabase Cron run history. After resolving the error, run `select private.backup_shop();` as the database administrator. It skips an already verified day. Environments without pg_cron require a separate scheduler.

Each run reads public and private application tables in one snapshot, restores the rows into temporary typed tables and compares all values and counts. The check does not exercise a production cutover. The snapshots do not contain Supabase Auth users, passwords, Storage objects or database roles. They share the project and cannot recover a lost project.

For recovery, first preserve the current database. Sync pending receipts before cutover. If that is impossible, a trusted administrator must securely transfer the original receipt_vault keys with the same member IDs before the new service accepts logins. Keep keys out of application archives and logs. Test that pending receipts open before retiring the original database. Use an isolated database with matching migrations, import the selected snapshot into an isolated staging schema, and rebuild the required rows with `jsonb_populate_recordset` using each table's type. Compare counts, invoice totals, stock movements and account balances. Reconcile Auth IDs, generated columns, identity sequences, foreign keys and trigger side effects before any approved production restore.

### Environment variables
| Var | Where from |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project settings → API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API Keys → publishable (`sb_publishable_…`) |
| `SUPABASE_SECRET_KEY` | Supabase → API Keys → secret (`sb_secret_…`), **server only** |
| `GEMINI_API_KEY` | aistudio.google.com |
| `GROQ_API_KEY` | console.groq.com |
| `CRON_SECRET` | any random string (protects the cleanup cron route) |

Tunable behaviour (audio retention days, bitrate, min qty, and so on) lives in `lib/config.ts`.

> To test recording on a phone, use HTTPS: either a Vercel preview URL, or `npm run dev -- --experimental-https` on your LAN.

## Deployment (Vercel)
1. Push to a GitHub repo under a **personal** account (Vercel Hobby needs this).
2. Import the repo in Vercel and add the env vars.
3. `vercel.json` defines the daily cron (`/api/cron/cleanup`) that deletes old audio.
4. ⚠ The Vercel Hobby plan is for non-commercial use. Review this before running the shop on it (see PLAN.md → Risks).

## Project docs
- [CLAUDE.md](CLAUDE.md): architecture, rules and conventions for contributors and AI assistants
- [WORKFLOW.md](WORKFLOW.md): counter flow, session states, learning loop, dashboard
- [PLAN.md](PLAN.md): decisions, risks and phased roadmap
- `reports/`: research on free speech and AI tools and the hosting stack
