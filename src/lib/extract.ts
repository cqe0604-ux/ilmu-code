import { z } from "zod";

export const extractionSchema = z.object({
  bill_name: z.string().default(""),
  currency: z.string().default("MYR"),
  items: z
    .array(
      z.object({
        name: z.string(),
        quantity: z.number(),
        unit_price: z.number(),
        line_total: z.number(),
      }),
    )
    .default([]),
  tax_amount: z.number().default(0),
  service_charge_amount: z.number().default(0),
  service_charge_percent: z.number().nullable().default(null),
  rounding_or_discount: z.number().default(0),
  tax_inclusive: z.boolean().default(true),
  total: z.number().default(0),
});

export type ExtractionResult = z.infer<typeof extractionSchema>;

/** Canonical shape for a transaction-record extraction (TNG/bank/card). */
export const transactionSchema = z.object({
  bill_name: z.string().max(200).default(""),
  amount_cents: z.number().int(),
  currency: z.string().length(3).default("MYR"),
  /** ISO date string when shown on the record, else null. */
  date: z.string().nullable().default(null),
});

export type TransactionExtraction = z.infer<typeof transactionSchema>;

const pickNumber = (obj: Record<string, unknown>, keys: string[]): number | undefined => {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v.replace(/[^0-9.\-]/g, ""));
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
};

const pickString = (obj: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return undefined;
};

const pickBool = (obj: Record<string, unknown>, keys: string[]): boolean | undefined => {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "boolean") return v;
  }
  return undefined;
};

/** First existing object-valued key among `keys`, else {}. */
const nestedBlock = (
  obj: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> => {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      return v as Record<string, unknown>;
    }
  }
  return {};
};

/**
 * Vision models don't reliably follow our exact key names — they return
 * variants like merchant_name/item_name/price/total_amount. Map whatever
 * came back into our canonical schema before strict validation.
 */
export function normalizeRawExtraction(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const obj = raw as Record<string, unknown>;

  // Some responses nest the merchant block under merchant_info / merchant.
  const merchant = nestedBlock(obj, ["merchant_info", "merchant"]) as Record<
    string,
    unknown
  >;
  // Totals may be flat or nested under totals / financial_summary / invoice_details.
  const totalsBlock = nestedBlock(obj, ["totals", "financial_summary"]);
  const invoiceBlock =
    typeof obj.invoice_details === "object" && obj.invoice_details !== null
      ? (obj.invoice_details as Record<string, unknown>)
      : {};
  // tax_details may be an array of rows or a single object.
  const taxRows: Array<Record<string, unknown>> = Array.isArray(obj.tax_details)
    ? (obj.tax_details as Array<Record<string, unknown>>).filter(
        (t) => typeof t === "object" && t !== null,
      )
    : typeof obj.tax_details === "object" && obj.tax_details !== null
      ? [obj.tax_details as Record<string, unknown>]
      : [];

  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items = rawItems
    .filter((it): it is Record<string, unknown> =>
      typeof it === "object" && it !== null)
    .map((it) => {
      const quantity = pickNumber(it, ["quantity", "qty"]) ?? 1;
      const lineTotal =
        pickNumber(it, ["line_total", "total", "amount", "price", "unit_price"]) ?? 0;
      const unitPrice =
        pickNumber(it, ["unit_price", "price"]) ??
        (quantity > 0 ? lineTotal / quantity : lineTotal);
      return {
        name: pickString(it, ["name", "item_name", "description", "item"]) ?? "",
        quantity,
        unit_price: Number.isFinite(unitPrice) ? unitPrice : lineTotal,
        line_total: lineTotal,
      };
    });

  // Tax: explicit flat key wins, then tax_details rows (prefer the tax value
  // over the taxable base amount).
  let taxAmount = pickNumber(obj, ["tax_amount", "tax", "sst", "sst_amount"]);
  if (taxAmount === undefined && taxRows.length > 0) {
    taxAmount = taxRows.reduce(
      (sum, t) =>
        sum +
        (pickNumber(t, ["tax_amount", "tax", "value"]) ??
          pickNumber(t, ["amount"]) ??
          0),
      0,
    );
  }

  let total =
    pickNumber(totalsBlock, ["total", "total_amount", "grand_total", "amount_due"]) ??
    pickNumber(obj, ["total", "total_amount", "grand_total", "amount_due"]) ??
    pickNumber(invoiceBlock, ["total", "total_amount"]);
  if (total === undefined) {
    total =
      pickNumber(totalsBlock, ["sub_total", "subtotal", "amount"]) ??
      pickNumber(obj, ["subtotal", "sub_total", "amount"]);
  }

  const billName =
    pickString(obj, ["bill_name", "merchant_name", "store_name", "restaurant_name"]) ??
    pickString(merchant, ["name", "merchant_name"]) ??
    "";

  return {
    bill_name: billName,
    currency: pickString(obj, ["currency"]) ?? "MYR",
    items,
    tax_amount: taxAmount ?? 0,
    service_charge_amount:
      pickNumber(obj, ["service_charge_amount", "service_charge", "service"]) ?? 0,
    service_charge_percent:
      pickNumber(obj, ["service_charge_percent", "service_charge_rate", "service_percent"]) ?? null,
    rounding_or_discount:
      pickNumber(totalsBlock, ["rounding", "rounding_or_discount", "discount", "adjustment"]) ??
      pickNumber(obj, ["rounding_or_discount", "rounding", "discount", "adjustment"]) ??
      0,
    tax_inclusive:
      pickBool(obj, ["tax_inclusive"]) ?? true,
    total: total ?? 0,
  };
}

