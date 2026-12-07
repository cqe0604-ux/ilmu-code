"use client";

import { useMemo, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import { splitBill } from "@/lib/split";
import { formatCents } from "@/lib/money";

export default function SummaryStep() {
  const bill = useBillStore((s) => s.bill);
  const assignments = useBillStore((s) => s.assignments);
  const resetAll = useBillStore((s) => s.resetAll);
  const [notice, setNotice] = useState<string | null>(null);

  const result = useMemo(() => splitBill(bill, assignments), [bill, assignments]);

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          {bill.name || "Untitled bill"}
        </h2>
        <ul className="mt-3 divide-y">
          {result.splits.map((split) => {
            const participant = bill.participants.find(
              (p) => p.id === split.participantId,
            );
            return (
              <li
                key={split.participantId}
                className="flex items-baseline justify-between py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {participant?.display_name ?? "Unknown"}
                  </p>
                  <p className="text-xs text-slate-400">
                    items {formatCents(split.item_subtotal_cents)}
                    {split.tax_cents !== 0 &&
                      ` · tax ${formatCents(split.tax_cents)}`}
                    {split.service_charge_cents !== 0 &&
                      ` · svc ${formatCents(split.service_charge_cents)}`}
                    {split.adjustment_cents !== 0 &&
                      ` · adj ${formatCents(split.adjustment_cents)}`}
                  </p>
                </div>
                <p className="text-base font-semibold tabular-nums">
                  {bill.currency} {formatCents(split.total_cents)}
                </p>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex justify-between border-t pt-3 text-sm font-semibold">
          <span>Grand total</span>
          <span className="tabular-nums">
            {bill.currency}{" "}
            {formatCents(
              result.splits.reduce((s, p) => s + p.total_cents, 0) +
                result.unassigned_cents,
            )}
          </span>
        </div>
        {result.unassigned_cents > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
            ⚠ {formatCents(result.unassigned_cents)} of items are not assigned to
            anyone. Go back to Assign to include them.
          </p>
        )}
      </section>

      <button
        onClick={() => setNotice("Saving bills is coming in the next update.")}
        className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white"
      >
        Sign in to save &amp; share
      </button>
      <button
        onClick={resetAll}
        className="rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-600"
      >
        Finish &amp; start a new bill
      </button>
      {notice && <p className="text-center text-xs text-slate-500">{notice}</p>}
    </div>
  );
}
