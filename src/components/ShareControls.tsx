"use client";

import { useEffect, useState } from "react";

/**
 * Owner-side share controls: create/copy/revoke the collaboration link,
 * plus confirm-and-lock the current split.
 */
export default function ShareControls({
  billId,
  initialToken,
  hasConfirmedSummary,
}: {
  billId: string;
  initialToken: string | null;
  hasConfirmedSummary: boolean;
}) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justConfirmed, setJustConfirmed] = useState(false);

  const shareUrl = token
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/s/${token}`
    : null;

  async function call(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/bills/${billId}/share`, { method });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Action failed.");
        return;
      }
      setToken(method === "POST" ? data.shareToken : null);
      setCopied(false);
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSummary() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/bills/${billId}/confirm`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Confirm failed.");
        return;
      }
      setJustConfirmed(true);
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  const btn =
    "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50";

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Share &amp; confirm</h2>
      {shareUrl ? (
        <div className="mt-2 flex items-center gap-2">
          <input
            readOnly
            value={shareUrl}
            aria-label="Share link"
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-500"
          />
          <button
            onClick={() => {
              void navigator.clipboard.writeText(shareUrl);
              setCopied(true);
            }}
            className={btn}
          >
            {copied ? "Copied!" : "Copy link"}
          </button>
          <button onClick={() => call("DELETE")} disabled={busy} className={btn}>
            Revoke
          </button>
        </div>
      ) : (
        <button
          onClick={() => call("POST")}
          disabled={busy}
          className={`${btn} mt-2`}
        >
          {busy ? "Working…" : "Create share link"}
        </button>
      )}
      <p className="mt-1.5 text-xs text-slate-400">
        {token
          ? "Anyone with this link can tap items, claim a name slot, and edit assignments — no account needed."
          : "Create a link so friends can join this bill without an account."}
      </p>

      <div className="mt-3 border-t pt-3">
        <button
          onClick={confirmSummary}
          disabled={busy}
          className={btn}
        >
          {hasConfirmedSummary ? "Re-confirm split" : "Confirm & lock split"}
        </button>
        {(justConfirmed || hasConfirmedSummary) && (
          <p className="mt-1.5 text-xs text-slate-400">
            {justConfirmed
              ? "✓ Split confirmed at the current version."
              : "Split confirmed — if assignments change, the shared view shows a stale banner."}
          </p>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  );
}
