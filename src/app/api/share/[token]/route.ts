import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import {
  bills,
  billItems,
  itemAssignments,
  participants,
  summaries,
  users,
} from "@/db/schema";
import { SHARE_TOKEN_PATTERN } from "@/lib/shareToken";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/rateLimit";
import { applyAssignment } from "@/lib/billMutations";
import type { Db, Tx } from "@/lib/billMutations";

/** Run applyAssignment inside a transaction. */
async function applyAssignmentInTx(
  db: Db,
  billId: string,
  itemId: string,
  unique: string[],
) {
  let result = { assignmentsVersion: 0 };
  await db.transaction(async (tx: Tx) => {
    result = await applyAssignment(tx, billId, itemId, unique);
  });
  return result;
}

async function loadSharedBill(token: string) {
  const db = getDb();
  const [row] = await db
    .select({
      bill: bills,
      ownerName: users.displayName,
    })
    .from(bills)
    .leftJoin(users, eq(users.id, bills.ownerId))
    .where(eq(bills.shareToken, token))
    .limit(1);
  return row;
}

/** GET: full collaborative state for anyone holding the link. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!SHARE_TOKEN_PATTERN.test(token)) {
    return NextResponse.json({ error: "Invalid link." }, { status: 400 });
  }
  const rate = checkRateLimit(`share:${clientIpFromHeaders(request.headers)}`, 120);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const row = await loadSharedBill(token);
  if (!row) {
    return NextResponse.json({ error: "Link not found." }, { status: 404 });
  }
  const bill = row.bill;

  const db = getDb();
  const items = await db
    .select()
    .from(billItems)
    .where(eq(billItems.billId, bill.id))
    .orderBy(asc(billItems.sortOrder));
  const people = await db
    .select()
    .from(participants)
    .where(eq(participants.billId, bill.id))
    .orderBy(asc(participants.sortOrder));
  const assignmentRows = await db
    .select({ itemId: itemAssignments.itemId, participantId: itemAssignments.participantId })
    .from(itemAssignments)
    .innerJoin(billItems, eq(billItems.id, itemAssignments.itemId))
    .where(eq(billItems.billId, bill.id));
  const [latestSummary] = await db
    .select({ basedOnVersion: summaries.basedOnVersion })
    .from(summaries)
    .where(eq(summaries.billId, bill.id))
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
    owner_name: row.ownerName || "the owner",
    items: items.map((i) => ({ id: i.id, name: i.name, price_cents: i.priceCents, split_all: i.splitAll, sort_order: i.sortOrder })),
    participants: people.map((p) => ({ id: p.id, display_name: p.displayName, is_claimed: p.isClaimed, sort_order: p.sortOrder })),
    assignments,
    assignments_version: bill.assignmentsVersion,
    confirmed_version: latestSummary?.basedOnVersion ?? null,
  });
}

/**
 * POST: link-holder mutations.
 * Body: { action: "assign", itemId, participantIds }
 *     | { action: "claim", participantId, displayName? }
 *     | { action: "rename", participantId, displayName }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!SHARE_TOKEN_PATTERN.test(token)) {
    return NextResponse.json({ error: "Invalid link." }, { status: 400 });
  }
  const rate = checkRateLimit(`share:${clientIpFromHeaders(request.headers)}`, 60);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const action = body.action;

  const row = await loadSharedBill(token);
  if (!row) {
    return NextResponse.json({ error: "Link not found." }, { status: 404 });
  }
  const bill = row.bill;
  const db = getDb();

  if (action === "assign") {
    const itemId = typeof body.itemId === "string" ? body.itemId : "";
    const participantIds = Array.isArray(body.participantIds)
      ? body.participantIds.filter((v): v is string => typeof v === "string")
      : null;
    if (!itemId || !participantIds) {
      return NextResponse.json(
        { error: "Expected { action: 'assign', itemId, participantIds }." },
        { status: 400 },
      );
    }

    const [item] = await db
      .select({ id: billItems.id, splitAll: billItems.splitAll })
      .from(billItems)
      .where(and(eq(billItems.id, itemId), eq(billItems.billId, bill.id)))
      .limit(1);
    if (!item) {
      return NextResponse.json({ error: "Item not found." }, { status: 404 });
    }
    const people = await db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.billId, bill.id));
    const valid = new Set(people.map((p) => p.id));
    const unique = [...new Set(participantIds)];
    if (unique.some((pid) => !valid.has(pid))) {
      return NextResponse.json(
        { error: "Assignment references unknown participant." },
        { status: 400 },
      );
    }
    const isAll = unique.length === people.length;

    const { assignmentsVersion } = await applyAssignmentInTx(db, bill.id, itemId, unique);
    return NextResponse.json({ ok: true, assignments_version: assignmentsVersion });
  }

  if (action === "claim") {
    const participantId = typeof body.participantId === "string" ? body.participantId : "";
    const displayName =
      typeof body.displayName === "string" ? body.displayName.trim().slice(0, 100) : "";
    if (!participantId) {
      return NextResponse.json(
        { error: "Expected { action: 'claim', participantId, displayName? }." },
        { status: 400 },
      );
    }
    const [person] = await db
      .select({ id: participants.id, isClaimed: participants.isClaimed })
      .from(participants)
      .where(and(eq(participants.id, participantId), eq(participants.billId, bill.id)))
      .limit(1);
    if (!person) {
      return NextResponse.json({ error: "Participant not found." }, { status: 404 });
    }
    if (person.isClaimed) {
      return NextResponse.json(
        { error: "This slot is already claimed.", code: "slot_taken" },
        { status: 409 },
      );
    }

    // Attach the signed-in user, if any (participants don't require accounts).
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const updated = await db
      .update(participants)
      .set({
        isClaimed: true,
        displayName: displayName || undefined,
        userId: user?.id ?? null,
      })
      .where(and(eq(participants.id, participantId), eq(participants.isClaimed, false)))
      .returning({ id: participants.id });
    if (updated.length === 0) {
      return NextResponse.json(
        { error: "This slot is already claimed.", code: "slot_taken" },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, participant_id: participantId });
  }

  if (action === "rename") {
    const participantId = typeof body.participantId === "string" ? body.participantId : "";
    const displayName =
      typeof body.displayName === "string" ? body.displayName.trim().slice(0, 100) : "";
    if (!participantId || !displayName) {
      return NextResponse.json(
        { error: "Expected { action: 'rename', participantId, displayName }." },
        { status: 400 },
      );
    }
    const [person] = await db
      .select({ id: participants.id, isClaimed: participants.isClaimed })
      .from(participants)
      .where(and(eq(participants.id, participantId), eq(participants.billId, bill.id)))
      .limit(1);
    if (!person) {
      return NextResponse.json({ error: "Participant not found." }, { status: 404 });
    }
    // Only the claimer of an unclaimed-at-share-time slot may rename it;
    // unclaimed slots may be renamed by whoever claims them.
    if (person.isClaimed && body.claimedBy !== participantId) {
      return NextResponse.json(
        { error: "This slot is claimed by someone else." },
        { status: 403 },
      );
    }
    await db
      .update(participants)
      .set({ displayName })
      .where(eq(participants.id, participantId));
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json(
    { error: "Unknown action. Use assign | claim | rename." },
    { status: 400 },
  );
}
