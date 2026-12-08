"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Inline trip creation: name + how many people are going. Placeholder slots
 * ("Member 2..N") are created unclaimed; the owner auto-claims slot 1.
 * Friends claim their slots later via the share link.
 */
export default function CreateTripForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [count, setCount] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), member_count: count }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create the trip.");
        return;
      }
      setOpen(false);
      setName("");
      setCount(2);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-4 w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white"
      >
        + Create a trip
      </button>
    );
  }

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">New trip</h2>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Trip name, e.g. Bangkok 2026"
        className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
      <div className="mt-3 flex items-center gap-3">
        <span className="text-sm text-slate-600">How many people?</span>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCount((c) => Math.max(1, c - 1))}
            className="h-8 w-8 rounded-lg border border-slate-300 text-sm font-semibold text-slate-600 hover:border-emerald-400"
            aria-label="Fewer people"
          >
            −
          </button>
          <span className="w-8 text-center text-sm font-semibold tabular-nums">{count}</span>
          <button
            onClick={() => setCount((c) => Math.min(100, c + 1))}
            className="h-8 w-8 rounded-lg border border-slate-300 text-sm font-semibold text-slate-600 hover:border-emerald-400"
            aria-label="More people"
          >
            +
          </button>
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-400">
        You get slot 1; everyone else joins later via the share link and claims
        a spot. You can rename slots anytime.
      </p>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={create}
          disabled={busy || !name.trim()}
          className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Creating…" : "Create trip"}
        </button>
        <button
          onClick={() => setOpen(false)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600"
        >
          Cancel
        </button>
      </div>
    </section>
  );
}
