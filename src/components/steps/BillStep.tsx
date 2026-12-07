"use client";

import { useRef, useState } from "react";
import { useBillStore } from "@/store/useBillStore";
import { resizeImageForUpload } from "@/lib/resizeImage";
import { CURRENCIES } from "@/lib/currencies";
import { formatCents } from "@/lib/money";

type UploadState =
  | { kind: "idle" }
  | { kind: "uploading" }
  | { kind: "error"; message: string };

export default function BillStep() {
  const store = useBillStore();
  const bill = store.bill;
  const fileRef = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<UploadState>({ kind: "idle" });
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [mismatch, setMismatch] = useState<string | null>(null);

  async function handleFile(file: File) {
    setUpload({ kind: "uploading" });
    setMismatch(null);
    try {
      const resized = await resizeImageForUpload(file);
      const formData = new FormData();
      formData.append("image", resized);
      const res = await fetch("/api/extract-receipt", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setUpload({ kind: "error", message: data.error ?? "Extraction failed." });
        return;
      }
      store.replaceBillFromExtraction(data, data.items);
      store.setTaxInclusive(data.tax_inclusive);
      setMismatch(data.mismatch ?? null);
      setUpload({ kind: "idle" });
    } catch (err) {
      setUpload({
        kind: "error",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    }
  }

  function addManualItem() {
    const cents =
      /^-?\d*(?:\.\d{0,2})?$/.test(newItemPrice.trim()) && newItemPrice.trim() !== ""
        ? Math.round(parseFloat(newItemPrice) * 100)
        : NaN;
    if (!newItemName.trim() || Number.isNaN(cents)) return;
    store.addManualItem(newItemName.trim(), cents);
    setNewItemName("");
    setNewItemPrice("");
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Upload */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Receipt</h2>
        <p className="mt-1 text-xs text-slate-500">
          Upload a receipt photo and we&apos;ll extract the items with AI. Images are
          sent to a third-party AI service and discarded immediately after
          extraction — never stored.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={upload.kind === "uploading"}
            className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {upload.kind === "uploading"
              ? "Extracting… (this can take up to a minute)"
              : "Upload receipt photo"}
          </button>
        </div>
        {upload.kind === "error" && (
          <p className="mt-2 text-xs text-red-600">{upload.message}</p>
        )}
        {mismatch && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
            ⚠ {mismatch}
          </p>
        )}
      </section>

      {/* Bill meta */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-slate-700">
          Bill name
          <input
            value={bill.name}
            onChange={(e) => store.setBillName(e.target.value)}
            placeholder="e.g. Mamak dinner"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="mt-3 block text-sm font-semibold text-slate-700">
          Currency
          <select
            value={bill.currency}
            onChange={(e) => store.setCurrency(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} ({c.symbol})
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* Items */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          Items ({bill.items.length})
        </h2>
        <ul className="mt-2 divide-y">
          {bill.items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-2">
              <input
                value={item.name}
                onChange={(e) => store.updateItem(item.id, { name: e.target.value })}
                className="min-w-0 flex-1 rounded border border-transparent px-1 py-1 text-sm hover:border-slate-200 focus:border-slate-400"
              />
              <input
                value={formatCents(item.price_cents)}
                onChange={(e) => {
                  const cents = Math.round(parseFloat(e.target.value) * 100);
                  if (!Number.isNaN(cents)) {
                    store.updateItem(item.id, { price_cents: cents });
                  }
                }}
                inputMode="decimal"
                className="w-20 rounded border border-slate-200 px-2 py-1 text-right text-sm"
              />
              <button
                onClick={() => store.removeItem(item.id)}
                aria-label={`Delete ${item.name}`}
                className="text-slate-400 hover:text-red-500"
              >
                ✕
              </button>
            </li>
          ))}
          {bill.items.length === 0 && (
            <li className="py-3 text-sm text-slate-400">
              No items yet — upload a receipt or add one below.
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
      </section>

      {/* Charges */}
      <section className="rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Charges</h2>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={bill.tax_inclusive}
            onChange={(e) => store.setTaxInclusive(e.target.checked)}
          />
          SST included in item prices
        </label>
        <ChargeRow
          label="SST"
          cents={bill.tax_cents}
          disabled={bill.tax_inclusive}
          onInput={store.setTaxFromInput}
          percents={[6]}
          allowCustomPercent={false}
          onPercent={(p) => store.applyPercentToTax(p)}
        />
        <ChargeRow
          label="Service charge"
          cents={bill.service_charge_cents}
          onInput={store.setServiceFromInput}
          percents={[10]}
          allowCustomPercent
          onPercent={(p) => store.applyPercentToService(p)}
        />
        <ChargeRow
          label="Rounding / discount"
          cents={bill.adjustment_cents}
          onInput={store.setAdjustmentFromInput}
        />
        <div className="mt-3 flex justify-between border-t pt-3 text-sm font-semibold">
          <span>Total</span>
          <span>
            {bill.currency} {formatCents(bill.total_cents)}
          </span>
        </div>
      </section>

      <button
        onClick={() => store.goTo("people")}
        className="rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white"
      >
        Next: People →
      </button>
    </div>
  );
}

function ChargeRow({
  label,
  cents,
  disabled,
  onInput,
  percents,
  allowCustomPercent,
  onPercent,
}: {
  label: string;
  cents: number;
  disabled?: boolean;
  onInput: (value: string) => void;
  percents?: number[];
  allowCustomPercent?: boolean;
  onPercent?: (percent: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [customPercent, setCustomPercent] = useState("");

  function applyCustomPercent() {
    const p = parseFloat(customPercent);
    if (Number.isFinite(p) && onPercent) onPercent(p);
  }

  return (
    <div className={`mt-3 flex items-center gap-2 ${disabled ? "opacity-60" : ""}`}>
      <span className="flex-1 text-sm text-slate-600">
        {label}
        {disabled && <span className="ml-1 text-xs text-slate-400">(in item prices)</span>}
      </span>
      {percents?.map((p) => (
        <button
          key={p}
          type="button"
          disabled={disabled || !onPercent}
          onClick={() => onPercent?.(p)}
          title={`Fill ${label.toLowerCase()} as ${p}% of the item subtotal`}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700 active:bg-emerald-100 disabled:pointer-events-none disabled:opacity-40"
        >
          {p}%
        </button>
      ))}
      {allowCustomPercent && onPercent && !disabled && (
        <span className="flex items-center gap-1.5">
          <input
            value={customPercent}
            onChange={(e) => setCustomPercent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyCustomPercent();
            }}
            placeholder="e.g. 12"
            inputMode="decimal"
            aria-label={`Custom percentage for ${label}`}
            className="h-[30px] w-14 rounded-lg border border-slate-300 bg-white px-2 text-right text-xs"
          />
          <button
            type="button"
            onClick={applyCustomPercent}
            title="Apply this percentage of the item subtotal"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700 active:bg-emerald-100"
          >
            Apply %
          </button>
        </span>
      )}
      <input
        value={text ?? formatCents(cents)}
        disabled={disabled}
        onFocus={() => setText(formatCents(cents))}
        onChange={(e) => {
          setText(e.target.value);
          onInput(e.target.value);
        }}
        onBlur={() => setText(null)}
        inputMode="decimal"
        aria-label={`${label} amount`}
        className={`w-24 rounded-lg border border-slate-300 px-3 py-2 text-right text-sm ${
          disabled ? "cursor-not-allowed bg-slate-100" : "bg-white"
        }`}
      />
    </div>
  );
}
