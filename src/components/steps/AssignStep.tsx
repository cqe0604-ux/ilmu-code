"use client";

import { useMemo } from "react";
import { useBillStore } from "@/store/useBillStore";
import { formatCents } from "@/lib/money";
import InviteFriends from "@/components/InviteFriends";

export default function AssignStep() {
  const bill = useBillStore((s) => s.bill);
  const assignments = useBillStore((s) => s.assignments);
  const toggle = useBillStore((s) => s.toggleParticipantForItem);
  const selectAll = useBillStore((s) => s.selectAllForItem);
  const goTo = useBillStore((s) => s.goTo);

  const blocked = useMemo(
    () =>
      bill.participants.length === 0 ||
      bill.items.length === 0 ||
      bill.items.some((item) => {
        const explicit = assignments[item.id];
        return explicit !== undefined && explicit.length === 0;
      }),
    [bill, assignments],
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-slate-500">
        Every item is split equally among everyone by default. Tap a name to
        include or exclude them from an item.
      </p>

      {bill.items.map((item) => {
        const selected =
          assignments[item.id] ?? bill.participants.map((p) => p.id);
        const perPerson =
          selected.length > 0
            ? Math.round(item.price_cents / selected.length)
            : null;
        return (
          <section
            key={item.id}
            className="rounded-xl bg-white p-4 shadow-sm"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
                {item.name || "Unnamed item"}
              </h3>
              <span className="text-sm text-slate-500">
                {bill.currency} {formatCents(item.price_cents)}
                {perPerson !== null && selected.length > 1 && (
                  <span className="ml-1 text-xs text-slate-400">
                    (~{formatCents(perPerson)}/person)
                  </span>
                )}
              </span>
            </div>
            {selected.length === 0 ? (
              <p className="mt-2 text-xs font-medium text-red-600">
                Not assigned to anyone — select at least one person.
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-400">
                {selected.length === bill.participants.length
                  ? "Everyone"
                  : `${selected.length} of ${bill.participants.length} people`}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {bill.participants.map((p) => {
                const checked = selected.includes(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => toggle(item.id, p.id)}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      checked
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {checked ? "✓ " : ""}
                    {p.display_name}
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => selectAll(item.id)}
              className="mt-3 text-xs text-slate-500 underline"
            >
              Select all
            </button>
          </section>
        );
      })}

      <button
        onClick={() => goTo("summary")}
        disabled={blocked}
        className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
      >
        Next: Summary →
      </button>
      {blocked && bill.items.length > 0 && bill.participants.length > 0 && (
        <p className="text-xs text-red-600">
          Assign every item to at least one person to continue.
        </p>
      )}

      <InviteFriends />
    </div>
  );
}
