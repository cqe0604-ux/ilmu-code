import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, billItems, itemAssignments, participants } from "@/db/schema";
import { saveBillSchema } from "@/lib/saveBillSchema";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Save the current (guest) wizard bill for the signed-in user. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = saveBillSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Bill payload failed validation." },
      { status: 400 },
    );
  }
  const data = parsed.data;

  // Every explicit assignment must reference known items and participants.
  const itemIds = new Set(data.items.map((i) => i.id));
  const participantIds = new Set(data.participants.map((p) => p.id));
  for (const [itemId, pids] of Object.entries(data.assignments)) {
    if (!itemIds.has(itemId)) {
      return NextResponse.json(
        { error: "Assignment references unknown item." },
        { status: 400 },
      );
    }
    if (pids.length === 0 || pids.some((pid) => !participantIds.has(pid))) {
      return NextResponse.json(
        { error: "Assignment references unknown participant." },
        { status: 400 },
      );
    }
  }

  const db = getDb();
  const billId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SEVEN_DAYS_MS);

  try {
    await db.transaction(async (tx) => {
      await tx.insert(bills).values({
        id: billId,
        ownerId: user.id,
        name: data.name,
        currency: data.currency,
        taxCents: data.tax_cents,
        serviceChargeCents: data.service_charge_cents,
        adjustmentCents: data.adjustment_cents,
        taxInclusive: data.tax_inclusive,
        totalCents: data.total_cents,
        status: "unsettled",
        expiresAt,
      });

      if (data.items.length > 0) {
        await tx.insert(billItems).values(
          data.items.map((item) => ({
            billId,
            name: item.name,
            priceCents: item.price_cents,
            splitAll: item.split_all,
            sortOrder: item.sort_order,
          })),
        );
      }

      if (data.participants.length > 0) {
        await tx.insert(participants).values(
          data.participants.map((p) => ({
            billId,
            displayName: p.display_name,
            sortOrder: p.sort_order,
          })),
        );
      }

      // Explicit, non-full assignment rows only (split_all stays implicit).
      // Map temp ids positionally: rows were just inserted in payload order.
      const dbItemId = new Map<string, string>();
      const itemRows = await tx
        .select({ id: billItems.id, sortOrder: billItems.sortOrder })
        .from(billItems)
        .where(eq(billItems.billId, billId));
      itemRows
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach((r, i) => {
          const tempId = data.items[i]?.id;
          if (tempId) dbItemId.set(tempId, r.id);
        });
      const dbParticipantId = new Map<string, string>();
      const participantRows = await tx
        .select({ id: participants.id, sortOrder: participants.sortOrder })
        .from(participants)
        .where(eq(participants.billId, billId));
      participantRows
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach((r, i) => {
          const tempId = data.participants[i]?.id;
          if (tempId) dbParticipantId.set(tempId, r.id);
        });

      const assignmentRows = Object.entries(data.assignments).flatMap(
        ([tempItemId, tempParticipantIds]) => {
          const itemId = dbItemId.get(tempItemId);
          if (!itemId) return [];
          // A full list means split_all — no rows needed.
          if (tempParticipantIds.length === data.participants.length) return [];
          return tempParticipantIds
            .map((tempPid) => dbParticipantId.get(tempPid))
            .filter((pid): pid is string => pid !== undefined)
            .map((participantId) => ({ itemId, participantId }));
        },
      );

      if (assignmentRows.length > 0) {
        await tx.insert(itemAssignments).values(assignmentRows);
      }
    });
  } catch (err) {
    console.error("Failed to save bill:", err);
    return NextResponse.json(
      { error: "Could not save the bill. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({ billId }, { status: 201 });
}
