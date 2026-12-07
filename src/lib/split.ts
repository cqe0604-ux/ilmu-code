import type { Bill, ItemAssignment } from "./bill";
import { distributeProportionally } from "./money";

export interface ParticipantSplit {
  participantId: string;
  item_subtotal_cents: number;
  tax_cents: number;
  service_charge_cents: number;
  adjustment_cents: number;
  total_cents: number;
}

export interface SplitResult {
  splits: ParticipantSplit[];
  /** Items assigned to nobody — sum of their prices. UI must show these. */
  unassigned_cents: number;
}

/**
 * Split a bill into exact per-participant amounts.
 *
 * Invariant: sum(splits[].total_cents) + unassigned_cents === sum of
 * item prices, and when every item has >= 1 assigned participant:
 * sum(splits[].total_cents) === the bill's item-based total
 * (items + service + adjustment + tax when tax_inclusive === false).
 *
 * Extras (service charge, adjustment, and tax when NOT tax-inclusive) are
 * distributed proportionally to each participant's item subtotal using the
 * largest-remainder method, so no cent is created or lost.
 */
export function splitBill(
  bill: Bill,
  assignments: ItemAssignment,
): SplitResult {
  const participants = bill.participants;
  const participantIds = participants.map((p) => p.id);

  const itemSubtotals = new Map<string, number>(
    participantIds.map((id) => [id, 0]),
  );
  const unassignedCents =
    bill.items.reduce(
      (sum, item) => sum + item.price_cents,
      0,
    ) -
    bill.items.reduce(
      (sum, item) => sum + assignedPriceCents(item, assignments),
      0,
    );

  for (const item of bill.items) {
    const assigned = assignedParticipantIds(item, assignments, participantIds);
    if (assigned.length === 0) continue;
    const shares = distributeProportionally(
      item.price_cents,
      new Array(assigned.length).fill(1),
    );
    assigned.forEach((pid, i) => {
      itemSubtotals.set(pid, (itemSubtotals.get(pid) ?? 0) + shares[i]);
    });
  }

  const weights = participantIds.map((id) => itemSubtotals.get(id) ?? 0);

  // Extras only apply when someone is actually carrying items; otherwise the
  // proportional base is zero and we'd divide by nothing meaningful.
  const anyWeight = weights.some((w) => w > 0);

  const extras = (cents: number) =>
    anyWeight && cents !== 0 ? distributeProportionally(cents, weights) : weights.map(() => 0);

  // Tax is skipped entirely for tax-inclusive receipts: the printed tax is
  // already inside the item prices, so adding it would double-charge.
  const taxShares = bill.tax_inclusive ? extras(0) : extras(bill.tax_cents);
  const serviceShares = extras(bill.service_charge_cents);
  const adjustmentShares = extras(bill.adjustment_cents);

  const splits = participants.map((p, i) => {
    const itemSubtotal = itemSubtotals.get(p.id) ?? 0;
    const tax = taxShares[i];
    const service = serviceShares[i];
    const adjustment = adjustmentShares[i];
    return {
      participantId: p.id,
      item_subtotal_cents: itemSubtotal,
      tax_cents: tax,
      service_charge_cents: service,
      adjustment_cents: adjustment,
      total_cents: itemSubtotal + tax + service + adjustment,
    };
  });

  return { splits, unassigned_cents: unassignedCents };
}

/** Resolve who shares an item: `split_all` => everyone, else explicit list. */
function assignedParticipantIds(
  item: Bill["items"][number],
  assignments: ItemAssignment,
  allParticipantIds: string[],
): string[] {
  // An explicit assignment entry wins over split_all so callers can
  // override defaults directly.
  const explicit = assignments[item.id];
  if (explicit) {
    const set = new Set(explicit);
    return allParticipantIds.filter((id) => set.has(id));
  }
  if (item.split_all) return allParticipantIds;
  return [];
}

function assignedPriceCents(
  item: Bill["items"][number],
  assignments: ItemAssignment,
): number {
  const explicit = assignments[item.id];
  if (explicit) return explicit.length > 0 ? item.price_cents : 0;
  return item.split_all ? item.price_cents : 0;
}
