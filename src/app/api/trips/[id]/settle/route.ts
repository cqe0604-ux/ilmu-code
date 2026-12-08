import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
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
import type { Bill, ItemAssignment } from "@/lib/bill";

type Ctx = { params: Promise<{ id: string }> };

const settleSchema = z.object({
  action: z.enum(["preview", "confirm"]),
  /** currency -> manual rate multiplier into the base currency. */
  rates: z.record(z.string(), z.number().positive()).default({}),
});

/**
 * Compute (preview) or commit (confirm) the trip settlement.
 * Rates are manual — no live FX. Confirm stores the rates + flips the trip
 * to `settled`; the same route with action `reopen`-style behaviour lives in
 * the trip PATCH via clearing settled state is done by POST settle reopen.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = settleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid settle payload." }, { status: 400 });
  }
  const { action, rates: rawRates } = parsed.data;

  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(and(eq(trips.id, id), eq(trips.ownerId, user.id)))
    .limit(1);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id))
    .orderBy(asc(tripMembers.sortOrder));
  const memberById = new Map(members.map((m) => [m.id, m]));

  // Recompute balances live from every trip bill.
  const tripBills = await db
    .select()
    .from(bills)
    .where(eq(bills.tripId, trip.id))
    .orderBy(asc(bills.createdAt));

  const perMember: Array<{ memberId: string; byCurrency: Record<string, number> }> =
    members.map((m) => ({ memberId: m.id, byCurrency: {} }));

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
      const bucket = perMember.find((m) => m.memberId === p.tripMemberId);
      if (!bucket) continue;
      bucket.byCurrency[bill.currency] =
        (bucket.byCurrency[bill.currency] ?? 0) - split.total_cents;
    }
    if (bill.payerMemberId) {
      const bucket = perMember.find((m) => m.memberId === bill.payerMemberId);
      if (bucket) {
        bucket.byCurrency[bill.currency] =
          (bucket.byCurrency[bill.currency] ?? 0) + bill.totalCents;
      }
    }
  }

  // Rate table: base currency = 1; anything else must be provided manually.
  const rates: Record<string, number> = { [trip.baseCurrency]: 1, ...rawRates };
  const { balances, transfers } = settleTrip(perMember, rates);

  const named = balances.map((b) => ({
    memberId: b.memberId,
    displayName: memberById.get(b.memberId)?.displayName ?? "Unknown",
    cents: b.cents,
  }));
  const namedTransfers = transfers.map((t) => ({
    fromMemberId: t.fromMemberId,
    fromName: memberById.get(t.fromMemberId)?.displayName ?? "Unknown",
    toMemberId: t.toMemberId,
    toName: memberById.get(t.toMemberId)?.displayName ?? "Unknown",
    cents: t.cents,
  }));

  if (action === "preview") {
    return NextResponse.json({
      baseCurrency: trip.baseCurrency,
      balances: named,
      transfers: namedTransfers,
    });
  }

  // Confirm: persist the manual rates + flip the trip to settled.
  await db
    .update(trips)
    .set({ status: "settled", settledRates: rates })
    .where(eq(trips.id, trip.id));
  return NextResponse.json({
    baseCurrency: trip.baseCurrency,
    balances: named,
    transfers: namedTransfers,
    status: "settled",
  });
}

/** Reopen a settled trip back to active (clears stored rates). */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(and(eq(trips.id, id), eq(trips.ownerId, user.id)))
    .limit(1);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }
  await db
    .update(trips)
    .set({ status: "active", settledRates: null })
    .where(eq(trips.id, trip.id));
  return NextResponse.json({ ok: true });
}
