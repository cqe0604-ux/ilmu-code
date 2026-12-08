"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import ShareControls from "@/components/ShareControls";
import { createClient } from "@/lib/supabase/client";
import { useDraftLiveSync } from "@/components/useDraftLiveSync";
import type { User } from "@supabase/supabase-js";

/**
 * Draft-save + invite flow for the People/Assign steps. Signed-in users can
 * save the bill as a draft mid-setup and share the link immediately; further
 * wizard edits sync to the saved bill via debounced PUT.
 */
export default function InviteFriends() {
  const bill = useBillStore((s) => s.bill);
  const assignments = useBillStore((s) => s.assignments);
  const pendingReceipt = useBillStore((s) => s.pendingReceipt);
  const serverBillId = useBillStore((s) => s.serverBillId);
  const markServerSaved = useBillStore((s) => s.markServerSaved);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Live sync of collaborator edits while the owner is on People/Assign.
  const sync = useDraftLiveSync(true);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setAuthReady(true);
    });
  }, []);

  const buildPayload = useCallback(
    () => ({
      name: bill.name,
      currency: bill.currency,
      tax_cents: bill.tax_cents,
      service_charge_cents: bill.service_charge_cents,
      adjustment_cents: bill.adjustment_cents,
      tax_inclusive: bill.tax_inclusive,
      total_cents: bill.total_cents,
      items: bill.items.map((i) => ({
        id: i.id,
        name: i.name,
        price_cents: i.price_cents,
        split_all: i.split_all,
        sort_order: i.sort_order,
      })),
      participants: bill.participants.map((p) => ({
        id: p.id,
        display_name: p.display_name,
        sort_order: p.sort_order,
      })),
      assignments,
      status: bill.status === "draft" ? "draft" : "unsettled",
    }),
    [bill, assignments],
  );

  // First tap: draft-save, then convert ids.
  async function draftSave() {
    setBusy(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("payload", JSON.stringify(buildPayload()));
      if (pendingReceipt) formData.append("receipt", pendingReceipt);
      const res = await fetch("/api/bills", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Save failed.");
        return;
      }
      // Fetch the saved bill's participant AND item ids to remap temp ids.
      const collab = await fetch(`/api/bills/${data.billId}/collab`);
      const collabData = await collab.json();
      const serverIds: Record<string, string> = {};
      // Payload entries and server rows share sort_order.
      const payload = buildPayload();
      payload.participants.forEach((p, i) => {
        const server = collabData.participants[i];
        if (server && server.sort_order === p.sort_order) {
          serverIds[p.id] = server.id;
        }
      });
      const serverItemIds: Record<string, string> = {};
      payload.items.forEach((i, idx) => {
        const server = collabData.items[idx];
        if (server && server.sort_order === i.sort_order) {
          serverItemIds[i.id] = server.id;
        }
      });
      markServerSaved(data.billId, serverIds);
      useBillStore.getState().convertItemIds(serverItemIds);
      void refreshShareToken(data.billId, setShareToken);
    } catch {
      setError("Network error while saving.");
    } finally {
      setBusy(false);
    }
  }

  // Debounced silent sync for subsequent edits.
  const scheduleSync = useCallback(() => {
    if (!serverBillId || useBillStore.getState().bill.status !== "draft") return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      sync.beginSync();
      try {
        const res = await fetch(`/api/bills/${serverBillId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload()),
        });
        const data = await res.json().catch(() => ({}));
        sync.endSync(data.assignments_version);
      } catch {
        sync.endSync(); // Silent — next transition retries.
      }
    }, 1000);
  }, [serverBillId, buildPayload, sync]);

  // Sync on any bill/assignment change while a draft exists.
  useEffect(() => {
    if (serverBillId && bill.status === "draft") scheduleSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill, assignments, serverBillId]);

  if (!authReady) return null;
  if (!user) {
    return (
      <p className="mt-4 text-center text-xs text-slate-400">
        <a href="/auth/signin" className="underline">
          Sign in
        </a>{" "}
        to invite friends to this bill.
      </p>
    );
  }

  if (!serverBillId) {
    return (
      <div className="mt-4">
        <button
          onClick={draftSave}
          disabled={busy}
          className="w-full rounded-lg border border-dashed border-emerald-400 px-4 py-3 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Invite friends (saves a draft)"}
        </button>
        {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <div className="mt-4">
      <ShareControls
        billId={serverBillId}
        initialToken={shareToken}
        hasConfirmedSummary={false}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

async function refreshShareToken(
  billId: string,
  set: (token: string | null) => void,
) {
  const res = await fetch(`/api/bills/${billId}/share`, { method: "POST" });
  const data = await res.json();
  if (res.ok) set(data.shareToken);
}
