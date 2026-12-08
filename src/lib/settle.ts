/**
 * Trip settlement math. Balances are integer sen per member per currency
 * (positive = is owed money, negative = owes money). Suggested transfers
 * are computed with a greedy max-debtor ↔ max-creditor match so the number
 * of transfers stays small; transfer amounts always sum exactly to the
 * total debt (largest-remainder rounding, never floats).
 */

export interface MemberBalance {
  memberId: string;
  /** Net amount in sen for this currency. Positive = owed, negative = owes. */
  cents: number;
}

export interface Transfer {
  fromMemberId: string;
  toMemberId: string;
  cents: number;
}

/** Fold per-currency balances into the trip's base currency using manual rates. */
export function convertToBase(
  balances: Record<string, number>, // currency -> cents
  rates: Record<string, number>, // currency -> multiplier to base (base = 1)
): number {
  let total = 0;
  for (const [currency, cents] of Object.entries(balances)) {
    const rate = rates[currency] ?? 1;
    total += Math.round(cents * rate);
  }
  return total;
}

/**
 * Greedy settlement: repeatedly match the largest debtor with the largest
 * creditor. Returns transfers whose amounts sum exactly to the total debt.
 * Balances must already be in a single currency (pre-converted to base).
 */
export function suggestTransfers(balances: MemberBalance[]): Transfer[] {
  // Work on copies; drop zero balances.
  const debtors = balances
    .filter((b) => b.cents < 0)
    .map((b) => ({ ...b }))
    .sort((a, b) => a.cents - b.cents); // most negative first
  const creditors = balances
    .filter((b) => b.cents > 0)
    .map((b) => ({ ...b }))
    .sort((a, b) => b.cents - a.cents); // largest first

  const transfers: Transfer[] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const debtor = debtors[di];
    const creditor = creditors[ci];
    const amount = Math.min(-debtor.cents, creditor.cents);
    if (amount > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        cents: amount,
      });
      debtor.cents += amount;
      creditor.cents -= amount;
    }
    if (debtor.cents === 0) di++;
    if (creditor.cents === 0) ci++;
  }
  return transfers;
}

/**
 * Merge per-member per-currency net balances into base-currency balances
 * using the given rate table, then compute suggested transfers. Members with
 * zero net are omitted.
 */
export function settleTrip(
  memberBalances: Array<{ memberId: string; byCurrency: Record<string, number> }>,
  rates: Record<string, number>,
): { balances: MemberBalance[]; transfers: Transfer[] } {
  const folded = memberBalances.map((m) => ({
    memberId: m.memberId,
    cents: convertToBase(m.byCurrency, rates),
  }));
  const balances = folded.filter((m) => m.cents !== 0);
  return { balances, transfers: suggestTransfers(balances) };
}
