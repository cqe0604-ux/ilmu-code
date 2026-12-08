"use client";

import { useEffect, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import InviteFriends from "@/components/InviteFriends";
import { createClient } from "@/lib/supabase/client";

interface TripMember {
  id: string;
  display_name: string;
}

export default function PeopleStep() {
  const bill = useBillStore((s) => s.bill);
  const trip = useBillStore((s) => s.trip);
  const tripMemberMap = useBillStore((s) => s.tripMemberMap);
  const setTripMember = useBillStore((s) => s.setTripMember);
  const payerMemberId = useBillStore((s) => s.payerMemberId);
  const addParticipant = useBillStore((s) => s.addParticipant);
  const renameParticipant = useBillStore((s) => s.renameParticipant);
  const [roster, setRoster] = useState<TripMember[]>([]);

  // Trip mode: load the roster and pre-check every member onto the bill.
  // Each participant gets a stable anchor via tripMemberMap.
  useEffect(() => {
    if (!trip) return;
    fetch(`/api/trips/${trip.id}/members`)
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d) => {
        const members: TripMember[] = d.members ?? [];
        setRoster(members);
        const existingAnchors = useBillStore.getState().tripMemberMap;
        // Rebuild participants from the roster only on first entry.
        if (Object.keys(existingAnchors).length > 0) return;
        const state = useBillStore.getState();
        for (const p of state.bill.participants) state.removeParticipant(p.id);
        for (const m of members) {
          useBillStore.getState().addParticipant();
          const list = useBillStore.getState().bill.participants;
          const created = list[list.length - 1];
          if (created) {
            useBillStore.getState().renameParticipant(created.id, m.display_name);
            useBillStore.getState().setTripMember(created.id, m.id);
          }
        }
      })
      .catch(() => setRoster([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id]);

  const inTrip = trip !== null;

  // Signed-in owners get their own name as the first participant
  // (prefilled once, only while the list is untouched). Skipped in trip mode
  // where participants come from the roster.
  useEffect(() => {
    if (useBillStore.getState().trip) return;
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
      {inTrip && (
        <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
          Trip mode: <span className="font-semibold">{trip?.name}</span> — people
          come from the trip roster. Manage the roster on the trip page.
        </p>
      )}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          People ({bill.participants.length})
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          {inTrip
            ? "Tap ✕ to leave someone off this bill (they stay in the trip roster)."
            : "Add everyone who is sharing this bill."}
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
                readOnly={inTrip}
                aria-label={`Rename participant ${i + 1}`}
                className="min-w-0 flex-1 rounded border border-transparent px-1 py-1 text-sm hover:border-slate-200 focus:border-slate-400 read-only:text-slate-600"
              />
              {inTrip && payerMemberId && tripMemberMap[p.id] === payerMemberId && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                  payer
                </span>
              )}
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
              {inTrip
                ? "No roster members on this bill yet."
                : "No people yet."}
            </li>
          )}
        </ul>
        {!inTrip && (
          <button
            onClick={addParticipant}
            className="mt-3 w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-600"
          >
            + Add person
          </button>
        )}
        {inTrip && (
          <button
            onClick={() => {
              // Re-add a removed roster member (they were toggled off).
              const onBill = new Set(
                useBillStore.getState().bill.participants.map((p) => p.trip_member_id),
              );
              const candidate = roster.find((m) => !onBill.has(m.id));
              if (!candidate) return;
              addParticipant();
              const list = useBillStore.getState().bill.participants;
              const created = list[list.length - 1];
              if (created) {
                renameParticipant(created.id, candidate.display_name);
                setTripMember(created.id, candidate.id);
              }
            }}
            disabled={roster.every((m) =>
              bill.participants.some((p) => p.trip_member_id === m.id),
            )}
            className="mt-3 w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-600 disabled:opacity-40"
          >
            + Add roster member to bill
          </button>
        )}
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
