import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, billItems, itemAssignments, participants, tripMembers } from "@/db/schema";
import { saveBillSchema } from "@/lib/saveBillSchema";

/**
 * PUT: owner updates an existing bill (draft or saved). Items are wholesale
 * replaced; participants are matched by server id (existing rows keep their
 * claims; new ones are inserted); assignments are rewritten. Bumps
 * assignments_version when the split-relevant data changed. Never touches
 * receipt_path or share_token.
 */
export async function PUT(
  request: NextRequest,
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

  // Validate assignment references against the payload's own ids.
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
  const [existing] = await db
    .select({
      id: bills.id,
      assignmentsVersion: bills.assignmentsVersion,
      status: bills.status,
      tripId: bills.tripId,
      payerMemberId: bills.payerMemberId,
    })
    .from(bills)
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }

  // Existing participants keep their identity/claims. Payload participants
  // carry either server uuids (already converted) or wizard temp ids
  // ("p_..." prefix) for brand-new rows.
  const existingPeople = await db
    .select({ id: participants.id, sortOrder: participants.sortOrder })
    .from(participants)
    .where(eq(participants.billId, id));
  const existingIds = new Set(existingPeople.map((p) => p.id));

  // Trip mode: allow the payer to change, and sync participant→member anchors.
  let payerMemberId = existing.payerMemberId;
  if (existing.tripId) {
    if (data.payer_member_id) {
      const [payer] = await db
        .select({ id: tripMembers.id })
        .from(tripMembers)
        .where(
          and(
            eq(tripMembers.id, data.payer_member_id),
            eq(tripMembers.tripId, existing.tripId),
          ),
        )
        .limit(1);
      if (!payer) {
        return NextResponse.json(
          { error: "Payer is not a member of this trip." },
          { status: 400 },
        );
      }
      payerMemberId = payer.id;
    }
    const memberMap = data.participant_trip_members ?? {};
    for (const p of data.participants) {
      const memberId = memberMap[p.id];
      if (memberId && existingIds.has(p.id)) {
        await db
          .update(participants)
          .set({ tripMemberId: memberId })
          .where(eq(participants.id, p.id));
      }
    }
  }
  // A temp id never collides with a uuid; treat unknown payload ids as new.
  const payloadServerIds = data.participants.filter((p) => existingIds.has(p.id));
  const hasTempParticipants = data.participants.some(
    (p) => !existingIds.has(p.id),
  );

  const changedParticipants =
    payloadServerIds.length !== existingPeople.length ||
    data.participants.some((p) => !existingIds.has(p.id));

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(bills)
        .set({
          name: data.name,
          currency: data.currency,
          taxCents: data.tax_cents,
          serviceChargeCents: data.service_charge_cents,
          adjustmentCents: data.adjustment_cents,
          taxInclusive: data.tax_inclusive,
          totalCents: data.total_cents,
          // Draft can only move forward to unsettled, never back.
          status:
            existing.status === "draft" && data.status === "unsettled"
              ? "unsettled"
              : existing.status,
          payerMemberId,
        })
        .where(eq(bills.id, id));

      // Count assignment rows before the rewrite for change detection (must
      // run BEFORE the items are deleted, while old item ids still exist).
      const oldItemRows = await tx
        .select({ id: billItems.id })
        .from(billItems)
        .where(eq(billItems.billId, id));
      let existingAssignmentCount = 0;
      for (const row of oldItemRows) {
        const n = await tx
          .select({ participantId: itemAssignments.participantId })
          .from(itemAssignments)
          .where(eq(itemAssignments.itemId, row.id));
        existingAssignmentCount += n.length;
      }

      // Item update: preserve existing rows (stable ids the shared view
      // references) where the payload provides a matching server id; insert
      // new rows for temp ids; delete rows the payload no longer has.
      const existingItemRows = await tx
        .select({ id: billItems.id, sortOrder: billItems.sortOrder })
        .from(billItems)
        .where(eq(billItems.billId, id));
      const existingItemIds = new Set(existingItemRows.map((r) => r.id));
      const payloadItemIds = data.items.filter((i) => existingItemIds.has(i.id));
      const newItemItems = data.items.filter((i) => !existingItemIds.has(i.id));
      const removedItemIds = existingItemRows
        .filter((r) => !data.items.some((i) => i.id === r.id))
        .map((r) => r.id);

      for (const item of payloadItemIds) {
        const assigned = data.assignments[item.id];
        const isAll =
          assigned === undefined ||
          assigned.length === 0 ||
          assigned.length === data.participants.length;
        await tx
          .update(billItems)
          .set({
            name: item.name,
            priceCents: item.price_cents,
            splitAll: isAll,
            sortOrder: item.sort_order,
          })
          .where(eq(billItems.id, item.id));
      }
      if (newItemItems.length > 0) {
        await tx.insert(billItems).values(
          newItemItems.map((item) => {
            const assigned = data.assignments[item.id];
            const isAll =
              assigned === undefined ||
              assigned.length === 0 ||
              assigned.length === data.participants.length;
            return {
              billId: id,
              name: item.name,
              priceCents: item.price_cents,
              splitAll: isAll,
              sortOrder: item.sort_order,
            };
          }),
        );
      }
      for (const itemId of removedItemIds) {
        await tx.delete(billItems).where(eq(billItems.id, itemId));
      }

      // Participants: insert new ones, re-sync names/order of existing.
      const newParticipants = data.participants.filter((p) => !existingIds.has(p.id));
      if (newParticipants.length > 0) {
        await tx.insert(participants).values(
          newParticipants.map((p) => ({
            billId: id,
            displayName: p.display_name,
            sortOrder: p.sort_order,
          })),
        );
      }
      for (const p of payloadServerIds) {
        await tx
          .update(participants)
          .set({ displayName: p.display_name, sortOrder: p.sort_order })
          .where(eq(participants.id, p.id));
      }

      // Count assignment rows before the rewrite for change detection.
      // (Superseded by the count taken before the item delete above.)

      // Rewrite assignments: payload temp ids -> server ids positionally
      // (items and participants were just inserted in payload order).

      // Map payload participant ids to server ids: uuids map to themselves;
      // temp ids map to the freshly inserted rows by sortOrder.
      const serverRows = await tx
        .select({ id: participants.id, sortOrder: participants.sortOrder })
        .from(participants)
        .where(eq(participants.billId, id));
      serverRows.sort((a, b) => a.sortOrder - b.sortOrder);
      const idMap = new Map<string, string>();
      const insertedNew = newParticipants;
      const keptCount = data.participants.length - insertedNew.length;
      let newIdx = 0;
      for (const p of data.participants) {
        if (existingIds.has(p.id)) {
          idMap.set(p.id, p.id);
        } else {
          const row = serverRows[keptCount + newIdx];
          if (row) idMap.set(p.id, row.id);
          newIdx++;
        }
      }
      // When the payload carries participant ids that aren't server ids
      // (wizard temp ids like "p1" or "p_<ts>_<n>"), map them positionally
      // onto the existing rows — matches how POST /api/bills does its
      // initial mapping.
      if (hasTempParticipants) {
        data.participants.forEach((payloadP, i) => {
          if (!existingIds.has(payloadP.id)) {
            const row = serverRows[i];
            if (row) idMap.set(payloadP.id, row.id);
          }
        });
      }

      // Item ids are stable now (rows preserved where the payload carries a
      // server id), so payload item ids map to themselves; temp item ids
      // map to the freshly inserted rows positionally.
      const itemRowsAfter = await tx
        .select({ id: billItems.id, sortOrder: billItems.sortOrder })
        .from(billItems)
        .where(eq(billItems.billId, id));
      itemRowsAfter.sort((a, b) => a.sortOrder - b.sortOrder);
      const itemIdMap = new Map<string, string>();
      const hasTempItems = data.items.some((i) => !existingItemIds.has(i.id));
      for (const item of data.items) {
        if (existingItemIds.has(item.id)) {
          itemIdMap.set(item.id, item.id);
        }
      }
      if (hasTempItems) {
        // All-temp case (owner wizard before conversion): map positionally.
        if (payloadItemIds.length === 0) {
          data.items.forEach((item, i) => {
            const row = itemRowsAfter[i];
            if (row) itemIdMap.set(item.id, row.id);
          });
        } else {
          // Mixed: new items occupy sort_order slots after the kept ones.
          const keptItemCount = data.items.length - newItemItems.length;
          newItemItems.forEach((item, idx) => {
            const row = itemRowsAfter[keptItemCount + idx];
            if (row) itemIdMap.set(item.id, row.id);
          });
        }
      }

      // Clear assignment rows for removed items and rewrite the rest.
      for (const itemId of removedItemIds) {
        await tx
          .delete(itemAssignments)
          .where(eq(itemAssignments.itemId, itemId));
      }
      const touchedItemIds = [...payloadItemIds.map((i) => i.id), ...newItemItems.map((i) => i.id)];
      for (const itemId of touchedItemIds) {
        const serverId = itemIdMap.get(itemId);
        if (serverId) {
          await tx
            .delete(itemAssignments)
            .where(eq(itemAssignments.itemId, serverId));
        }
      }

      const rows: Array<{ itemId: string; participantId: string }> = [];
      for (const [tempItemId, tempPids] of Object.entries(data.assignments)) {
        const serverItemId = itemIdMap.get(tempItemId);
        if (!serverItemId) continue;
        const serverPids = tempPids
          .map((pid) => idMap.get(pid))
          .filter((pid): pid is string => pid !== undefined);
        const isAll = serverPids.length === data.participants.length;
        if (isAll || serverPids.length === 0) continue;
        for (const pid of serverPids) {
          rows.push({ itemId: serverItemId, participantId: pid });
        }
      }
      if (rows.length > 0) {
        await tx.insert(itemAssignments).values(rows);
      }

      // Only bump the version when split-relevant data actually changed —
      // otherwise every debounced owner PUT would advance the version and
      // re-trigger everyone's sync/merge cycles for nothing.
      const splitChanged =
        changedParticipants || rows.length !== existingAssignmentCount;
      if (splitChanged) {
        await tx
          .update(bills)
          .set({ assignmentsVersion: existing.assignmentsVersion + 1 })
          .where(eq(bills.id, id));
      }
    });
  } catch (err) {
    console.error("Bill update failed:", err);
    return NextResponse.json(
      { error: "Could not update the bill. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, billId: id });
}
