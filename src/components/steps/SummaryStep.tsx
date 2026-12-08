"use client";

import { useEffect, useMemo, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import { splitBill } from "@/lib/split";
import { formatCents } from "@/lib/money";
import { usePersistGuestBill } from "@/components/usePersistGuestBill";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; billId: string }
  | { kind: "error"; message: string };

export default function SummaryStep() {
  const bill = useBillStore((s) => s.bill);
  const assignments = useBillStore((s) => s.assignments);
  const pendingReceipt = useBillStore((s) => s.pendingReceipt);
  const serverBillId = useBillStore((s) => s.serverBillId);
  const trip = useBillStore((s) => s.trip);
  const tripMemberMap = useBillStore((s) => s.tripMemberMap);
  const payerMemberId = useBillStore((s) => s.payerMemberId);
  const markFinalized = useBillStore((s) => s.markFinalized);
  const resetAll = useBillStore((s) => s.resetAll);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const isDraft = serverBillId !== null && bill.status === "draft";

  usePersistGuestBill();

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setAuthReady(true);
    });
  }, []);

  const result = useMemo(() => splitBill(bill, assignments), [bill, assignments]);

  async function saveBill() {
    setSave({ kind: "saving" });
    try {
      const payload = {
        name: bill.name,
        currency: bill.currency,
        tax_cents: bill.tax_cents,
        service_charge_cents: bill.service_charge_cents,
        adjustment_cents: bill.adjustment_cents,
        tax_inclusive: bill.tax_inclusive,
        total_cents: bill.total_cents,
        items: bill.items.map((i) => ({
          id: i.id,
          name: i.name,
          price_cents: i.price_cents,
          split_all: i.split_all,
          sort_order: i.sort_order,
        })),
        participants: bill.participants.map((p) => ({
          id: p.id,
          display_name: p.display_name,
          sort_order: p.sort_order,
        })),
        assignments,
        status: "unsettled",
        // Trip mode fields (undefined → stripped by JSON for normal bills).
        ...(trip
          ? {
              trip_id: trip.id,
              payer_member_id: payerMemberId ?? undefined,
              participant_trip_members: Object.fromEntries(
                bill.participants.map((p) => [p.id, tripMemberMap[p.id]]),
              ),
            }
          : {}),
      };
      // Draft bills update in place; fresh bills POST.
      const res = isDraft
        ? await fetch(`/api/bills/${serverBillId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await ((): Promise<Response> => {
            const formData = new FormData();
            formData.append("payload", JSON.stringify(payload));
            if (pendingReceipt) formData.append("receipt", pendingReceipt);
            return fetch("/api/bills", { method: "POST", body: formData });
          })();
      const data = await res.json();
      if (!res.ok) {
        setSave({ kind: "error", message: data.error ?? "Save failed." });
        return;
      }
      const billId = isDraft ? serverBillId! : data.billId;
      if (isDraft) markFinalized();
      setSave({ kind: "saved", billId });
    } catch {
      setSave({ kind: "error", message: "Network error while saving." });
    }
  }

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

      {save.kind === "saved" ? (
        <div className="flex flex-col gap-2">
          <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
            ✓ Bill saved. Manage it — including share links — under{" "}
            <a href="/history" className="font-semibold underline">
              My bills
            </a>
            .
          </p>
          <button
            onClick={resetAll}
            className="rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-600"
          >
            Start a new bill
          </button>
        </div>
      ) : !authReady ? (
        <button
          disabled
          className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white opacity-60"
        >
          …
        </button>
      ) : user ? (
        <div className="flex flex-col gap-2">
          <button
            onClick={saveBill}
            disabled={save.kind === "saving"}
            className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {save.kind === "saving"
              ? "Saving…"
              : isDraft
                ? "Save & finalize draft"
                : "Save bill"}
          </button>
          {save.kind === "error" && (
            <p className="text-xs text-red-600">{save.message}</p>
          )}
          <button
            onClick={resetAll}
            className="rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-600"
          >
            Finish without saving
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <a
            href={`/auth/signin?next=${encodeURIComponent("/")}`}
            className="rounded-lg bg-emerald-600 px-4 py-3 text-center text-sm font-semibold text-white"
          >
            Sign in to save &amp; share
          </a>
          <p className="text-center text-xs text-slate-400">
            Your bill stays here while you sign in.
          </p>
          <button
            onClick={resetAll}
            className="rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-600"
          >
            Finish &amp; start a new bill
          </button>
        </div>
      )}
    </div>
  );
}
