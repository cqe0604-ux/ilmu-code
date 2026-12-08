"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Settle / archive / delete actions for one bill row on the history page. */
export default function HistoryActions({
  billId,
  status,
  isArchived,
}: {
  billId: string;
  status: string;
  isArchived: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** Which action is in flight — drives the "Working…" label. */
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  async function act(action: "settle" | "reopen" | "archive" | "delete") {
    setBusy(true);
    setPendingAction(action);
    setError(null);
    try {
      const res = await fetch("/api/bills/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId, action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Action failed.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
      setPendingAction(null);
      setConfirmingDelete(false);
    }
  }

  const pendingLabel = (fallback: string) =>
    pendingAction ? "Working…" : fallback;

  const btn =
    "rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50";

  return (
    <div className="mt-3 flex items-center gap-2">
      {status === "settled" ? (
        <button onClick={() => act("reopen")} disabled={busy} className={btn}>
          {pendingLabel("Reopen")}
        </button>
      ) : (
        <button onClick={() => act("settle")} disabled={busy} className={btn}>
          {pendingLabel("Mark settled")}
        </button>
      )}
      {!isArchived && (
        <button onClick={() => act("archive")} disabled={busy} className={btn}>
          {pendingLabel("Archive")}
        </button>
      )}
      {confirmingDelete ? (
        <span className="flex items-center gap-1 text-xs text-red-600">
          Delete?
          <button
            onClick={() => act("delete")}
            disabled={busy}
            className="rounded-lg bg-red-600 px-2 py-1 text-xs font-medium text-white"
          >
            {pendingAction === "delete" ? "Working…" : "Yes"}
          </button>
          <button onClick={() => setConfirmingDelete(false)} className="underline">
            No
          </button>
        </span>
      ) : (
        <button
          onClick={() => setConfirmingDelete(true)}
          disabled={busy}
          className="text-xs text-slate-400 underline hover:text-red-500"
        >
          Delete
        </button>
      )}
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
