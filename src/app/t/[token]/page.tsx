import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { getDb } from "@/db";
import {
  billItems,
  bills,
  itemAssignments,
  participants,
  tripMembers,
  trips,
} from "@/db/schema";
import { splitBill } from "@/lib/split";
import { settleTrip } from "@/lib/settle";
import { formatCents } from "@/lib/money";
import { SHARE_TOKEN_PATTERN } from "@/lib/shareToken";
import TripJoinPanel from "@/components/TripJoinPanel";
import type { Bill, ItemAssignment } from "@/lib/bill";

export const dynamic = "force-dynamic";

/**
 * Read-only shared trip view, token-as-capability (like /s/[token] for
 * bills). Friends with the link see members, bills, and balances — no
 * sign-in, no editing.
 */
export default async function SharedTripPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!SHARE_TOKEN_PATTERN.test(token)) {
    return <TripNotFound />;
  }

  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(eq(trips.shareToken, token))
    .limit(1);
  if (!trip) {
    return <TripNotFound />;
  }

  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id))
    .orderBy(asc(tripMembers.sortOrder));
  const tripBills = await db
    .select()
    .from(bills)
    .where(eq(bills.tripId, trip.id))
    .orderBy(asc(bills.createdAt));

  const memberById = new Map(members.map((m) => [m.id, m]));
  const perMember = new Map<string, Record<string, number>>(
    members.map((m) => [m.id, {}]),
  );

  const billRows: Array<{
    id: string;
    name: string;
    currency: string;
    totalCents: number;
    status: string;
    createdAt: string;
    payerName: string | null;
  }> = [];

  for (const bill of tripBills) {
    const [items, billParticipants] = await Promise.all([
      db
        .select()
        .from(billItems)
        .where(eq(billItems.billId, bill.id))
        .orderBy(asc(billItems.sortOrder)),
      db
        .select()
        .from(participants)
        .where(eq(participants.billId, bill.id))
        .orderBy(asc(participants.sortOrder)),
    ]);
    const itemIds = items.map((i) => i.id);
    const assignmentRows = itemIds.length
      ? await db
          .select()
          .from(itemAssignments)
          .where(inArray(itemAssignments.itemId, itemIds))
      : [];

    const clientBill: Bill = {
      id: bill.id,
      owner_id: bill.ownerId,
      name: bill.name,
      currency: bill.currency,
      tax_cents: bill.taxCents,
      service_charge_cents: bill.serviceChargeCents,
      adjustment_cents: bill.adjustmentCents,
      tax_inclusive: bill.taxInclusive,
      total_cents: bill.totalCents,
      status: bill.status as Bill["status"],
      trip_id: bill.tripId,
      payer_member_id: bill.payerMemberId,
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        price_cents: i.priceCents,
        split_all: i.splitAll,
        sort_order: i.sortOrder,
      })),
      participants: billParticipants.map((p) => ({
        id: p.id,
        display_name: p.displayName,
        user_id: p.userId,
        is_claimed: p.isClaimed,
        sort_order: p.sortOrder,
        trip_member_id: p.tripMemberId,
      })),
      created_at: bill.createdAt.toISOString(),
      updated_at: bill.updatedAt.toISOString(),
    };
    const assignments: ItemAssignment = {};
    for (const row of assignmentRows) {
      (assignments[row.itemId] ??= []).push(row.participantId);
    }
    const result = splitBill(clientBill, assignments);

    for (const split of result.splits) {
      const p = billParticipants.find((bp) => bp.id === split.participantId);
      if (!p?.tripMemberId) continue;
      const cur = perMember.get(p.tripMemberId);
      if (cur) cur[bill.currency] = (cur[bill.currency] ?? 0) - split.total_cents;
    }
    if (bill.payerMemberId) {
      const cur = perMember.get(bill.payerMemberId);
      if (cur) cur[bill.currency] = (cur[bill.currency] ?? 0) + bill.totalCents;
    }

    billRows.push({
      id: bill.id,
      name: bill.name,
      currency: bill.currency,
      totalCents: bill.totalCents,
      status: bill.status,
      createdAt: bill.createdAt.toISOString(),
      payerName: memberById.get(bill.payerMemberId ?? "")?.displayName ?? null,
    });
  }

  const { balances, transfers } = settleTrip(
    members.map((m) => ({
      memberId: m.id,
      byCurrency: perMember.get(m.id) ?? {},
    })),
    {
      [trip.baseCurrency]: 1,
      ...(trip.settledRates as Record<string, number> | null ?? {}),
    },
  );
  const nameOf = (memberId: string) =>
    memberById.get(memberId)?.displayName ?? "Unknown";

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <p className="text-xs text-slate-400">Shared trip · read-only</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">
        {trip.name || "Untitled trip"}
      </h1>
      <p className="mt-1 text-xs text-slate-400">
        Base currency {trip.baseCurrency} ·{" "}
        {trip.status === "settled" ? "settled" : "active"} · {members.length}{" "}
        members · {billRows.length} bills
      </p>

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">Members</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {members.map((m) => (
            <li
              key={m.id}
              className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800"
            >
              {m.displayName}
            </li>
          ))}
          {members.length === 0 && (
            <li className="text-sm text-slate-400">No members yet.</li>
          )}
        </ul>
      </section>

      <TripJoinPanel
        tripId={trip.id}
        slots={members.map((m) => ({
          id: m.id,
          display_name: m.displayName,
          claimed: m.userId !== null,
          isPlaceholder: /^Member \d+$/.test(m.displayName),
        }))}
      />

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">
          Bills ({billRows.length})
        </h2>
        {billRows.length === 0 ? (
          <p className="mt-2 rounded-xl bg-white p-4 text-sm text-slate-400 shadow-sm">
            No bills in this trip yet.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {billRows.map((bill) => (
              <li key={bill.id} className="rounded-xl bg-white p-4 shadow-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-sm font-medium">
                    {bill.name || "Untitled bill"}
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {bill.currency} {formatCents(bill.totalCents)}
                  </p>
                </div>
                <p className="text-xs text-slate-400">
                  {new Date(bill.createdAt).toLocaleDateString()} ·{" "}
                  {bill.payerName ? `paid by ${bill.payerName}` : "no payer"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">Balances</h2>
        {balances.length === 0 ? (
          <p className="mt-2 rounded-xl bg-white p-4 text-sm text-slate-400 shadow-sm">
            All square — nothing owed.
          </p>
        ) : (
          <ul className="mt-2 rounded-xl bg-white p-4 shadow-sm">
            {balances.map((b) => (
              <li
                key={b.memberId}
                className="flex items-baseline justify-between py-1.5 text-sm"
              >
                <span className="truncate">{nameOf(b.memberId)}</span>
                <span
                  className={`font-semibold tabular-nums ${
                    b.cents < 0 ? "text-red-600" : "text-emerald-700"
                  }`}
                >
                  {trip.baseCurrency} {formatCents(b.cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {trip.status === "settled" && transfers.length > 0 && (
        <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">
            Settlement — who pays whom
          </h2>
          <ul className="mt-2 text-sm">
            {transfers.map((t, i) => (
              <li key={i} className="py-1">
                <span className="font-medium">{nameOf(t.fromMemberId)}</span> pays{" "}
                <span className="font-medium">{nameOf(t.toMemberId)}</span>{" "}
                <span className="tabular-nums">
                  {trip.baseCurrency} {formatCents(t.cents)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-6 text-center text-xs text-slate-400">
        Split with <Link href="/" className="underline">Bill Splitter</Link>
      </p>
    </main>
  );
}

function TripNotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-4">
      <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 shadow-sm">
        This trip link is invalid or was revoked by the owner.
      </p>
    </main>
  );
}
