"use client";

import { useEffect, useState } from "react";

/**
 * Trip share card: create/copy/regenerate/revoke the read-only share link.
 * Same lifecycle as the bill share controls (ShareControls.tsx).
 */
export default function TripShareControls({
  tripId,
  initialToken,
}: {
  tripId: string;
  initialToken: string | null;
}) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  async function createOrRegenerate() {
    setBusy(true);
    try {
      const res = await fetch(`/api/trips/${tripId}/share`, { method: "POST" });
      const data = await res.json();
      if (res.ok) setToken(data.shareToken);
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    try {
      await fetch(`/api/trips/${tripId}/share`, { method: "DELETE" });
      setToken(null);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!token) return;
    await navigator.clipboard.writeText(`${window.location.origin}/t/${token}`);
    setCopied(true);
  }

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Invite friends</h2>
      {token ? (
        <>
          <p className="mt-1 text-xs text-slate-500">
            Friends who sign in and open this link claim a spot and join the
            trip; anyone else can view it read-only.
          </p>
          <div className="mt-2 flex gap-2">
            <input
              readOnly
              value={`${typeof window !== "undefined" ? window.location.origin : ""}/t/${token}`}
              onFocus={(e) => e.target.select()}
              aria-label="Trip share link"
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
            />
            <button
              onClick={() => void copy()}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white"
            >
              {copied ? "Copied!" : "Copy"}
            </button>
          </div>
          <div className="mt-2 flex gap-3">
            <button
              onClick={() => void createOrRegenerate()}
              disabled={busy}
              className="text-xs text-slate-500 underline disabled:opacity-40"
            >
              Regenerate link
            </button>
            <button
              onClick={() => void revoke()}
              disabled={busy}
              className="text-xs text-red-500 underline disabled:opacity-40"
            >
              Revoke access
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-500">
            Generate a share link so friends can join the trip (sign in and
            claim a spot) or follow along read-only.
          </p>
          <button
            onClick={() => void createOrRegenerate()}
            disabled={busy}
            className="mt-2 w-full rounded-lg border border-emerald-600 px-3 py-2 text-sm font-semibold text-emerald-700 disabled:opacity-40"
          >
            Create share link
          </button>
        </>
      )}
    </section>
  );
}
