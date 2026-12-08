"use client";

import { useEffect, useRef } from "react";
import { useBillStore } from "@/store/useBillStore";
import type { Bill, ItemAssignment } from "@/lib/bill";

const POLL_MS = 4000;

/**
 * While the wizard bill is a saved draft, poll the collab endpoint and merge
 * collaborator-side changes (claimed names, their assignment edits) into the
 * wizard store — so the owner sees collaborators live on the People/Assign
 * steps. Runs only on the People/Assign steps; the owner's own edits are the
 * source of truth on the Summary step (final PUT).
 */
export function useDraftLiveSync(active: boolean) {
  const serverBillId = useBillStore((s) => s.serverBillId);
  const billStatus = useBillStore((s) => s.bill.status);
  const step = useBillStore((s) => s.step);
  /** Server assignments_version the local wizard state is based on. */
  const lastVersion = useRef<number | null>(null);
  /** True while a debounced owner PUT is in flight — skip merges. */
  const syncing = useRef(false);

  useEffect(() => {
    if (!active || !serverBillId || billStatus !== "draft") return;
    if (step !== "people" && step !== "assign") return;

    let cancelled = false;
    const merge = async () => {
      if (cancelled || syncing.current) return;
      try {
        const res = await fetch(`/api/bills/${serverBillId}/collab`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;

        // Only merge when the server moved past what we last synced; our own
        // PUTs set this ref, so we never clobber our own just-saved state.
        if (
          lastVersion.current !== null &&
          data.assignments_version <= lastVersion.current
        ) {
          return;
        }
        lastVersion.current = data.assignments_version;

        const store = useBillStore.getState();
        // Merge participants: match by server id (store ids are server ids
        // after convertToServerBill) — update names/claims, add new slots,
        // drop removed ones (except keep at least one).
        const serverParticipants = data.participants as Array<{
          id: string;
          display_name: string;
          is_claimed: boolean;
          sort_order: number;
        }>;
        const localById = new Map(
          store.bill.participants.map((p) => [p.id, p]),
        );
        const mergedParticipants = serverParticipants.map((sp) => {
          const local = localById.get(sp.id);
          return {
            id: sp.id,
            display_name: sp.display_name,
            user_id: local?.user_id ?? null,
            is_claimed: sp.is_claimed,
            sort_order: sp.sort_order,
          };
        });
        // Server-side additions/removals replace the list wholesale — the
        // owner's local-only participants (unsaved renames within 1s) may be
        // briefly clobbered; the debounced PUT re-asserts them.
        const assignments: ItemAssignment = data.assignments;
        const bill: Bill = {
          ...store.bill,
          items: data.items.map(
            (i: { id: string; name: string; price_cents: number; split_all: boolean; sort_order: number }) => ({
              id: i.id,
              name: i.name,
              price_cents: i.price_cents,
              split_all: i.split_all,
              sort_order: i.sort_order,
            }),
          ),
          participants: mergedParticipants,
          total_cents: data.bill.total_cents,
        };
        // Reset split_all flags from server truth.
        bill.items.forEach((i) => {
          if (assignments[i.id] === undefined) i.split_all = true;
        });
        useBillStore.setState({ bill, assignments });
      } catch {
        // transient
      }
    };

    void merge();
    const interval = setInterval(() => void merge(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [active, serverBillId, billStatus, step]);

  return {
    beginSync: () => {
      syncing.current = true;
    },
    endSync: (version?: number) => {
      if (version !== undefined) lastVersion.current = version;
      syncing.current = false;
    },
  };
}
