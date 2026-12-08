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
import type { Bill, ItemAssignment } from "@/lib/bill";

async function loadOwnedTrip(tripId: string, userId: string) {
  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(and(eq(trips.id, tripId), eq(trips.ownerId, userId)))
    .limit(1);
  return trip ?? null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  const db = getDb();
  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id))
    .orderBy(asc(tripMembers.sortOrder));

  const tripBills = await db
    .select()
    .from(bills)
    .where(eq(bills.tripId, trip.id))
    .orderBy(bills.createdAt);

  // Reconstruct each bill like the history detail page does, run splitBill,
  // and net per member per currency. Bill participants carry tripMemberId.
  const memberIds = new Set(members.map((m) => m.id));
  const balances: Record<string, Record<string, number>> = {};
  for (const memberId of memberIds) balances[memberId] = {};

  const billSummaries: Array<{
    id: string;
    name: string;
    currency: string;
    totalCents: number;
    status: string;
    createdAt: Date;
    payerMemberId: string | null;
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

    // Client-shape Bill for splitBill (see history/[id] page pattern).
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
    const payerMember = members.find((m) => m.id === bill.payerMemberId);

    // Every participant's share is charged to their trip member; the payer
    // effectively fronts the whole bill, so credit the payer the bill total.
    for (const split of result.splits) {
      const p = billParticipants.find((bp) => bp.id === split.participantId);
      if (!p?.tripMemberId) continue;
      const cur = balances[p.tripMemberId] ??= {};
      cur[bill.currency] = (cur[bill.currency] ?? 0) - split.total_cents;
    }
    if (payerMember) {
      const cur = balances[payerMember.id] ??= {};
      cur[bill.currency] = (cur[bill.currency] ?? 0) + bill.totalCents;
    }

    billSummaries.push({
      id: bill.id,
      name: bill.name,
      currency: bill.currency,
      totalCents: bill.totalCents,
      status: bill.status,
      createdAt: bill.createdAt,
      payerMemberId: bill.payerMemberId,
      payerName: payerMember?.displayName ?? null,
    });
  }
  // Serialize dates the same way history/[id] does.
  const serialized = billSummaries.map((b) => ({
    ...b,
    createdAt: b.createdAt instanceof Date ? b.createdAt.toISOString() : b.createdAt,
  }));

  return NextResponse.json({
    trip: {
      id: trip.id,
      name: trip.name,
      baseCurrency: trip.baseCurrency,
      status: trip.status,
      settledRates: trip.settledRates,
      createdAt: trip.createdAt,
    },
    members,
    bills: serialized,
    balances,
  });
}

const patchSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  base_currency: z.string().length(3).optional(),
  allow_collaboration: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid trip update." }, { status: 400 });
  }

  const db = getDb();
  await db
    .update(trips)
    .set({
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.base_currency !== undefined
        ? { baseCurrency: parsed.data.base_currency.toUpperCase() }
        : {}),
      ...(parsed.data.allow_collaboration !== undefined
        ? { allowCollaboration: parsed.data.allow_collaboration }
        : {}),
    })
    .where(eq(trips.id, trip.id));

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  const db = getDb();
  // Deleting a trip cascades to its bills — require explicit emptiness so a
  // mis-click can't wipe a whole trip's bill history.
  const [billCount] = await db
    .select({ count: bills.id })
    .from(bills)
    .where(eq(bills.tripId, trip.id))
    .limit(1);
  if (billCount) {
    return NextResponse.json(
      { error: "Trip still has bills. Delete them first." },
      { status: 409 },
    );
  }
  await db.delete(trips).where(eq(trips.id, trip.id));
  return NextResponse.json({ ok: true });
}
