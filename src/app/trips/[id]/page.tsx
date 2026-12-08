import { redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import {
  billItems,
  bills,
  itemAssignments,
  participants,
  tripMembers,
  trips,
  users,
} from "@/db/schema";
import { splitBill } from "@/lib/split";
import { settleTrip } from "@/lib/settle";
import { formatCents } from "@/lib/money";
import { tripPermission } from "@/lib/tripAuth";
import type { Bill, ItemAssignment } from "@/lib/bill";
import TripMembersEditor from "@/components/TripMembersEditor";
import TripSettlement from "@/components/TripSettlement";
import TripShareControls from "@/components/TripShareControls";
import TripCollaborationCard from "@/components/TripCollaborationCard";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function TripDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/signin?next=%2Ftrips%2F${id}`);

  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(and(eq(trips.id, id), eq(trips.ownerId, user.id)))
    .limit(1);
  if (!trip) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
        <p className="rounded-xl bg-white p-4 text-sm text-slate-500 shadow-sm">
          Trip not found.
        </p>
      </main>
    );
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

  // Reconstruct each bill and net per member per currency (payer credited
  // the bill total; each participant charged their split).
  const perMember = new Map<string, Record<string, number>>(
    members.map((m) => [m.id, {}]),
  );
  const memberById = new Map(members.map((m) => [m.id, m]));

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
    { [trip.baseCurrency]: 1, ...(trip.settledRates as Record<string, number> | null ?? {}) },
  );

  const nameOf = (memberId: string) =>
    memberById.get(memberId)?.displayName ?? "Unknown";

  // Claimed-by identities for the collaboration card (owner view).
  const claimedUserIds = members.map((m) => m.userId).filter((v): v is string => v !== null);
  const claimerProfiles = claimedUserIds.length
    ? await db
        .select({ id: users.id, email: users.email, displayName: users.displayName })
        .from(users)
    : [];
  const claimerById = new Map(claimerProfiles.map((u) => [u.id, u]));
  const permission = tripPermission(trip, members, user.id);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">
          {trip.name || "Untitled trip"}
        </h1>
        <a href="/trips" className="text-xs font-medium text-emerald-700 hover:underline">
          ← All trips
        </a>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Base currency {trip.baseCurrency} ·{" "}
        {trip.status === "settled" ? "settled" : "active"}
        {permission === "collaborator" && " · you can edit"}
      </p>

      {permission === "owner" || permission === "collaborator" ? (
        <a
          href={`/trips/${trip.id}/new`}
          className="mt-4 w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-center text-sm font-semibold text-white"
        >
          + Add bill
        </a>
      ) : null}

      <TripShareControls tripId={trip.id} initialToken={trip.shareToken} />

      {permission === "owner" && (
        <TripCollaborationCard
          tripId={trip.id}
          allowCollaboration={trip.allowCollaboration}
          members={members.map((m) => ({
            id: m.id,
            display_name: m.displayName,
            role: m.role,
            claimed_by: m.userId
              ? claimerById.get(m.userId)?.displayName || claimerById.get(m.userId)?.email || null
              : null,
            is_owner: m.userId === trip.ownerId,
          }))}
        />
      )}

      <TripMembersEditor tripId={trip.id} members={members.map((m) => ({
        id: m.id,
        display_name: m.displayName,
      }))} />

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">
          Bills ({billRows.length})
        </h2>
        {billRows.length === 0 ? (
          <p className="mt-2 rounded-xl bg-white p-4 text-sm text-slate-400 shadow-sm">
            No bills in this trip yet. Start a new bill and pick this trip in the
            wizard.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {billRows.map((bill) => (
              <li key={bill.id} className="rounded-xl bg-white p-4 shadow-sm">
                <Link href={`/history/${bill.id}`} className="block">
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
                    {bill.payerName ? `paid by ${bill.payerName}` : "no payer"} ·{" "}
                    {bill.status}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">Running balances</h2>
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
        <p className="mt-1 text-xs text-slate-400">
          Positive = is owed money. Negative = owes. Multi-currency bills are
          converted with the settlement rates below.
        </p>
      </section>

      <TripSettlement
        tripId={trip.id}
        baseCurrency={trip.baseCurrency}
        status={trip.status}
        currencies={[...new Set(tripBills.map((b) => b.currency))]}
      />

      {trip.status === "settled" && transfers.length > 0 && (
        <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">Settled transfers</h2>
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
    </main>
  );
}
