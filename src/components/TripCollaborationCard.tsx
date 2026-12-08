"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface RosterRow {
  id: string;
  display_name: string;
  role: string;
  claimed_by: string | null; // email/name of the linked user, null = placeholder
  is_owner: boolean;
}

/**
 * Owner-only collaboration controls: the on/off switch, per-member role
 * toggles, and unbinding a claimed slot back to a placeholder.
 */
export default function TripCollaborationCard({
  tripId,
  allowCollaboration,
  members,
}: {
  tripId: string;
  allowCollaboration: boolean;
  members: RosterRow[];
}) {
  const router = useRouter();
  const [switchOn, setSwitchOn] = useState(allowCollaboration);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(body: unknown, method: "PATCH" | "POST" = "POST") {
    setBusy(true);
    setError(null);
    try {
      const res =
        method === "PATCH"
          ? await fetch(`/api/trips/${tripId}`, {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            })
          : await fetch(`/api/trips/${tripId}/members`, {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Request failed.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function toggleSwitch() {
    const next = !switchOn;
    setSwitchOn(next);
    setBusy(true);
    try {
      const res = await fetch(`/api/trips/${tripId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allow_collaboration: next }),
      });
      if (!res.ok) setSwitchOn(!next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Collaboration</h2>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={switchOn}
          onChange={() => void toggleSwitch()}
          disabled={busy}
        />
        <span>
          Let collaborators add bills & edit assignments
          <span className="ml-1 text-xs text-slate-400">
            {busy ? "(saving…)" : `(switch ${switchOn ? "on" : "off"})`}
          </span>
        </span>
      </label>
      <p className="mt-1 text-xs text-slate-400">
        Per person: promote a claimed member to collaborator, or leave them
        view-only. Unbind releases a claimed slot back to a placeholder.
      </p>
      <ul className="mt-2 divide-y">
        {members.map((m) => (
          <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {m.display_name}
              {m.is_owner && (
                <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                  owner
                </span>
              )}
              {m.claimed_by && (
                <span className="ml-1 text-xs text-slate-400">· {m.claimed_by}</span>
              )}
              {!m.claimed_by && !m.is_owner && (
                <span className="ml-1 text-xs text-slate-400">· unclaimed</span>
              )}
            </span>
            {!m.is_owner && m.claimed_by && (
              <>
                <select
                  value={m.role}
                  onChange={(e) =>
                    void patch(
                      { action: "set_role", member_id: m.id, role: e.target.value },
                    )
                  }
                  disabled={busy}
                  aria-label={`Role for ${m.display_name}`}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                >
                  <option value="viewer">view only</option>
                  <option value="collaborator">collaborator</option>
                </select>
                <button
                  onClick={() => void patch({ action: "unbind", member_id: m.id })}
                  disabled={busy}
                  className="text-xs text-slate-400 underline hover:text-red-500 disabled:opacity-40"
                >
                  unbind
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  );
}
