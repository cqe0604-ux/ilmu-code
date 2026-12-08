"use client";

import { useEffect } from "react";
import { useBillStore } from "@/store/useBillStore";
import InviteFriends from "@/components/InviteFriends";
import { createClient } from "@/lib/supabase/client";

export default function PeopleStep() {
  const bill = useBillStore((s) => s.bill);
  const addParticipant = useBillStore((s) => s.addParticipant);
  const renameParticipant = useBillStore((s) => s.renameParticipant);

  // Signed-in owners get their own name as the first participant
  // (prefilled once, only while the list is untouched).
  useEffect(() => {
    if (useBillStore.getState().bill.participants.length > 0) return;
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      const u = data.user;
      if (!u) return;
      if (useBillStore.getState().bill.participants.length > 0) return;
      const meta = u.user_metadata ?? {};
      const name =
        (meta.full_name as string) ||
        (meta.name as string) ||
        (u.email ?? "").split("@")[0] ||
        "";
      if (!name) return;
      addParticipant();
      const first = useBillStore.getState().bill.participants[0];
      if (first) renameParticipant(first.id, name);
    });
    // Run once per mount of the People step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const removeParticipant = useBillStore((s) => s.removeParticipant);
  const goTo = useBillStore((s) => s.goTo);

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          People ({bill.participants.length})
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Add everyone who is sharing this bill.
        </p>
        <ul className="mt-3 divide-y">
          {bill.participants.map((p, i) => (
            <li key={p.id} className="flex items-center gap-2 py-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-700">
                {p.display_name.charAt(0).toUpperCase()}
              </span>
              <input
                value={p.display_name}
                onChange={(e) => renameParticipant(p.id, e.target.value)}
                aria-label={`Rename participant ${i + 1}`}
                className="min-w-0 flex-1 rounded border border-transparent px-1 py-1 text-sm hover:border-slate-200 focus:border-slate-400"
              />
              <button
                onClick={() => removeParticipant(p.id)}
                aria-label={`Remove ${p.display_name}`}
                className="text-slate-400 hover:text-red-500"
              >
                ✕
              </button>
            </li>
          ))}
          {bill.participants.length === 0 && (
            <li className="py-3 text-sm text-slate-400">
              No people yet.
            </li>
          )}
        </ul>
        <button
          onClick={addParticipant}
          className="mt-3 w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-600"
        >
          + Add person
        </button>
      </section>

      <button
        onClick={() => goTo("assign")}
        disabled={bill.participants.length === 0}
        className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
      >
        Next: Assign →
      </button>

      <InviteFriends />
    </div>
  );
}
