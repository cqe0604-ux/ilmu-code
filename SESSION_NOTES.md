# Bill Splitter — Session Context Summary

> Handoff document written at the end of a long working session (Phases 1–3.5 complete).
> Read this first when continuing work. Last updated: 2026-12-08.

## Project

Mobile-first bill-splitting web app (replaces the retired Python/Streamlit prototype in `legacy/`).

- **Stack:** Next.js 15 App Router + TypeScript + Tailwind 4 + Zustand, Supabase (Postgres + Auth + Storage), Drizzle ORM (`postgres-js` driver), Vitest, ILMU Vision API for receipt extraction.
- **Run:** `npm install`, copy `.env.example` → `.env` and fill keys, `npm run dev` (port 3000). Tests: `npm run test` (Vitest). Typecheck: `npm run typecheck`. Build: `npm run build`.

## Phase status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Guest wizard (Bill → People → Assign → Summary), integer-sen split math, ILMU extraction, IP rate limiting | ✅ Done & committed (`Bill splitter v1`) |
| 2 | Supabase Auth (email + Google), save bills, 7-day expiry + cleanup cron, history (Active vs Archived/Settled), receipt image storage, detail page | ✅ Done (uncommitted) |
| 3 | Share links `/s/[token]`, claim/rename slots, collaborator assignment editing, `assignments_version` tracking, confirm + stale banner, 4s polling | ✅ Done (uncommitted) |
| 3.5 | Owner assignment editor + participant powers (add/unclaim/rename/remove), draft-invite flow from People/Assign steps with live sync, overflow hard cap, removal notifications, sync hardening, owner-name prefill | ✅ Done (uncommitted) |
| **4** | **Trip mode** — `trips` table containing multiple `bills`, `payer_participant_id` per bill, running balances per currency, optional manual settlement exchange rate at trip end (no live FX API) | ⬜ **NOT STARTED — next up** |

**~30 files are uncommitted (Phases 2, 3, 3.5 + UI tweaks). Commit them before starting Phase 4.**

## Key architecture facts

