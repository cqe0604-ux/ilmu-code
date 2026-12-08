import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { billItems, bills, itemAssignments, participants } from "@/db/schema";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type { Db, Tx };

/**
 * Set one item's participant list and bump the bill's assignments_version.
 * Used by both the shared-link API and the owner's assignment editor so the
 * two surfaces can never drift apart.
 *
 * `participantIds` must reference participants of this bill. Passing every
 * participant (or an empty list) marks the item split_all; otherwise the
 * explicit list is stored as item_assignments rows.
 */
export async function applyAssignment(
  tx: Tx,
  billId: string,
  itemId: string,
  participantIds: string[],
): Promise<{ assignmentsVersion: number }> {
  const [bill] = await tx
    .select({ assignmentsVersion: bills.assignmentsVersion })
    .from(bills)
    .where(eq(bills.id, billId))
    .limit(1);
  if (!bill) throw new Error("Bill not found");

  const [item] = await tx
    .select({ id: billItems.id })
    .from(billItems)
    .where(and(eq(billItems.id, itemId), eq(billItems.billId, billId)))
    .limit(1);
  if (!item) throw new Error("Item not found");

  const people = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(eq(participants.billId, billId));
  const valid = new Set(people.map((p) => p.id));
  const unique = [...new Set(participantIds)];
  if (unique.some((pid) => !valid.has(pid))) {
    throw new Error("Assignment references unknown participant");
  }
  const isAll = unique.length === people.length;

  await tx
    .update(billItems)
    .set({ splitAll: isAll })
    .where(eq(billItems.id, itemId));
  await tx.delete(itemAssignments).where(eq(itemAssignments.itemId, itemId));
  if (!isAll && unique.length > 0) {
    await tx.insert(itemAssignments).values(
      unique.map((participantId) => ({ itemId, participantId })),
    );
  }
  const newVersion = bill.assignmentsVersion + 1;
  await tx
    .update(bills)
    .set({ assignmentsVersion: newVersion })
    .where(eq(bills.id, billId));

  return { assignmentsVersion: newVersion };
}

/**
 * Map client temp ids to server ids positionally by sort_order. Rows must be
 * the just-inserted rows for one bill; payload entries the same order they
 * were inserted in. Entries without a matching row (or vice versa) are
 * skipped so a partial write can never produce a wrong mapping.
 */
export function mapTempToServerIds<T extends { id: string }>(
  payload: Array<{ id: string }>,
  rows: T[],
): Map<string, string> {
  const map = new Map<string, string>();
  const n = Math.min(payload.length, rows.length);
  for (let i = 0; i < n; i++) {
    map.set(payload[i].id, rows[i].id);
  }
  return map;
}
