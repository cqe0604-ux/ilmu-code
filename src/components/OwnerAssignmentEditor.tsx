"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { splitBill } from "@/lib/split";
import { formatCents } from "@/lib/money";
import type { Bill, ItemAssignment } from "@/lib/bill";

interface CollabState {
  bill: Bill;
  participants: Array<{ id: string; display_name: string; is_claimed: boolean; sort_order: number }>;
  assignments: ItemAssignment;
  assignments_version: number;
  confirmed_version: number | null;
}

const POLL_MS = 4000;

/**
 * Owner-side live assignment editor. Same chip interaction as the shared
 * view, plus owner-only participant powers (add / unclaim / rename /
 * remove). Polls /collab so collaborator claims show up live.
 */
export default function OwnerAssignmentEditor({ billId }: { billId: string }) {
  const [state, setState] = useState<CollabState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/bills/${billId}/collab`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setState({
        bill: {
          id: data.bill.id,
          owner_id: null,
          name: data.bill.name,
          currency: data.bill.currency,
          tax_cents: data.bill.tax_cents,
          service_charge_cents: data.bill.service_charge_cents,
          adjustment_cents: data.bill.adjustment_cents,
          tax_inclusive: data.bill.tax_inclusive,
          total_cents: data.bill.total_cents,
          status: "unsettled" as const,
          items: data.items,
          participants: data.participants,
          created_at: null,
          updated_at: null,
        },
        participants: data.participants,
        assignments: data.assignments,
        assignments_version: data.assignments_version,
        confirmed_version: data.confirmed_version,
      });
    } catch {
      // transient
    }
  }, [billId]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  const result = useMemo(
    () => (state ? splitBill(state.bill, state.assignments) : null),
    [state],
  );

  async function toggleParticipant(itemId: string, participantId: string) {
    if (!state || busy) return;
    setBusy(true);
    const current = state.assignments[itemId] ?? state.participants.map((p) => p.id);
    const next = current.includes(participantId)
      ? current.filter((id) => id !== participantId)
      : [...current, participantId];
    setState({ ...state, assignments: { ...state.assignments, [itemId]: next } });
    try {
      await fetch(`/api/bills/${billId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, participantIds: next }),
      });
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  async function participantAction(
    action: "add" | "unclaim" | "rename" | "remove",
    participantId?: string,
    displayName?: string,
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/bills/${billId}/participants`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, participantId, displayName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Action failed.");
        return;
      }
      setNewName("");
      void refresh();
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  if (!state || !result) return null;

  const stale =
    state.confirmed_version !== null &&
    state.assignments_version !== state.confirmed_version;

  const btn =
    "rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50";

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="text-sm font-semibold text-slate-700">
          Edit assignments {open ? "▾" : "▸"}
        </span>
        <span className="text-xs text-slate-400">
          {open ? "changes sync to the shared view" : "tap to edit"}
        </span>
      </button>

      {stale && (
        <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
          Assignments changed since the split was confirmed — re-confirm on the
          Share &amp; confirm card when ready.
        </p>
      )}

      {open && (
        <>
          {/* Items with chips */}
          <ul className="mt-3 divide-y">
            {state.bill.items.map((item) => {
              const selected =
                state.assignments[item.id] ?? state.participants.map((p) => p.id);
              return (
                <li key={item.id} className="py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="min-w-0 flex-1 truncate text-sm font-medium">
                      {item.name || "Unnamed item"}
                    </p>
                    <p className="text-sm tabular-nums text-slate-600">
                      {state.bill.currency} {formatCents(item.price_cents)}
                    </p>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {state.participants.map((p) => {
                      const checked = selected.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          onClick={() => toggleParticipant(item.id, p.id)}
                          disabled={busy}
                          className={`rounded-full px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                            checked
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {checked ? "✓ " : ""}
                          {p.display_name}
                          {p.is_claimed ? "" : " (open)"}
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>

          {/* People management */}
          <div className="mt-3 border-t pt-3">
            <h3 className="text-xs font-semibold text-slate-500">
              People ({state.participants.length})
            </h3>
            <ul className="mt-2 flex flex-col gap-2">
              {state.participants.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {p.display_name}
                    {p.is_claimed ? "" : " · open slot"}
                  </span>
                  {p.is_claimed && (
                    <button
                      onClick={() => participantAction("unclaim", p.id)}
                      disabled={busy}
                      className={btn}
                    >
                      Unclaim
                    </button>
                  )}
                  <button
                    onClick={() => {
                      const name = window.prompt("Rename to:", p.display_name);
                      if (name && name.trim()) {
                        void participantAction("rename", p.id, name.trim());
                      }
                    }}
                    disabled={busy}
                    className={btn}
                  >
                    Rename
                  </button>
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          `Remove ${p.display_name}? Their item assignments are cleared.`,
                        )
                      ) {
                        void participantAction("remove", p.id);
                      }
                    }}
                    disabled={busy || state.participants.length <= 1}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-400 hover:border-red-400 hover:text-red-500 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <button
                onClick={() => participantAction("add")}
                disabled={busy}
                className={btn}
              >
                + Add person
              </button>
            </div>
            {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          </div>

          {/* Live split */}
          <div className="mt-3 border-t pt-3">
            <h3 className="text-xs font-semibold text-slate-500">Live split</h3>
            <ul className="mt-1">
              {result.splits.map((split) => {
                const person = state.participants.find(
                  (p) => p.id === split.participantId,
                );
                return (
                  <li
                    key={split.participantId}
                    className="flex justify-between py-1 text-sm"
                  >
                    <span className="min-w-0 truncate text-slate-600">
                      {person?.display_name ?? "Unknown"}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {state.bill.currency} {formatCents(split.total_cents)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
