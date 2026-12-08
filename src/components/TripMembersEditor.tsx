"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Member {
  id: string;
  display_name: string;
}

/** Roster management: add, rename, remove trip members. */
export default function TripMembersEditor({
  tripId,
  members,
}: {
  tripId: string;
  members: Member[];
}) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(body: unknown, method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/members`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Request failed.");
        return;
      }
      setNewName("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4">
      <h2 className="text-sm font-semibold text-slate-700">
        Members ({members.length})
      </h2>
      <ul className="mt-2 rounded-xl bg-white p-4 shadow-sm">
        {members.map((m) => (
          <li key={m.id} className="flex items-center gap-2 py-1.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-700">
              {m.display_name.charAt(0).toUpperCase()}
            </span>
            <input
              defaultValue={m.display_name}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next && next !== m.display_name) {
                  void post(
                    { action: "rename", member_id: m.id, display_name: next },
                    "POST",
                  );
                }
              }}
              aria-label={`Rename member ${m.display_name}`}
              className="min-w-0 flex-1 rounded border border-transparent px-1 py-1 text-sm hover:border-slate-200 focus:border-slate-400"
            />
            <button
              onClick={() => void post({ member_id: m.id }, "DELETE")}
              disabled={busy}
              aria-label={`Remove ${m.display_name}`}
              className="text-slate-400 hover:text-red-500 disabled:opacity-40"
            >
              ✕
            </button>
          </li>
        ))}
        {members.length === 0 && (
          <li className="py-2 text-sm text-slate-400">
            No members yet — add your friends below.
          </li>
        )}
      </ul>
      <div className="mt-2 flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newName.trim()) {
              void post({ action: "add", display_name: newName.trim() }, "POST");
            }
          }}
          placeholder="Add a friend by name"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          onClick={() => newName.trim() && void post({ action: "add", display_name: newName.trim() }, "POST")}
          disabled={busy || !newName.trim()}
          className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          Add
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  );
}
