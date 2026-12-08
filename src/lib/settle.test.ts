import { describe, expect, it } from "vitest";
import { convertToBase, settleTrip, suggestTransfers } from "./settle";

describe("convertToBase", () => {
  it("sums per-currency balances applying manual rates", () => {
    // 10000 sen MYR (base) + 5000 sen THB at 0.13 + 2000 sen USD at 4.7
    const total = convertToBase(
      { MYR: 10000, THB: 5000, USD: 2000 },
      { MYR: 1, THB: 0.13, USD: 4.7 },
    );
    expect(total).toBe(10000 + Math.round(5000 * 0.13) + Math.round(2000 * 4.7));
  });

  it("defaults unknown currencies to rate 1", () => {
    expect(convertToBase({ XXX: 1234 }, {})).toBe(1234);
  });

  it("handles negative balances", () => {
    expect(convertToBase({ MYR: -500, THB: -1000 }, { THB: 0.1 })).toBe(-600);
  });
});

describe("suggestTransfers", () => {
  it("returns empty for settled balances", () => {
    expect(suggestTransfers([])).toEqual([]);
    expect(
      suggestTransfers([
        { memberId: "a", cents: 0 },
        { memberId: "b", cents: 0 },
      ]),
    ).toEqual([]);
  });

  it("matches a single debtor to a single creditor", () => {
    const transfers = suggestTransfers([
      { memberId: "a", cents: -500 },
      { memberId: "b", cents: 500 },
    ]);
    expect(transfers).toEqual([
      { fromMemberId: "a", toMemberId: "b", cents: 500 },
    ]);
  });

  it("splits across creditors when a debtor owes more than one creditor", () => {
    const transfers = suggestTransfers([
      { memberId: "debtor", cents: -900 },
      { memberId: "c1", cents: 400 },
      { memberId: "c2", cents: 500 },
    ]);
    // Greedy matches the largest creditor first.
    expect(transfers).toEqual([
      { fromMemberId: "debtor", toMemberId: "c2", cents: 500 },
      { fromMemberId: "debtor", toMemberId: "c1", cents: 400 },
    ]);
  });

  it("always sums to the total debt (invariant over random cases)", () => {
    const cases: Array<Array<{ memberId: string; cents: number }>> = [
      [
        { memberId: "a", cents: -333 },
        { memberId: "b", cents: 111 },
        { memberId: "c", cents: 222 },
      ],
      [
        { memberId: "a", cents: -1 },
        { memberId: "b", cents: -2 },
        { memberId: "c", cents: 3 },
      ],
      [
        { memberId: "a", cents: -9999 },
        { memberId: "b", cents: 3333 },
        { memberId: "c", cents: 6666 },
        { memberId: "d", cents: 0 },
      ],
    ];
    for (const balances of cases) {
      const transfers = suggestTransfers(balances);
      const debt = balances
        .filter((b) => b.cents < 0)
        .reduce((s, b) => s - b.cents, 0);
      const paid = transfers.reduce((s, t) => s + t.cents, 0);
      expect(paid).toBe(debt);
      // Every member's net after applying transfers must be zero.
      const net = new Map(balances.map((b) => [b.memberId, b.cents]));
      for (const t of transfers) {
        net.set(t.fromMemberId, net.get(t.fromMemberId)! + t.cents);
        net.set(t.toMemberId, net.get(t.toMemberId)! - t.cents);
      }
      for (const v of net.values()) expect(v).toBe(0);
    }
  });
});

describe("settleTrip", () => {
  it("folds currencies, nets members, and suggests transfers", () => {
    // Trip base MYR. Alice paid everything: she is owed.
    // Bob owes: RM 30 (3000 sen) + THB 100 (10000 sen at 0.13 = 1300 sen).
    // Carol owes: RM 20.90 (2090 sen).
    const { balances, transfers } = settleTrip(
      [
        { memberId: "alice", byCurrency: { MYR: 5090 } },
        { memberId: "bob", byCurrency: { MYR: -3000, THB: -10000 } },
        { memberId: "carol", byCurrency: { MYR: -2090 } },
      ],
      { MYR: 1, THB: 0.13 },
    );
    expect(balances).toEqual([
      { memberId: "alice", cents: 5090 },
      { memberId: "bob", cents: -4300 },
      { memberId: "carol", cents: -2090 },
    ]);
    expect(transfers).toContainEqual({
      fromMemberId: "bob",
      toMemberId: "alice",
      cents: 4300,
    });
    expect(transfers).toContainEqual({
      fromMemberId: "carol",
      toMemberId: "alice",
      cents: 790,
    });
  });

  it("omits members with zero net", () => {
    const { balances } = settleTrip(
      [
        { memberId: "paid", byCurrency: { MYR: 1000 } },
        { memberId: "owes", byCurrency: { MYR: -1000 } },
        { memberId: "clean", byCurrency: { MYR: 0 } },
      ],
      { MYR: 1 },
    );
    expect(balances.map((b) => b.memberId)).toEqual(["paid", "owes"]);
  });
});
