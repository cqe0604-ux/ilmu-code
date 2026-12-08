import { describe, expect, it } from "vitest";
import { Bill, BillItem, Participant, newTempId } from "./bill";
import { formatCents, parseAmountToCents } from "./money";
import { splitBill } from "./split";

function makeBill(opts?: {
  items?: Array<[string, number]>;
  tax?: number;
  service?: number;
  adjustment?: number;
  taxInclusive?: boolean;
  participants?: number;
}): Bill {
  const itemCount = opts?.items?.length ?? 0;
  const participantCount = opts?.participants ?? 2;
  const items: BillItem[] = (opts?.items ?? [["Nasi Lemak", 1000]]).map(
    ([name, price], i) => ({
      id: newTempId("item"),
      name,
      price_cents: price,
      split_all: true,
      sort_order: i,
    }),
  );
  const participants: Participant[] = Array.from(
    { length: participantCount },
    (_, i) => ({
      id: newTempId("p"),
      display_name: `P${i + 1}`,
      user_id: null,
      is_claimed: false,
      sort_order: i,
    }),
  );
  const itemTotal = items.reduce((s, i) => s + i.price_cents, 0);
  const tax = opts?.tax ?? 0;
  const service = opts?.service ?? 0;
  const adjustment = opts?.adjustment ?? 0;
  const taxInclusive = opts?.taxInclusive ?? false;
  return {
    id: newTempId("bill"),
    owner_id: null,
    name: "Test Bill",
    currency: "MYR",
    tax_cents: tax,
    service_charge_cents: service,
    adjustment_cents: adjustment,
    tax_inclusive: taxInclusive,
    status: "unsettled" as const,
    total_cents:
      itemTotal + (taxInclusive ? 0 : tax) + service + adjustment,
    items,
    participants,
    created_at: null,
    updated_at: null,
  };
}

describe("money helpers", () => {
  it("parses decimal input to sen", () => {
    expect(parseAmountToCents("12.34")).toBe(1234);
    expect(parseAmountToCents("0.05")).toBe(5);
    expect(parseAmountToCents("-1.20")).toBe(-120);
    expect(parseAmountToCents("10")).toBe(1000);
    expect(parseAmountToCents("1,234.5")).toBe(123450);
    expect(parseAmountToCents("abc")).toBeNull();
    expect(parseAmountToCents("1.234")).toBeNull();
    expect(parseAmountToCents("")).toBeNull();
  });

  it("formats sen back to decimal string", () => {
    expect(formatCents(1234)).toBe("12.34");
    expect(formatCents(5)).toBe("0.05");
    expect(formatCents(-120)).toBe("-1.20");
    expect(formatCents(0)).toBe("0.00");
  });
});

describe("distributeProportionally", () => {
  it("distributes exactly with largest remainder", () => {
    // 100 sen across weights 1:1:1 -> 34/33/33
    expect([100].flatMap(() => [])).toEqual([]);
    const r = splitBillTotalOnly(100, [1, 1, 1]);
    expect(r.sort((a, b) => b - a)).toEqual([34, 33, 33]);
  });

  it("handles negative amounts symmetric to positive", () => {
    const r = splitBillTotalOnly(-100, [1, 1, 1]);
    expect(r.sort((a, b) => a - b)).toEqual([-34, -33, -33]);
    expect(r.reduce((s, v) => s + v, 0)).toBe(-100);
  });

  it("sums exactly for awkward weights", () => {
    const r = splitBillTotalOnly(7, [1, 2, 4]);
    expect(r.reduce((s, v) => s + v, 0)).toBe(7);
    const r2 = splitBillTotalOnly(1, [1, 1, 1, 1, 1, 1]);
    expect(r2.reduce((s, v) => s + v, 0)).toBe(1);
    expect(r2.filter((v) => v === 1)).toHaveLength(1);
  });
});

// Direct access to the distributor through a tiny wrapper.
import { distributeProportionally } from "./money";
function splitBillTotalOnly(total: number, weights: number[]): number[] {
  return distributeProportionally(total, weights);
}

