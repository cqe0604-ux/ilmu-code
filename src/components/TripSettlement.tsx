"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "@/lib/money";

interface Transfer {
  fromName: string;
  toName: string;
  cents: number;
}

/**
 * Settlement panel: enter manual exchange rates for non-base currencies,
 * preview who-pays-whom, then confirm to settle (or reopen) the trip.
 * No live FX — rates are typed by hand.
 */
export default function TripSettlement({
  tripId,
  baseCurrency,
  status,
  currencies,
}: {
  tripId: string;
  baseCurrency: string;
  status: string;
  currencies: string[];
}) {
  const router = useRouter();
  const others = currencies.filter((c) => c !== baseCurrency);
  const [rates, setRates] = useState<Record<string, string>>(
    Object.fromEntries(others.map((c) => [c, ""])),
  );
  const [preview, setPreview] = useState<{
    balances: Array<{ displayName: string; cents: number }>;
    transfers: Transfer[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function buildRates(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [cur, val] of Object.entries(rates)) {
      const n = parseFloat(val);
      if (Number.isFinite(n) && n > 0) out[cur] = n;
      else if (val.trim() !== "") {
        // Invalid entry — treat the whole preview as invalid.
        out[cur] = -1;
      }
    }
    return out;
  }

  async function run(action: "preview" | "confirm") {
    setBusy(true);
    setError(null);
    const rateTable = buildRates();
    if (Object.values(rateTable).some((v) => v <= 0)) {
      setError("Exchange rates must be positive numbers (base units per 1 of that currency).");
      setBusy(false);
      return;
    }
    try {
      const res = await fetch(`/api/trips/${tripId}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, rates: rateTable }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Settlement failed.");
        return;
      }
      if (action === "confirm") {
        router.refresh();
      } else {
        setPreview(data);
      }
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    try {
      await fetch(`/api/trips/${tripId}/settle`, { method: "DELETE" });
      setPreview(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-5 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">
        Settlement {status === "settled" && "(settled)"}
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Fold every currency into {baseCurrency} with manual exchange rates
        (how many {baseCurrency} one unit of the currency is worth), then
        preview who pays whom.
      </p>
      {others.map((cur) => (
        <label key={cur} className="mt-2 flex items-center gap-2 text-sm">
          <span className="w-24 text-slate-600">1 {cur} =</span>
          <input
            value={rates[cur] ?? ""}
            onChange={(e) => setRates({ ...rates, [cur]: e.target.value })}
            inputMode="decimal"
            placeholder={baseCurrency}
            className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-right text-sm"
          />
          <span className="text-slate-400">{baseCurrency}</span>
        </label>
      ))}
      {others.length === 0 && (
        <p className="mt-2 text-xs text-slate-400">
          All bills are in {baseCurrency} — no rates needed.
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={() => void run("preview")}
          disabled={busy}
          className="flex-1 rounded-lg border border-emerald-600 px-3 py-2 text-sm font-semibold text-emerald-700 disabled:opacity-40"
        >
          {busy && status !== "settled" ? "Working…" : "Preview settlement"}
        </button>
        {status !== "settled" && (
          <button
            onClick={() => void run("confirm")}
            disabled={busy}
            className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Working…" : "Settle trip"}
          </button>
        )}
        {status === "settled" && (
          <button
            onClick={() => void reopen()}
            disabled={busy}
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 disabled:opacity-40"
          >
            {busy ? "Working…" : "Reopen trip"}
          </button>
        )}
      </div>

      {preview && (
        <div className="mt-4 border-t pt-3">
          <h3 className="text-sm font-semibold text-slate-700">Preview</h3>
          <ul className="mt-2 text-sm">
            {preview.balances.map((b) => (
              <li key={b.displayName} className="flex justify-between py-1">
                <span>{b.displayName}</span>
                <span
                  className={`tabular-nums font-semibold ${
                    b.cents < 0 ? "text-red-600" : "text-emerald-700"
                  }`}
                >
                  {baseCurrency} {formatCents(b.cents)}
                </span>
              </li>
            ))}
            {preview.balances.length === 0 && (
              <li className="py-1 text-slate-400">All square.</li>
            )}
          </ul>
          {preview.transfers.length > 0 && (
            <>
              <h3 className="mt-3 text-sm font-semibold text-slate-700">
                Suggested transfers
              </h3>
              <ul className="mt-1 text-sm">
                {preview.transfers.map((t, i) => (
                  <li key={i} className="py-1">
                    <span className="font-medium">{t.fromName}</span> pays{" "}
                    <span className="font-medium">{t.toName}</span>{" "}
                    <span className="tabular-nums">
                      {baseCurrency} {formatCents(t.cents)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
