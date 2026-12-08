"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import { resizeImageForUpload } from "@/lib/resizeImage";
import { CURRENCIES } from "@/lib/currencies";
import { formatCents } from "@/lib/money";
import { splitBill } from "@/lib/split";
import { newTempId } from "@/lib/bill";

type UploadState =
  | { kind: "idle" }
  | { kind: "uploading" }
  | { kind: "error"; message: string };

interface RosterMember {
  id: string;
  display_name: string;
  is_me: boolean;
}

/**
 * Compact trip bill flow: receipt/transaction upload or manual amount,
 * payer dropdown (defaults to me), participants as roster checkboxes.
 * Participants are anchored to trip members by construction — no free-text
 * names — so trip balances stay exact.
 */
export default function TripBillWizard({
  trip,
  roster,
  myMemberId,
}: {
  trip: { id: string; name: string; baseCurrency: string };
  roster: RosterMember[];
  myMemberId: string | null;
}) {
  const [billName, setBillName] = useState("");
  const [currency, setCurrency] = useState(trip.baseCurrency);
  const [payerMemberId, setPayerMemberId] = useState<string | null>(myMemberId);
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(
    () => new Set(roster.map((m) => m.id)),
  );
  const [items, setItems] = useState<Array<{ id: string; name: string; price_cents: number }>>([]);
  const [upload, setUpload] = useState<UploadState>({ kind: "idle" });
  const [txnNotice, setTxnNotice] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [save, setSave] = useState<
    { kind: "idle" } | { kind: "saving" } | { kind: "error"; message: string }
  >({ kind: "idle" });
  const pendingReceipt = useRef<File | null>(null);

  const totalCents = useMemo(
    () => items.reduce((s, i) => s + i.price_cents, 0),
    [items],
  );

  // Stable temp participant ids keyed to roster members for the save payload.
  const participantIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of roster) map.set(m.id, newTempId("p"));
    return map;
    // roster is stable for the page lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFile(file: File) {
    setUpload({ kind: "uploading" });
    setMismatch(null);
    setTxnNotice(null);
    try {
      const resized = await resizeImageForUpload(file);
      const formData = new FormData();
      formData.append("image", resized);
      const res = await fetch("/api/extract-receipt", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        setUpload({ kind: "error", message: data.error ?? "Extraction failed." });
        return;
      }
      pendingReceipt.current = resized;
      if (data.kind === "transaction") {
        setItems([{ id: newTempId("item"), name: data.bill_name || "Payment", price_cents: data.amount_cents }]);
        if (!billName) setBillName(data.bill_name);
        setCurrency(data.currency);
        setTxnNotice(
          `Transaction record detected${data.date ? ` (${data.date})` : ""} — single item, ${data.currency} ${formatCents(data.amount_cents)}. Review the amount and name.`,
        );
      } else if (data.kind === "unknown") {
        setTxnNotice("This image doesn't look like a receipt or payment record — add the amount manually below.");
      } else {
        setItems(
          (data.items as Array<{ name: string; price_cents: number }>).map((i) => ({
            id: newTempId("item"),
            name: i.name,
            price_cents: i.price_cents,
          })),
        );
        if (!billName) setBillName(data.bill_name);
        setCurrency(data.currency);
        setMismatch(data.mismatch ?? null);
      }
      setUpload({ kind: "idle" });
    } catch (err) {
      setUpload({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong." });
    }
  }

  function addManualItem() {
    const trimmed = newItemPrice.trim();
    if (!newItemName.trim() || trimmed === "") return;
    const cents = Math.round(parseFloat(trimmed) * 100);
    if (Number.isNaN(cents)) return;
    setItems((prev) => [...prev, { id: newTempId("item"), name: newItemName.trim(), price_cents: cents }]);
    setNewItemName("");
    setNewItemPrice("");
  }

  async function saveBill() {
    if (selectedMembers.size === 0 || !payerMemberId) return;
    setSave({ kind: "saving" });
    try {
      const participants = roster
        .filter((m) => selectedMembers.has(m.id))
        .map((m, i) => ({ id: participantIds.get(m.id)!, display_name: m.display_name, sort_order: i }));
      const payload = {
        name: billName,
        currency,
        tax_cents: 0,
        service_charge_cents: 0,
        adjustment_cents: 0,
        tax_inclusive: true,
        total_cents: totalCents,
        items: items.map((i, idx) => ({
          id: i.id,
          name: i.name,
          price_cents: i.price_cents,
          split_all: true,
          sort_order: idx,
        })),
        participants,
        assignments: {},
        status: "unsettled",
        trip_id: trip.id,
        payer_member_id: payerMemberId,
        participant_trip_members: Object.fromEntries(
          participants.map((p) => {
            const memberId = roster.find((m) => participantIds.get(m.id) === p.id)!.id;
            return [p.id, memberId];
          }),
        ),
      };
      const formData = new FormData();
      formData.append("payload", JSON.stringify(payload));
      if (pendingReceipt.current) formData.append("receipt", pendingReceipt.current);
      const res = await fetch("/api/bills", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        setSave({ kind: "error", message: data.error ?? "Save failed." });
        return;
      }
      window.location.href = `/trips/${trip.id}`;
    } catch {
      setSave({ kind: "error", message: "Network error while saving." });
    }
  }

  const canSave = selectedMembers.size > 0 && payerMemberId !== null && (items.length > 0 || totalCents !== 0);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight">Add trip bill</h1>
        <a href={`/trips/${trip.id}`} className="text-xs text-emerald-700 hover:underline">
          ← {trip.name}
        </a>
      </div>

      {/* Upload */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Receipt / payment screenshot</h2>
        <p className="mt-1 text-xs text-slate-500">
          Optional — receipts become itemized lines; wallet or bank payment
          screenshots become a single item. Or skip and type the amount below.
        </p>
        <input
          type="file"
          accept="image/jpeg,image/png"
          className="hidden"
          id="trip-bill-image"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => document.getElementById("trip-bill-image")?.click()}
          disabled={upload.kind === "uploading"}
          className="mt-2 w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {upload.kind === "uploading" ? "Extracting… (up to a minute)" : "Upload image"}
        </button>
        {upload.kind === "error" && <p className="mt-2 text-xs text-red-600">{upload.message}</p>}
        {txnNotice && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">⚠ {txnNotice}</p>
        )}
        {mismatch && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">⚠ {mismatch}</p>
        )}
      </section>

      {/* Meta */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-slate-700">
          Bill name
          <input
            value={billName}
            onChange={(e) => setBillName(e.target.value)}
            placeholder="e.g. Grab to airport"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="mt-3 block text-sm font-semibold text-slate-700">
          Currency
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} ({c.symbol})
              </option>
            ))}
          </select>
        </label>
        <label className="mt-3 block text-sm font-semibold text-slate-700">
          Paid by
          <select
            value={payerMemberId ?? ""}
            onChange={(e) => setPayerMemberId(e.target.value || null)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
          >
            <option value="">Select payer…</option>
            {roster.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
                {m.is_me ? " (you)" : ""}
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* Items */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Items ({items.length})</h2>
        <ul className="mt-2 divide-y">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-2">
              <input
                value={item.name}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((i) => (i.id === item.id ? { ...i, name: e.target.value } : i)),
                  )
                }
                className="min-w-0 flex-1 rounded border border-transparent px-1 py-1 text-sm hover:border-slate-200 focus:border-slate-400"
              />
              <span className="w-20 rounded border border-slate-200 px-2 py-1 text-right text-sm tabular-nums">
                {formatCents(item.price_cents)}
              </span>
              <button
                onClick={() => setItems((prev) => prev.filter((i) => i.id !== item.id))}
                aria-label={`Delete ${item.name}`}
                className="text-slate-400 hover:text-red-500"
              >
                ✕
              </button>
            </li>
          ))}
          {items.length === 0 && (
            <li className="py-3 text-sm text-slate-400">
              No items yet — upload an image or add one below.
            </li>
          )}
        </ul>
        <div className="mt-3 flex gap-2">
          <input
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            placeholder="Item name"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            value={newItemPrice}
            onChange={(e) => setNewItemPrice(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addManualItem()}
            placeholder="0.00"
            inputMode="decimal"
            className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-right text-sm"
          />
          <button
            onClick={addManualItem}
            className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-medium text-white"
          >
            Add
          </button>
        </div>
        <div className="mt-3 flex justify-between border-t pt-3 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">
            {currency} {formatCents(totalCents)}
          </span>
        </div>
      </section>

      {/* Participants from roster */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          Split between ({selectedMembers.size})
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          People come from the trip roster — manage it on the trip page.
        </p>
        <ul className="mt-2">
          {roster.map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-1.5 text-sm">
              <input
                type="checkbox"
                checked={selectedMembers.has(m.id)}
                onChange={(e) =>
                  setSelectedMembers((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(m.id);
                    else next.delete(m.id);
                    return next;
                  })
                }
                id={`roster-${m.id}`}
              />
              <label htmlFor={`roster-${m.id}`} className="flex-1">
                {m.display_name}
                {m.is_me && <span className="text-xs text-slate-400"> (you)</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>

      {save.kind === "error" && <p className="mt-2 text-xs text-red-600">{save.message}</p>}
      <button
        onClick={() => void saveBill()}
        disabled={!canSave || save.kind === "saving"}
        className="mt-4 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
      >
        {save.kind === "saving" ? "Saving…" : "Save bill to trip"}
      </button>
    </main>
  );
}
