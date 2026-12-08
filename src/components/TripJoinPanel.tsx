"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

interface Slot {
  id: string;
  display_name: string;
  claimed: boolean;
  isPlaceholder: boolean;
}

/**
 * Join panel for signed-in visitors on the shared trip page: pick an
 * unclaimed slot, confirm a pre-set name ("Join as Tammy?") or type their
 * own for a placeholder, then claim. One slot per user per trip.
 */
export default function TripJoinPanel({
  tripId,
  slots,
}: {
  tripId: string;
  slots: Slot[];
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Slot | null>(null);
  const [chosenName, setChosenName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setSignedIn(!!data.user));
  }, []);

  async function claim() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_id: pending.id,
          ...(pending.isPlaceholder && chosenName.trim()
            ? { display_name: chosenName.trim() }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not claim the spot.");
        return;
      }
      setPending(null);
      // Claiming changes the roster; reload re-renders with the new state.
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  if (signedIn === null) return null;

  const unclaimed = slots.filter((s) => !s.claimed);

  if (!signedIn) {
    return (
      <section className="mt-4 rounded-xl bg-amber-50 p-4 text-xs text-amber-800">
        Sign in and open this link again to claim a spot in the trip.
      </section>
    );
  }

  if (unclaimed.length === 0) {
    return (
      <section className="mt-4 rounded-xl bg-white p-4 text-sm text-slate-500 shadow-sm">
        All slots are taken — ask the trip owner to open a spot.
      </section>
    );
  }

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Join this trip</h2>
      <p className="mt-1 text-xs text-slate-500">
        Claim one of the open spots to appear in the roster.
      </p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {unclaimed.map((slot) => (
          <li key={slot.id}>
            <button
              onClick={() => {
                setPending(slot);
                setChosenName(slot.isPlaceholder ? "" : slot.display_name);
              }}
              className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              {slot.isPlaceholder ? `Claim ${slot.display_name}` : `Join as ${slot.display_name}`}
            </button>
          </li>
        ))}
      </ul>

      {pending && (
        <div className="mt-3 rounded-lg border border-slate-200 p-3">
          {pending.isPlaceholder ? (
            <label className="block text-sm">
              <span className="text-xs text-slate-500">Your name for this spot</span>
              <input
                value={chosenName}
                onChange={(e) => setChosenName(e.target.value)}
                placeholder="e.g. Tammy"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          ) : (
            <p className="text-sm text-slate-700">
              Join as <span className="font-semibold">{pending.display_name}</span>?
            </p>
          )}
          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => void claim()}
              disabled={busy || (pending.isPlaceholder && !chosenName.trim())}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {busy ? "Claiming…" : "Confirm"}
            </button>
            <button
              onClick={() => setPending(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