### Data model (`supabase/migrations/0001_init.sql`, `0002_receipt_images.sql` + `src/db/schema.ts`)
- `users` (mirror of `auth.users`, auto-created by trigger `on_auth_user_created`), `bills` (owner_id, currency, `*_cents` integer money, `tax_inclusive`, `share_token` unique, `assignments_version`, status `draft|unsettled|settled`, `expires_at`, `receipt_path`), `bill_items` (split_all bool), `participants` (user_id nullable, is_claimed), `item_assignments` (composite PK, rows only when `split_all=false`), `summaries` (snapshot JSONB, `based_on_version`).
- RLS: owner-scoped policies on all tables. **Storage bucket `receipt-images` has NO user-facing RLS** — server uses the service-role key (`src/lib/supabase/admin.ts`) for upload/signed-URL/delete, ownership checked against `bills` first. (Storage RLS policies that query `public.bills` fail because the storage role can't read public tables — do not reintroduce them.)

### Money & split math (`src/lib/money.ts`, `src/lib/split.ts`)
- All money is integer sen. Never floats.
- `splitBill(bill, assignments)`: extras (service, adjustment, tax when NOT `tax_inclusive`) distributed proportionally by largest-remainder — sum of participant totals **always equals** the bill total exactly. Unassigned items tracked as `unassigned_cents` (UI blocks Assign→Summary if any item has 0 people).
- Sign-safe distribution: negatives (discounts) work via abs-then-sign; guard for zero subtotal.

### Representation conventions (critical — past bugs lived here)
- `split_all` is **implicit**: absence of an `assignments[itemId]` entry (or a full list) means everyone. Explicit lists win over the item's `split_all` flag.
- Client wizard uses temp ids (`p_<ts>_<n>`, `i_<ts>_<n>` via `newTempId`). **After draft-save**, the store converts participant AND item temp ids to server uuids (`convertToServerBill`, `convertItemIds` — both must run; missing item conversion caused assignment clobbering).
- `POST /api/bills` maps temp→server ids **positionally by sort_order** (`mapTempToServerIds`).
- `PUT /api/bills/[id]` preserves item/participant row ids (stable references for the shared view), maps unknown (temp) payload ids positionally, derives `split_all` from the assignments map (payload flags can be stale), bumps `assignments_version` **only when split data actually changed** (prevents sync churn loop), never touches `receipt_path`/`share_token`.

### Sync model
- Shared view `/s/[token]` and owner editor `/history/[id]` poll `/collab` every 4s. Optimistic edits reconciled by `assignments_version` (in-flight items skipped).
- Owner wizard (People/Assign steps, draft mode) uses `useDraftLiveSync` — merges collaborator claims/edits into the store, skips while a debounced PUT is in flight, version-tracked.
- Stale banner: `assignments_version !== summaries.based_on_version` → "Summary isn't up to date — contact [owner]".
- Overflow: claim returns 409 `code: "slot_taken"` when no unclaimed slots; shared view shows read-only spectator mode. Removal: hard-delete participant; visitor's poll detects vanished localStorage slot → "You've been removed" banner + read-only.

### API surface
- Owner (auth + owner check): `POST /api/bills` (multipart: payload JSON + optional receipt; `status: draft|unsettled`), `PUT /api/bills/[id]`, `POST /api/bills/[id]/share` (POST create/regenerate, DELETE revoke), `POST /api/bills/[id]/confirm` (summary snapshot), `POST /api/bills/[id]/assign`, `POST /api/bills/[id]/participants` (add/unclaim/rename/remove), `GET /api/bills/[id]/collab`, `GET /api/bills/[id]/receipt` (302 → 5-min signed URL), `POST /api/bills/actions` (settle/reopen/archive/delete), `GET /api/bills/history`.
- Token-as-capability (rate-limited): `GET/POST /api/share/[token]` (GET state; POST `action: assign|claim|rename`).
- `GET /api/cron/cleanup` (Bearer `CRON_SECRET`) deletes expired unsettled bills; `vercel.json` schedules daily 03:00 UTC.
- `POST /api/extract-receipt`: ILMU Vision, see gotchas below.

## Project-specific gotchas (learned the hard way)

1. **Supabase region:** the current project (`pcycjhodceuvkhuhfxsu`) is in **Singapore** (`aws-1-ap-southeast-1.pooler.supabase.com`) — the user recreated it in Singapore after an earlier Tokyo project. `DATABASE_URL` uses the **session pooler** (port 5432) because the direct `db.*.supabase.co` host was IPv6-only on the user's network. If switching projects again: probe pooler regions if unsure, and re-apply both migrations.
2. **Drizzle driver:** use `drizzle-orm/postgres-js` with `postgres()` client (`prepare: false`, `max: 5`, idle timeouts) — NOT `drizzle-orm/node-postgres` (needs uninstalled `pg`, fails with cryptic `client.query is not a function`). Session pooler caps at 15 clients per user.
3. **ILMU Vision (`ilmu-vision-v1.3`)** returns arbitrary JSON key shapes per call (flat one call, nested `merchant_info`/`financial_summary`/`tax_details` the next). `normalizeRawExtraction` in `src/lib/extract.ts` handles the observed variants — extend it when a new shape appears. `response_format: json_object` is supported. ~5–65s latency; route `maxDuration = 120`; **Vercel Hobby caps at 60s** — use Pro or a Node server.
4. **Auth cookies in tests:** E2E scripts authenticate by setting cookie `sb-<ref>-auth-token=<URL-encoded JSON session>` directly. Signup via the anon API is rate-limited; create test users via the admin API (`SUPABASE_SERVICE_ROLE_KEY`) with `email_confirm: true`.
5. **First participant prefill:** PeopleStep auto-adds a participant named after the signed-in user (only when the list is empty). Format: Google `full_name`/`name` → email prefix.
6. **Guest bill persistence:** sessionStorage survives the sign-in redirect, but `pendingReceipt` (the File) does NOT — image must be re-uploaded if the user signs in mid-flow.
7. **Windows environment:** Git Bash is the shell; `node` needs `PATH="$PATH:/c/Program Files/nodejs"` in fresh shells. CRLF warnings on commit are harmless.

## Verification checklist before committing/merging
`npx tsc --noEmit` && `npx vitest run` (17 tests) && `npx next build`. Live E2E scripts (in `scripts/`, deleted after use) followed the pattern: admin-create user → cookie auth → exercise API → verify DB rows via `postgres` client → cleanup user + bills.

## Phase 4 — Trip mode (next)
Spec: `trips` table containing multiple `bills`; each bill gets `payer_participant_id`; track running balances per currency; optional manual settlement exchange rate at trip end (no live FX API). Suggested approach: reuse the existing bill save flow, add trip CRUD + membership, aggregate balances from `summaries` snapshots or live `splitBill` per bill. Watch out: participants are per-bill, so trips need participant identity mapping across bills (likely via `participants.user_id` for signed-in users).