describe("splitBill", () => {
  it("splits a simple bill equally", () => {
    const bill = makeBill({ items: [["A", 1000], ["B", 500]], participants: 2 });
    const { splits, unassigned_cents } = splitBill(bill, {});
    expect(unassigned_cents).toBe(0);
    expect(splits.map((s) => s.total_cents).sort((a, b) => b - a)).toEqual([
      750, 750,
    ]);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(1500);
  });

  it("handles odd cents exactly (3 people, RM 10.00)", () => {
    const bill = makeBill({ items: [["A", 1000]], participants: 3 });
    const { splits } = splitBill(bill, {});
    expect(splits.map((s) => s.total_cents).sort((a, b) => b - a)).toEqual([
      334, 333, 333,
    ]);
  });

  it("tax-inclusive receipts do not double-add tax", () => {
    // Items 9000, tax printed 600 but tax_inclusive => nobody pays extra tax.
    const bill = makeBill({
      items: [["A", 9000]],
      tax: 600,
      taxInclusive: true,
      participants: 2,
    });
    const { splits } = splitBill(bill, {});
    expect(splits.every((s) => s.tax_cents === 0)).toBe(true);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(9000);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(bill.total_cents);
  });

  it("tax-exclusive receipts split tax proportionally", () => {
    // P1 eats 2/3 of items, P2 eats 1/3; tax 30 -> 20/10.
    const bill = makeBill({
      items: [["A", 600], ["B", 300]],
      tax: 30,
      participants: 2,
    });
    const assignments: Record<string, string[]> = {
      [bill.items[0].id]: [bill.participants[0].id, bill.participants[1].id],
      [bill.items[1].id]: [bill.participants[1].id],
    };
    const { splits } = splitBill(bill, assignments);
    const [p1, p2] = splits;
    expect(p1.item_subtotal_cents).toBe(300);
    expect(p2.item_subtotal_cents).toBe(600);
    expect(p1.tax_cents).toBe(10);
    expect(p2.tax_cents).toBe(20);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(930);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(bill.total_cents);
  });

  it("distributes service charge and negative discount without drift", () => {
    const bill = makeBill({
      items: [["A", 3333], ["B", 3333], ["C", 3334]],
      service: 333,
      adjustment: -7,
      participants: 3,
    });
    const { splits } = splitBill(bill, {});
    const sum = splits.reduce((s, p) => s + p.total_cents, 0);
    expect(sum).toBe(10000 + 333 - 7);
    expect(sum).toBe(bill.total_cents);
    // Everyone pays a share of the discount (negative adjustment).
    expect(splits.every((s) => s.adjustment_cents <= 0)).toBe(true);
  });

  it("discount with zero item subtotal does not divide by zero", () => {
    const bill = makeBill({ items: [["A", 500]], adjustment: -50, participants: 2 });
    const assignments: Record<string, string[]> = {
      [bill.items[0].id]: [bill.participants[0].id],
    };
    const { splits } = splitBill(bill, assignments);
    expect(splits[1].total_cents).toBe(0);
    expect(splits.reduce((s, p) => s + p.total_cents, 0)).toBe(450);
  });

  it("reports unassigned items instead of breaking the invariant", () => {
    const bill = makeBill({ items: [["A", 1000], ["B", 400]], participants: 2 });
    const assignments: Record<string, string[]> = {
      [bill.items[0].id]: [bill.participants[0].id, bill.participants[1].id],
      // item B explicitly unchecked by everyone
      [bill.items[1].id]: [],
    };
    const { splits, unassigned_cents } = splitBill(bill, assignments);
    expect(unassigned_cents).toBe(400);
    expect(splits.reduce((s, p) => s + p.total_cents, 0) + unassigned_cents).toBe(
      1400,
    );
  });

  it("returns empty splits for zero participants", () => {
    const bill = makeBill({ participants: 0 });
    const { splits } = splitBill(bill, {});
    expect(splits).toHaveLength(0);
  });

  it("matches a full Malaysian receipt scenario end to end", () => {
    // items 4300 (qty-expanded rows), SST 6% inclusive printed as 258,
    // service 10% 430, rounding -2, tax_inclusive true.
    const bill = makeBill({
      items: [["Ayam", 2150], ["Teh", 2150]],
      tax: 258,
      service: 430,
      adjustment: -2,
      taxInclusive: true,
      participants: 3,
    });
    const { splits } = splitBill(bill, {});
    const sum = splits.reduce((s, p) => s + p.total_cents, 0);
    expect(sum).toBe(4300 + 430 - 2);
    expect(sum).toBe(bill.total_cents);
  });
});