const EXTRACTION_PROMPT_BODY = `You are a receipt extraction engine. Extract structured data from this receipt image.

Return ONLY a JSON object with exactly this shape:
{
  "bill_name": string,            // store/restaurant name if visible, else ""
  "currency": string,             // ISO code, default "MYR"
  "items": [                      // purchasable line items only
    { "name": string, "quantity": number, "unit_price": number, "line_total": number }
  ],
  "tax_amount": number,           // printed tax (e.g. SST) as an amount
  "service_charge_amount": number,// printed service charge as an amount
  "service_charge_percent": number,// printed service charge rate (e.g. 10), or 0 if not shown
  "rounding_or_discount": number, // rounding +/- or discount (negative if discount)
  "tax_inclusive": boolean,       // true if item prices ALREADY include tax
  "total": number                 // final printed total
}

Rules:
- Use plain numbers, no currency symbols or thousand separators.
- IGNORE sub-lines that print a 0.00 price (e.g. ":Telur Goreng", ":Thigh"); if a
  modifier line describes a parent item, fold it into the parent item's name.
- Malaysian SST receipts are usually tax-inclusive: item prices already contain
  the tax and the tax line at the bottom is informational. If
  sum(items.line_total) + rounding_or_discount === total, set tax_inclusive true.
- quantity is the number of units of that item; unit_price is per unit;
  line_total = quantity * unit_price (or the printed amount for that line).`;

/**
 * Classify the image and extract accordingly in one call. Transaction
 * records (TNG/bank/card payment confirmations) have no itemized lines —
 * only a counterparty and a paid amount.
 */
const EXTRACTION_PROMPT = `${EXTRACTION_PROMPT_BODY}

First, classify the image:
- "receipt": an itemized receipt or invoice (restaurant bill, hotel folio,
  store receipt with line items and a printed total).
- "transaction": a payment confirmation / transaction record from an e-wallet,
  banking or card app (e.g. TNG e-wallet "Payment successful", GrabPay receipt
  screen, bank transfer confirmation). No itemized lines, just who was paid
  and how much.
- "unknown": anything else (account balance screens, statements, unrelated
  images). When unsure, prefer "unknown".

Return ONLY a JSON object:
{"type": "receipt", ...receipt fields as specified below}
{"type": "transaction", "merchant": string, "amount": number, "currency": string, "date": string|null}
{"type": "unknown"}

For "transaction":
- merchant: the counterparty shown in the app (e.g. "Grab", "TNG - Petron",
  "ShopeePay - Mamak"): the payment recipient, NOT the user's own name.
- amount: the single paid amount as a plain number (no symbols/separators).
  Use the "amount paid"/"total" figure, never a balance.
- date: the transaction date as ISO "YYYY-MM-DD" when shown, else null.
- IGNORE balances, account numbers, card digits and phone numbers.
- If no clear payment amount is visible, return {"type": "unknown"}.`;

