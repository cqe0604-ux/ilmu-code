# Bill Splitter

Split any Malaysian bill exactly — down to the last sen. Upload a receipt photo, AI extracts the items, you assign people, everyone pays their exact share.

Mobile-first web app built with Next.js (App Router, TypeScript) + Tailwind CSS. Receipt extraction uses the ILMU Vision API (`ilmu-vision-v1.3`).

> This replaces the original Python/Streamlit prototype, kept in [`legacy/`](legacy/) (`app.py`, `backend/`, `requirements.txt`, `test_code/`) for reference.

## Requirements

- Node.js 18+ (developed on Node 26)
- An ILMU API key

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure the API keys
cp .env.example .env
# then edit .env and set:
#   ILMU_API_KEY                 — receipt extraction (https://api.ilmu.ai/v1)
#   NEXT_PUBLIC_SUPABASE_URL     — Supabase Project Settings → API
#   NEXT_PUBLIC_SUPABASE_ANON_KEY
#   SUPABASE_SERVICE_ROLE_KEY
#   DATABASE_URL                 — Supabase Settings → Database → URI
#   CRON_SECRET                  — any random string (protects the cleanup job)

# 3. Apply the database schema
#    Open Supabase → SQL Editor → New query, paste supabase/migrations/0001_init.sql, Run.

# 4. Enable auth providers
#    Auth → Providers: Email (on by default). For Google OAuth, create an
#    OAuth client at console.cloud.google.com and set the authorized redirect
#    URI to https://<project>.supabase.co/auth/v1/callback, then paste the
#    client ID/secret into the Google provider settings.

