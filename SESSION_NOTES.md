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
| 4 | Trip mode — trips table, trip member roster, per-bill payer, running balances per currency, manual-rate settlement with suggested transfers | ✅ Done (uncommitted) |

**All phases (1–4) are implemented. ~45 files uncommitted — commit before starting any new phase.**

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

## Phase 4 — Trip mode (done)
- **Model:** trips are signed-in only. `trips` (owner, name, base_currency, status active|settled, `settled_rates` jsonb) + `trip_members` roster (unique trip_id+display_name, optional user_id) + `bills.trip_id`/`bills.payer_member_id` + `participants.trip_member_id` (migration `0003_trips.sql`, applied via pooler).
- **Identity anchor:** participants in trip bills reference roster members, so balances are exact across bills. Payer is credited the bill total; each participant charged their `splitBill` share → per-member per-currency net.
- **APIs:** `GET/POST /api/trips`, `GET/PATCH/DELETE /api/trips/[id]` (delete blocked while bills exist), `GET/POST/DELETE /api/trips/[id]/members` (rename syncs participant labels; remove blocked if payer/participant), `POST/DELETE /api/trips/[id]/settle` (preview|confirm with manual rates; confirm saves rates + flips to settled; DELETE reopens), `POST/DELETE /api/trips/[id]/share` (create/regenerate/revoke trip share token).
- **Libs/UI:** `src/lib/settle.ts` (convertToBase, greedy `suggestTransfers` — largest creditor matched first; 9 tests), `/trips` list + create form, `/trips/[id]` detail (roster editor, bill list, running balances, settlement panel), TripSelector in BillStep (trip + payer dropdowns), PeopleStep rebuilds participants from the roster in trip mode (read-only names), SummaryStep payload carries `trip_id`/`payer_member_id`/`participant_trip_members`. History page excludes trip bills (`isNull(bills.tripId)`).
- **E2E verified:** admin user → create trip w/ 2 members → save trip bill (payer Alice) → balances Alice +1500 / Bob −1500 → settle preview suggests Bob→Alice 1500 → user cleanup. Note: if the user's own dev server already occupies port 3000, start yours on another port and point scripts at it.

## Phase 4 post-review fixes (same session)
1. **Member count bug:** Drizzle `sql<number>\`(select count(*) ...)\` template subqueries in a `.select()` projection **silently returned 0** against this driver/setup. Replaced with two grouped `count(*)::int` queries (tripMembers/bills by `inArray(tripId, ids)`) merged in JS — in both `/api/trips` GET and the `/trips` page. Don't reintroduce sql-template correlated subqueries in projections.
2. **Top navigation:** `src/components/TopNav.tsx` (New bill / My bills / Trip mode with active state) now on `/`, `/history`, `/trips` headers; removed the per-page ad-hoc links + home trip card.
3. **Trip sharing:** `trips.share_token` column (applied live via ALTER), `POST/DELETE /api/trips/[id]/share`, and a read-only token-capability shared view at **`/t/[token]`** (members, bills, balances, settled transfers — no sign-in). Owner UI: `TripShareControls` card on the trip detail page (copy / regenerate / revoke). E2E verified: token create → anonymous 200 render → bad token + revoked show "invalid or was revoked".
4. **Transaction-record extraction:** the single ILMU Vision call now classifies the image (`type: receipt | transaction | unknown`) via a unified prompt. Transactions (TNG/bank/card screenshots) return `{ kind: "transaction", bill_name, amount_cents, currency, date }` → BillStep calls `store.loadTransactionBill` (single full-amount item, pre-filled merchant name) + amber review notice; `kind: "unknown"` shows a neutral hint and leaves the wizard untouched (200, not 502). `normalizeTransactionExtraction` handles ILMU key variants (merchant/recipient/payee, flat or nested transaction_details, string amounts like "RM 32.50"); extend it when new shapes appear. **Date parsing is deliberately conservative**: only ISO and textual month names are trusted; ambiguous numeric dates (DD/MM/YYYY vs MM/DD/YYYY) are dropped to null rather than guessed. Normalizer tests live in `src/lib/extract.test.ts` — run new ILMU shape variants through them, not the live API.
5. **Trip collaboration (phase 4.5):** migration `0004_trips_collab.sql` (applied) adds `trips.allow_collaboration` (owner switch), `trip_members.role` ('viewer'|'collaborator'), and a partial unique index `(trip_id, user_id) where user_id is not null` — one claimed slot per user per trip. Permission helper `src/lib/tripAuth.ts`: `tripPermission` (owner/collaborator/viewer/guest) + `billAccessLevel` (owner/collaborator/viewer for a bill; trips are the only multi-user edit context). **Trip bills are created from `/trips/[id]/new`, never the generic wizard** — TripSelector was removed from BillStep; participants are always roster members (checkbox selection), so identities can't drift. Roster creation: name + member_count → N placeholder slots ("Member 2..N"), owner auto-claims slot 1 with their profile name. Join flow: share link `/t/[token]` → signed-in user claims an unclaimed slot (`POST /api/trips/[id]/claim`; placeholder slots renameable at claim time, pre-named slots get a confirm popup — placeholder regex `/^Member \d+$/`). Claim binds `trip_members.user_id`, role starts viewer. Owner-only: roster structure (members route: add/rename/set_role/unbind), roles, unbind (releases slot → placeholder), share link, settlement, confirm. Collaborator (switch on + role): add bills via `/trips/[id]/new` (payer any member, default own), edit assignments on any trip bill (`/assign`, `/collab` polling), view receipts (receipt route allows any trip member), rename own member. Viewers/guests read-only. **Trip bills expire in 6 months** (SIX_MONTHS_MS in POST /api/bills), normal bills keep 7 days. E2E (16 checks, temp script deleted): slots/claim/double-claim/deny-matrix/switch-demote/expiry all verified. Gotcha: Drizzle select rows use camelCase keys (`userId`, `displayName`) — E2E scripts must not assume snake_case; client-component props can't include functions from server components (use `window.location.reload()` instead of an `onChanged` callback).

## Next ideas (not started)
- Trip share/collaboration (trip-level share tokens), receipt-per-trip-bill UX polish, claimed-user linking on trip members (`trip_members.user_id` is reserved for this).
