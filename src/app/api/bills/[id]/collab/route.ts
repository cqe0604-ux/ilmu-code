import { NextRequest, NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import {
  bills,
  billItems,
  itemAssignments,
  participants,
  summaries,
} from "@/db/schema";
import { billAccessLevel } from "@/lib/tripAuth";

/**
 * GET: the same collaborative state shape as /api/share/[token], but
 * owner-scoped (auth required). Powers the owner's live assignment editor.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const db = getDb();
  const [bill] = await db
    .select()
    .from(bills)
    .where(eq(bills.id, id))
    .limit(1);
  if (!bill) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }
  // Owner or trip collaborator (assignment editors poll this endpoint).
  const access = await billAccessLevel(bill, user.id);
  if (access === "viewer") {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }

  const items = await db
    .select()
    .from(billItems)
    .where(eq(billItems.billId, id))
    .orderBy(asc(billItems.sortOrder));
  const people = await db
    .select()
    .from(participants)
    .where(eq(participants.billId, id))
    .orderBy(asc(participants.sortOrder));
  const assignmentRows = await db
    .select({ itemId: itemAssignments.itemId, participantId: itemAssignments.participantId })
    .from(itemAssignments)
    .innerJoin(billItems, eq(billItems.id, itemAssignments.itemId))
    .where(eq(billItems.billId, id));
  const [latestSummary] = await db
    .select({ basedOnVersion: summaries.basedOnVersion })
    .from(summaries)
    .where(eq(summaries.billId, id))
    .orderBy(desc(summaries.confirmedAt))
    .limit(1);

  const assignments: Record<string, string[]> = {};
  for (const item of items) {
    if (item.splitAll) continue;
    assignments[item.id] = people
      .filter((p) => assignmentRows.some((r) => r.itemId === item.id && r.participantId === p.id))
      .map((p) => p.id);
  }

  return NextResponse.json({
    bill: {
      id: bill.id,
      name: bill.name,
      currency: bill.currency,
      tax_cents: bill.taxCents,
      service_charge_cents: bill.serviceChargeCents,
      adjustment_cents: bill.adjustmentCents,
      tax_inclusive: bill.taxInclusive,
      total_cents: bill.totalCents,
    },
    items: items.map((i) => ({ id: i.id, name: i.name, price_cents: i.priceCents, split_all: i.splitAll, sort_order: i.sortOrder })),
    participants: people.map((p) => ({ id: p.id, display_name: p.displayName, is_claimed: p.isClaimed, sort_order: p.sortOrder })),
    assignments,
    assignments_version: bill.assignmentsVersion,
    confirmed_version: latestSummary?.basedOnVersion ?? null,
  });
}