const CENTS = (v: number) => Math.round(v * 100);

/**
 * Map an arbitrary transaction-record JSON (ILMU returns varying key shapes)
 * into the canonical transactionSchema shape.
 */
export function normalizeTransactionExtraction(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const obj = raw as Record<string, unknown>;

  // Nested blocks seen from ILMU variants: transaction_details / payment / data.
  const nested = nestedBlock(obj, [
    "transaction_details",
    "transaction",
    "payment",
    "payment_details",
    "data",
  ]);

  const billName =
    pickString(obj, ["merchant", "merchant_name", "recipient", "payee", "to", "name"]) ??
    pickString(nested, ["merchant", "merchant_name", "recipient", "payee", "to", "name"]) ??
    "";

  // Prefer the explicit paid amount over totals that could be balances.
  const amount =
    pickNumber(obj, ["amount", "amount_paid", "paid_amount", "total", "payment_amount"]) ??
    pickNumber(nested, ["amount", "amount_paid", "paid_amount", "total", "payment_amount"]) ??
    0;

  // String amounts may carry symbols/separators: "RM 32.50", "1,234.00".
  const amountRaw =
    pickString(obj, ["amount", "amount_paid", "paid_amount", "total", "payment_amount"]) ??
    pickString(nested, ["amount", "amount_paid", "paid_amount", "total", "payment_amount"]);
  const amountFromStr = amountRaw
    ? Number(amountRaw.replace(/[^0-9.\-]/g, ""))
    : NaN;

  const currency =
    (
      pickString(obj, ["currency"]) ??
      pickString(nested, ["currency"]) ??
      ""
    ).toUpperCase() || "MYR";

  // Normalize dates conservatively: only trust ISO (YYYY-MM-DD, optionally
  // with time) and textual month names. Ambiguous numeric formats like
  // DD/MM/YYYY are rejected — guessing day/month order risks wrong dates.
  const dateRaw =
    pickString(obj, ["date", "transaction_date", "timestamp", "datetime", "time"]) ??
    pickString(nested, ["date", "transaction_date", "timestamp", "datetime", "time"]) ??
    null;
  let date: string | null = null;
  if (dateRaw) {
    const isoMatch = /(\d{4})-(\d{2})-(\d{2})/.exec(dateRaw);
    const textualMatch =
      /([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(dateRaw) ??
      /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9}),?\s+(\d{4})/.exec(dateRaw);
    if (isoMatch) {
      date = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    } else if (textualMatch) {
      // Parse with the matched pieces via UTC to avoid timezone shifts.
      const parsed = new Date(`${textualMatch[0]} UTC`);
      if (!Number.isNaN(parsed.getTime())) {
        // Rebuild from the UTC parts the browser parsed.
        date = parsed.toISOString().slice(0, 10);
      }
    }
  }

  return {
    bill_name: billName,
    amount_cents: Number.isFinite(amountFromStr) && amountRaw ? CENTS(amountFromStr) : CENTS(amount),
    currency,
    date,
  };
}

export interface ProcessedExtraction {
  bill_name: string;
  currency: string;
  items: Array<{ name: string; price_cents: number }>;
  tax_cents: number;
  service_charge_cents: number;
  /** Detected service charge rate in percent, when the receipt shows one. */
  service_charge_percent: number | null;
  adjustment_cents: number;
  tax_inclusive: boolean;
  total_cents: number;
  /** Non-null when computed item sum disagrees with the printed total. */
  mismatch: string | null;
}

