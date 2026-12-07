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

1. **Bill** — upload a receipt (JPEG/PNG). The image is resized in your browser (max 1280px, JPEG) before being sent to `POST /api/extract-receipt`, which calls ILMU Vision. Images are discarded immediately after extraction — never stored. You can also add items manually. Tax, service charge, and rounding/discount are edited as exact amounts, with `6%` / `10%` quick-fill buttons.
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
- Roadmap: ~~Phase 2~~ Supabase + Drizzle (auth, saving, 7-day history) — done; Phase 3 adds share-link collaboration, Phase 4 adds trip mode.

## Phase 2 notes (Supabase + Drizzle)

- **Schema:** `supabase/migrations/0001_init.sql` — apply once in the Supabase SQL editor. A trigger auto-creates a `users` profile row for every new auth user; RLS policies restrict everything to the bill owner.
- **Auth:** Email/password + Google OAuth via Supabase Auth. `/auth/signin` (supports `?next=`), `/auth/callback` exchanges the OAuth code, `/auth/signout` logs out. `src/middleware.ts` refreshes sessions on every request.
- **Saving:** the wizard's bill shape is POSTed as-is to `POST /api/bills`, which maps temp ids to DB rows in one transaction and sets `expires_at = now() + 7 days`. The guest bill survives the sign-in redirect via sessionStorage.
- **History:** `/history` splits bills into *Active* (expires in 7 days) and *Archived/Settled* (permanent). Actions: mark settled, archive (clears `expires_at`), delete.
- **Cleanup:** `GET /api/cron/cleanup` (Bearer `CRON_SECRET`) deletes expired unsettled bills; `vercel.json` schedules it daily at 03:00 UTC.
- **DB access:** Drizzle (`src/db/schema.ts`) over `DATABASE_URL`. Note: if your network resolves `db.<ref>.supabase.co` to IPv6-only, use the Supabase **pooler** connection string (Settings → Database → Connection pooling) in `DATABASE_URL`.
