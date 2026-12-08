/**
 * Bill data shape — field-for-field identical to the future Supabase/Drizzle
 * schema so guest in-memory bills can be persisted without transformation.
 * All money values are integer minor units (sen/cents). Never use floats.
 */

export type BillStatus = "draft" | "unsettled" | "settled";

export interface BillItem {
  /** Client-side temp id; replaced by a UUID when persisted in Phase 2. */
  id: string;
  name: string;
  price_cents: number;
  split_all: boolean;
  sort_order: number;
}

export interface Participant {
  /** Client-side temp id; replaced by a UUID when persisted in Phase 2. */
  id: string;
  display_name: string;
  user_id: string | null;
  is_claimed: boolean;
  sort_order: number;
  /** Trip-mode anchor: roster member of the trip this bill belongs to. */
  trip_member_id?: string | null;
}

export interface Bill {
  id: string;
  owner_id: string | null; // null for guest bills until saved
  name: string;
  currency: string;
  tax_cents: number;
  service_charge_cents: number;
  /** Rounding or discount; may be negative. */
  adjustment_cents: number;
  tax_inclusive: boolean;
  total_cents: number;
  /** draft = saved mid-setup for invite-first collaboration. */
  status: BillStatus;
  /** Set when this bill belongs to a trip. */
  trip_id?: string | null;
  /** Trip member who paid the bill (required for trip bills). */
  payer_member_id?: string | null;
  items: BillItem[];
  participants: Participant[];
  created_at: string | null;
  updated_at: string | null;
}

/** Which participants share a given item. Absent / split_all => everyone. */
export type ItemAssignment = Record<string, string[]>;

export const ANONYMOUS_SUFFIXES = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function anonymousName(index: number): string {
  const letter = ANONYMOUS_SUFFIXES[index % ANONYMOUS_SUFFIXES.length];
  const round = Math.floor(index / ANONYMOUS_SUFFIXES.length);
  return round === 0 ? `Anonymous ${letter}` : `Anonymous ${letter}${round + 1}`;
}

export function itemTotalCents(items: BillItem[]): number {
  return items.reduce((sum, item) => sum + item.price_cents, 0);
}

/**
 * Recompute the bill total the way the wizard edits it:
 * items + tax (unless tax-inclusive) + service charge + adjustment.
 */
export function computeBillTotalCents(bill: Bill): number {
  let total = itemTotalCents(bill.items);
  if (!bill.tax_inclusive) total += bill.tax_cents;
  total += bill.service_charge_cents + bill.adjustment_cents;
  return total;
}

let tempIdCounter = 0;

/** Monotonic client-side id for items/participants before persistence. */
export function newTempId(prefix: string): string {
  tempIdCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${tempIdCounter}`;
}