/**
 * Convert a validated extraction into wizard-ready integer-sen data:
 * expand quantity > 1 into single-unit rows (distributing line totals with
 * largest-remainder so rows sum exactly), fold 0.00 modifier lines, and
 * zero the tax on tax-inclusive receipts where items already sum to total.
 */
export function processExtraction(
  result: ExtractionResult,
): ProcessedExtraction {
  // Fold zero-price modifier lines into the previous item's name.
  const folded: Array<{ name: string; quantity: number; line_total_cents: number }> = [];
  for (const item of result.items) {
    const lineTotalCents = CENTS(item.line_total);
    if (lineTotalCents === 0 && folded.length > 0) {
      folded[folded.length - 1].name =
        `${folded[folded.length - 1].name} ${item.name}`.trim();
      continue;
    }
    folded.push({
      name: item.name,
      quantity: Math.max(1, Math.round(item.quantity) || 1),
      line_total_cents: lineTotalCents,
    });
  }

  // Expand quantity > 1 into single-unit rows; distribute an odd line total
  // across units with largest remainder (e.g. 3 for RM 10.00 -> 334/333/333).
  const items: Array<{ name: string; price_cents: number }> = [];
  for (const item of folded) {
    const qty = item.quantity;
    if (qty <= 1) {
      items.push({ name: item.name, price_cents: item.line_total_cents });
      continue;
    }
    const base = Math.floor(item.line_total_cents / qty);
    let remainder = item.line_total_cents - base * qty;
    for (let i = 0; i < qty; i++) {
      const extra = remainder > 0 ? 1 : 0;
      if (extra) remainder--;
      items.push({ name: item.name, price_cents: base + extra });
    }
  }

  const itemsSumCents = items.reduce((s, i) => s + i.price_cents, 0);
  const taxCents = CENTS(result.tax_amount);
  const serviceCents = CENTS(result.service_charge_amount);
  const adjustmentCents = CENTS(result.rounding_or_discount);
  const totalCents = CENTS(result.total);

  // Detect the printed service charge rate (e.g. "Service Charge 10%") so the
  // UI can pre-fill its custom percentage box.
  let servicePercent: number | null = null;
  const printedServicePercent = pickNumber(
    result as unknown as Record<string, unknown>,
    ["service_charge_percent", "service_charge_rate", "service_percent"],
  );
  if (printedServicePercent !== undefined && printedServicePercent > 0) {
    servicePercent = printedServicePercent;
  } else if (
    serviceCents > 0 &&
    itemsSumCents > 0 &&
    Math.round((serviceCents / itemsSumCents) * 100) ===
      (serviceCents * 100) / itemsSumCents
  ) {
    // No printed rate: infer it only when it's an exact whole percent.
    servicePercent = (serviceCents * 100) / itemsSumCents;
  }

  // Tax-inclusive + items already reconcile: the printed tax is informational,
  // do not double-add it.
  let taxCentsFinal = taxCents;
  if (result.tax_inclusive && itemsSumCents + adjustmentCents === totalCents) {
    taxCentsFinal = 0;
  }

  const computedTotal =
    itemsSumCents +
    (result.tax_inclusive ? 0 : taxCentsFinal) +
    serviceCents +
    adjustmentCents;

  const mismatch =
    computedTotal !== totalCents
      ? `Items + charges (${(computedTotal / 100).toFixed(2)} ${result.currency}) don't match the printed total (${(totalCents / 100).toFixed(2)} ${result.currency}) — please review.`
      : null;

  return {
    bill_name: result.bill_name,
    currency: result.currency,
    items,
    tax_cents: taxCentsFinal,
    service_charge_cents: serviceCents,
    service_charge_percent: servicePercent,
    adjustment_cents: adjustmentCents,
    tax_inclusive: result.tax_inclusive,
    total_cents: totalCents,
    mismatch,
  };
}
