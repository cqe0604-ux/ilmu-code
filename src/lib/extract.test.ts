import { describe, expect, it } from "vitest";
import {
  extractionSchema,
  normalizeRawExtraction,
  normalizeTransactionExtraction,
  transactionSchema,
} from "./extract";

describe("normalizeTransactionExtraction", () => {
  it("maps a flat transaction shape", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({
        type: "transaction",
        merchant: "Grab",
        amount: 32.5,
        currency: "MYR",
        date: "2026-12-01",
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data).toEqual({
        bill_name: "Grab",
        amount_cents: 3250,
        currency: "MYR",
        date: "2026-12-01",
      });
    }
  });

  it("maps a nested transaction_details variant", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({
        type: "transaction",
        transaction_details: {
          payee: "TNG - Petron",
          amount_paid: "RM 45.60",
          transaction_date: "01/12/2026 14:33",
        },
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.bill_name).toBe("TNG - Petron");
      expect(validated.data.amount_cents).toBe(4560);
      expect(validated.data.date).toBe(null); // DD/MM/YYYY is not ISO; unparseable as ISO
    }
  });

  it("parses string amounts with symbols and separators", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({
        merchant: "ShopeePay - Mamak",
        amount: "1,234.50",
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.amount_cents).toBe(123450);
      expect(validated.data.currency).toBe("MYR"); // default
      expect(validated.data.date).toBe(null);
    }
  });

  it("normalizes a natural-language date to ISO", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({
        merchant: "Maybank",
        amount: 100,
        date: "Dec 3, 2026",
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.date).toBe("2026-12-03");
    }
  });

  it("keeps an ISO date embedded in a timestamp string", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({
        merchant: "Grab",
        amount: 12,
        timestamp: "2026-12-05T18:22:41+08:00",
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.date).toBe("2026-12-05");
    }
  });

  it("defaults a missing merchant to empty and uppercase-copies currency", () => {
    const validated = transactionSchema.safeParse(
      normalizeTransactionExtraction({ amount: 9.9, currency: "usd" }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.bill_name).toBe("");
      expect(validated.data.currency).toBe("USD");
    }
  });
});

describe("normalizeRawExtraction (receipt regression)", () => {
  it("maps a flat receipt with merchant and items", () => {
    const validated = extractionSchema.safeParse(
      normalizeRawExtraction({
        merchant_name: "Mamak-era",
        currency: "MYR",
        items: [
          { item_name: "Nasi Lemak", quantity: 2, price: 6, total: 12 },
          { item_name: "Teh O", qty: 1, amount: 2.2 },
        ],
        tax: 0,
        total_amount: 14.2,
      }),
    );
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.bill_name).toBe("Mamak-era");
      expect(validated.data.items).toHaveLength(2);
      expect(validated.data.items[0]).toMatchObject({
        name: "Nasi Lemak",
        quantity: 2,
        unit_price: 6,
        line_total: 12,
      });
      expect(validated.data.total).toBe(14.2);
      expect(validated.data.tax_inclusive).toBe(true); // default
    }
  });
});
