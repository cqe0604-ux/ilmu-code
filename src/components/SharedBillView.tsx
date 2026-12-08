"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { splitBill } from "@/lib/split";
import { formatCents } from "@/lib/money";
import type { Bill, ItemAssignment } from "@/lib/bill";

interface SharedState {
  bill: Bill;
  ownerName: string;
  participants: Array<{ id: string; display_name: string; is_claimed: boolean; sort_order: number }>;
  assignments: ItemAssignment;
  assignments_version: number;
  confirmed_version: number | null;
}

const LS_PREFIX = "bill-splitter:shared:";
const POLL_MS = 4000;

/** The participant slot this visitor claimed on this shared bill, if any. */
function getMySlot(token: string): string | null {
  try {
    return localStorage.getItem(LS_PREFIX + token);
  } catch {
    return null;
  }
}

export default function SharedBillView({
  token,
  billId,
}: {
  token: string;
  billId: string;
}) {
  const [state, setState] = useState<SharedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [mySlot, setMySlot] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [justClaimed, setJustClaimed] = useState(false);
  const [removed, setRemoved] = useState(false);
  /** Server version behind the current local state (optimistic base). */
  const lastSeenVersion = useRef<number | null>(null);
  /** Items with in-flight optimistic edits the poll must not clobber. */
  const inFlightItems = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/share/${token}`, { cache: "no-store" });
      if (!res.ok) {
        setError("This link is no longer valid.");
        return;
      }
      const data = await res.json();
      // Removal detection: only flag when a slot we previously saw has
      // disappeared (avoids transient false positives mid-update).
      const slot = getMySlot(token);
      if (slot) {
        setState((prev) => {
          const wasPresent =
            prev === null ||
            prev.participants.some((p) => p.id === slot);
          const nowPresent = data.participants.some(
            (p: { id: string }) => p.id === slot,
          );
          if (wasPresent && !nowPresent) {
            setRemoved(true);
          }
          return prev;
        });
      }
      // Sync hardening: only take server assignments when the server version
      // advanced past what we've seen and nothing is in-flight locally.
      const serverVersion = data.assignments_version;
      setState((prev) => {
        const canTakeAssignments =
          lastSeenVersion.current === null ||
          (serverVersion > (prev?.assignments_version ?? 0) &&
            inFlightItems.current.size === 0);
        if (canTakeAssignments) {
          lastSeenVersion.current = serverVersion;
        }
        return {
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
          ownerName: data.owner_name,
          participants: data.participants,
          assignments: canTakeAssignments
            ? data.assignments
            : (prev?.assignments ?? data.assignments),
          assignments_version: Math.max(
            serverVersion,
            prev?.assignments_version ?? 0,
          ),
          confirmed_version: data.confirmed_version,
        };
      });
      setError(null);
    } catch {
      // Transient network error — keep showing the last state.
    }
  }, [token]);

  useEffect(() => {
    setMySlot(getMySlot(token));
    void refresh();
    const interval = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(interval);
  }, [token, refresh]);

  const result = useMemo(
    () => (state ? splitBill(state.bill, state.assignments) : null),
    [state],
  );

  async function toggleParticipant(itemId: string, participantId: string) {
    if (!state || busyItem) return;
    setBusyItem(itemId);
    inFlightItems.current.add(itemId);
    const current =
      state.assignments[itemId] ?? state.participants.map((p) => p.id);
    const next = current.includes(participantId)
      ? current.filter((id) => id !== participantId)
      : [...current, participantId];
    // Optimistic update.
    setState({
      ...state,
      assignments: { ...state.assignments, [itemId]: next },
    });
    try {
      const res = await fetch(`/api/share/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign",
          itemId,
          participantIds: next,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        lastSeenVersion.current = data.assignments_version;
      }
    } finally {
      inFlightItems.current.delete(itemId);
      setBusyItem(null);
      void refresh();
    }
  }

  async function claimSlot(participantId: string) {
    if (!state) return;
    const displayName = nameInput.trim();
    const res = await fetch(`/api/share/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "claim",
        participantId,
        displayName: displayName || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.code === "slot_taken") {
        setError("Someone just claimed that slot — the list above is live.");
        void refresh();
      } else {
        setError(data.error ?? "Could not claim this slot.");
      }
      return;
    }
    try {
      localStorage.setItem(LS_PREFIX + token, participantId);
    } catch {
      // Storage blocked — claim still works for this visit.
    }
    setMySlot(participantId);
    setJustClaimed(true);
    setError(null);
    void refresh();
  }

  async function renameSlot(participantId: string) {
    const displayName = nameInput.trim();
    if (!displayName) return;
    const res = await fetch(`/api/share/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "rename",
        participantId,
        displayName,
        claimedBy: mySlot,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not rename.");
      return;
    }
    setNameInput("");
    void refresh();
  }

  if (error && !state) {
    return (
      <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-700">
        {error}
      </p>
    );
  }
  if (!state || !result) {
    return <p className="mt-6 text-sm text-slate-400">Loading…</p>;
  }

  const stale =
    state.confirmed_version !== null &&
    state.assignments_version !== state.confirmed_version;

  const unclaimed = state.participants.filter((p) => !p.is_claimed);
  const myParticipant = state.participants.find((p) => p.id === mySlot);
  // Spectator: no slot and none open (either overflow or after removal).
  const spectator = !mySlot && unclaimed.length === 0;

  return (
    <div className="mt-4 flex flex-col gap-4">
      {removed && (
        <p className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-700">
          You&apos;ve been removed from this bill by the owner. You can still
          view the split, but you can no longer edit it.
        </p>
      )}
      {!removed && spectator && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-700">
          All {state.participants.length} slots are taken — ask {state.ownerName}{" "}
          to add you on their bill. You can view the split below.
        </p>
      )}
      {stale && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-700">
          Summary isn&apos;t up to date — contact {state.ownerName}.
        </p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}

      {/* Claim / identify yourself */}
      {unclaimed.length > 0 && !mySlot && (
        <section className="rounded-xl bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">This is you</h2>
          <p className="mt-1 text-xs text-slate-500">
            Tap an open slot and enter your name to claim it.
          </p>
          <input
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Your name"
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            aria-label="Your name"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {unclaimed.map((p) => (
              <button
                key={p.id}
                onClick={() => claimSlot(p.id)}
                className="rounded-full border border-dashed border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-500 hover:border-emerald-400 hover:text-emerald-600"
              >
                Claim &ldquo;{p.display_name}&rdquo;
              </button>
            ))}
          </div>
        </section>
      )}
      {mySlot && (
        <section className="rounded-xl bg-emerald-50 p-4 shadow-sm">
          <p className="text-sm text-emerald-800">
            {justClaimed ? "You claimed " : "You are "}
            <span className="font-semibold">
              {myParticipant?.display_name ?? "a slot"}
            </span>
            .
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Change your name"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              aria-label="Change your name"
            />
            <button
              onClick={() => renameSlot(mySlot)}
              disabled={!nameInput.trim()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 disabled:opacity-40"
            >
              Rename
            </button>
          </div>
        </section>
      )}

      {/* Assign per item */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          Tap to include/exclude yourself per item
        </h2>
        <ul className="mt-2 divide-y">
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
                    const isMine = p.id === mySlot;
                    return (
                      <button
                        key={p.id}
                        onClick={() => toggleParticipant(item.id, p.id)}
                        disabled={busyItem === item.id || spectator}
                        className={`rounded-full px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                          isMine
                            ? checked
                              ? "bg-emerald-600 text-white ring-2 ring-emerald-200"
                              : "border border-emerald-300 bg-white text-emerald-600"
                            : checked
                              ? "bg-slate-600 text-white"
                              : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {checked ? "✓ " : ""}
                        {p.display_name}
                        {isMine ? " (you)" : ""}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Split summary */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Who pays what</h2>
        <ul className="mt-2 divide-y">
          {result.splits.map((split) => {
            const person = state.participants.find(
              (p) => p.id === split.participantId,
            );
            return (
              <li
                key={split.participantId}
                className="flex items-baseline justify-between py-2.5"
              >
                <p className="min-w-0 truncate text-sm">
                  {person?.display_name ?? "Unknown"}
                </p>
                <p className="text-sm font-semibold tabular-nums">
                  {state.bill.currency} {formatCents(split.total_cents)}
                </p>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex justify-between border-t pt-2.5 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">
            {state.bill.currency} {formatCents(state.bill.total_cents)}
          </span>
        </div>
        {result.unassigned_cents > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
            ⚠ {formatCents(result.unassigned_cents)} of items are unassigned.
          </p>
        )}
      </section>
    </div>
  );
}
