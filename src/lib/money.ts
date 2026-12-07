/**
 * Integer-sen money helpers. All money math in this app uses integer minor
 * units (sen). Floats are never used for money.
 */

/** Parse a user-typed decimal amount like "12.34" or "-0.05" into sen. */
export function parseAmountToCents(input: string): number | null {
  const trimmed = input.trim().replace(/,/g, "");
  if (trimmed === "" || trimmed === "-" || trimmed === ".") return null;
  const match = /^(-?)(\d*)(?:\.(\d{0,2}))?$/.exec(trimmed);
  if (!match) return null;
  const [, sign, wholeStr, fracStr = ""] = match;
  if (wholeStr === "" && fracStr === "") return null;
  const whole = Number(wholeStr || "0");
  const frac = Number((fracStr + "00").slice(0, 2) || "0");
  const cents = whole * 100 + frac;
  return sign === "-" ? -cents : cents;
}

/** Format integer sen as a decimal string, e.g. 1234 -> "12.34". */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Distribute `amountCents` across `weights` proportionally using the
 * largest-remainder method. The results always sum exactly to `amountCents`
 * (including negative amounts) as long as the weights sum > 0.
 */
export function distributeProportionally(
  amountCents: number,
  weights: number[],
): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (n === 1) return [amountCents];

  const totalWeight = weights.reduce((s, w) => s + w, 0);
  if (totalWeight <= 0) {
    // Degenerate weights: distribute equally.
    return distributeProportionally(
      amountCents,
      new Array(n).fill(1),
    );
  }

  // Work on the absolute value and reapply the sign afterwards so the
  // largest-remainder logic behaves identically for discounts/negatives.
  const absAmount = Math.abs(amountCents);
  const sign = Math.sign(amountCents) || 1;

  const rawShares = weights.map((w) => (absAmount * w) / totalWeight);
  const floors = rawShares.map((v) => Math.floor(v));
  let remainder = absAmount - floors.reduce((s, v) => s + v, 0);

  // Hand out the leftover sen one at a time to the largest fractional parts.
  const order = rawShares
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) {
    floors[order[k].i] += 1;
  }

  return floors.map((v) => sign * v);
}