# 5. Run the dev server
npm run dev
```

Open http://localhost:3000 in your browser.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server on port 3000 |
| `npm run build` | Production build (also runs the TypeScript check) |
| `npm run start` | Serve the production build |
| `npm run test` | Run the money/splitting unit tests (Vitest) |
| `npm run typecheck` | TypeScript check only |

## How it works

1. **Bill** — upload a receipt (JPEG/PNG). The image is resized in your browser (max 1280px, JPEG) before being sent to `POST /api/extract-receipt`, which calls ILMU Vision. Images are sent to a third-party AI service for extraction; if you save the bill, the image is stored privately (Supabase Storage) alongside it so you can review the original later — the detail page shows a "Display the original image" link, and deleting the bill deletes the image. You can also add items manually. Tax, service charge, and rounding/discount are edited as exact amounts, with a 6% SST quick-fill and a custom service-charge percentage input.
2. **People** — rename, add, and remove participants (defaults to `Anonymous A`, `Anonymous B`, …).
3. **Assign** — every item is split equally among everyone by default; tap names to include/exclude per item.
4. **Summary** — each person's exact amount owed. Quantities > 1 are expanded into single-unit rows so individuals can claim them.

All money is stored and computed as integer sen — never floats. Extras (service charge, rounding, tax when not tax-inclusive) are distributed proportionally with largest-remainder rounding, so the sum of everyone's share always equals the bill total exactly.

## Project layout

```
src/
├── app/
│   ├── api/extract-receipt/route.ts   # ILMU Vision endpoint (rate-limited, 5MB cap)
│   ├── layout.tsx / page.tsx / globals.css
├── components/
│   ├── Wizard.tsx                     # 4-step flow + progress bar
│   └── steps/                         # Bill / People / Assign / Summary
├── lib/
│   ├── bill.ts                        # Bill data shape (mirrors future DB schema)
│   ├── money.ts                       # Integer-sen helpers + proportional distribution
│   ├── split.ts                       # Splitting math
│   ├── extract.ts                     # Receipt normalization + post-processing rules
│   ├── resizeImage.ts                 # Client-side image compression
│   ├── rateLimit.ts                   # In-memory per-IP rate limiter
│   └── currencies.ts
├── store/
│   └── useBillStore.ts                # Zustand wizard state
└── lib/split.test.ts                  # Vitest unit tests
```

## Notes

- Malaysian receipts are usually **tax-inclusive** (e.g. SST @ 6% printed at the bottom is already inside item prices). The app detects this and avoids double-adding tax.
- If the computed total doesn't match the printed total, the review screen shows a mismatch warning — extraction is AI output and always editable.
- The extraction route sets `maxDuration = 120` (ILMU Vision took ~65s on an unresized receipt during testing). Note that Vercel **Hobby** caps serverless functions at 60s, so use Vercel Pro or a Node server for deployment.
- Roadmap: Phases 1–3.5 done (guest wizard, auth + saving + history, share-link collaboration, draft-invite + owner editor + overflow cap). **Phase 4 (trip mode) is next.** See `SESSION_NOTES.md` for a full handoff summary.

## Phase notes

### Phase 2 — Supabase + Drizzle (auth, saving, history) ✅

- **Schema:** `supabase/migrations/0001_init.sql` — apply once in the Supabase SQL editor. A trigger auto-creates a `users` profile row for every new auth user; RLS policies restrict everything to the bill owner. `0002_receipt_images.sql` adds the receipt image column + private `receipt-images` Storage bucket.
- **Auth:** Email/password + Google OAuth via Supabase Auth. `/auth/signin` (supports `?next=`), `/auth/callback` exchanges the OAuth code, `/auth/signout` logs out. `src/middleware.ts` refreshes sessions on every request. The signed-in user's name is prefilled as the first participant in the People step.
- **Saving:** the wizard's bill is POSTed as multipart form data (bill JSON + optional receipt image) to `POST /api/bills`, which maps temp ids to DB rows in one transaction, stores the image in the private `receipt-images` bucket, sets `status` (`draft` or `unsettled`) and `expires_at = now() + 7 days`. The guest bill survives the sign-in redirect via sessionStorage.
- **Receipt images:** saved bills keep their original (resized) receipt in private Supabase Storage, path `<billId>/<uuid>.jpg`. The bill detail page shows only a muted "Display the original image" link — clicking it fetches a 5-minute signed URL and reveals the image inline; deleting the bill removes the object.
- **History:** `/history` splits bills into *Active* (expires in 7 days, incl. drafts with a badge) and *Archived/Settled* (permanent). Actions: mark settled, reopen a settled bill (restores a fresh 7-day expiry), archive (clears `expires_at`), delete. Each bill opens a detail page (`/history/[id]`) with the full split, items, people, charges, and the receipt disclosure.
- **Cleanup:** `GET /api/cron/cleanup` (Bearer `CRON_SECRET`) deletes expired unsettled bills; `vercel.json` schedules it daily at 03:00 UTC.
- **DB access:** Drizzle (`src/db/schema.ts`) over `DATABASE_URL`. Note: if your network resolves `db.<ref>.supabase.co` to IPv6-only, use the Supabase **pooler** connection string (Settings → Database → Connection pooling) in `DATABASE_URL`.

### Phase 3 — Share-link collaboration ✅

- **Sharing:** owners create/revoke share links on the bill detail page's "Share & confirm" card. Anyone with the link (`/s/<token>`) can tap item chips, claim an open participant slot (persisted in localStorage per link), and rename their own slot — no account needed. The view polls every 4s.
- **Confirm & stale banner:** the owner can "Confirm & lock split", storing a summary snapshot with `based_on_version`. When collaborators edit assignments afterwards (`assignments_version` advances), the shared view shows "Summary isn't up to date — contact [owner]".

### Phase 3.5 — Owner editing, invite-first flow, overflow & removal ✅

- **Invite-first flow:** signed-in owners can tap "Invite friends (saves a draft)" at the People or Assign step — the bill is saved as a **draft**, a link is generated immediately, and further wizard edits sync to the draft (debounced ~1s) so collaborators see setup changes live. Drafts show a badge in My bills; "Save & finalize" at Summary turns a draft into a real bill. The owner's wizard also polls for collaborator edits (claims, assignments) while on People/Assign, so both directions stay in sync.
- **Owner powers:** the detail page's "Edit assignments" editor gives the owner the same chip UI as collaborators plus participant management (add, unclaim, rename, remove) — all version-bumped and reflected in the shared view within 4s.
- **Overflow cap:** when all participant slots are claimed, extra visitors get a read-only view ("all N slots taken — ask the owner to add you"); the owner adds slots in one tap from the assignment editor.
- **Removal:** if the owner removes a participant, that visitor sees "You've been removed from this bill" on their next poll and drops to read-only (they can re-claim if a slot is re-added).

### Phase 4 — Trip mode ⬜ (next)

`trips` containing multiple `bills`, each bill with a `payer_participant_id`, running balances per currency, optional manual settlement exchange rate at trip end (no live FX API). See `SESSION_NOTES.md` for the full handoff summary and design considerations.
