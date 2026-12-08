import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, billItems, itemAssignments, participants } from "@/db/schema";
import { formatCents } from "@/lib/money";
import { splitBill } from "@/lib/split";
import type { Bill } from "@/lib/bill";
import HistoryActions from "@/components/HistoryActions";
import ReceiptDisclosure from "@/components/ReceiptDisclosure";
import ShareControls from "@/components/ShareControls";
import OwnerAssignmentEditor from "@/components/OwnerAssignmentEditor";
import { desc } from "drizzle-orm";
import { summaries } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function BillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/signin?next=${encodeURIComponent(`/history/${id}`)}`);

  const db = getDb();
  const [bill] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .limit(1);
  if (!bill) notFound();

  const items = await db
    .select()
    .from(billItems)
    .where(eq(billItems.billId, id))
    .orderBy(asc(billItems.sortOrder));
  const people = await db
    .select()
    .from(participants)
    .where(eq(participants.billId, id))
    .orderBy(asc(participants.sortOrder));

  const [latestSummary] = await db
    .select({ basedOnVersion: summaries.basedOnVersion })
    .from(summaries)
    .where(eq(summaries.billId, id))
    .orderBy(desc(summaries.confirmedAt))
    .limit(1);

  // Rebuild the guest-shape bill + assignments so the Phase 1 split math
  // (and its exact-cent guarantees) can be reused directly.
  const assignments: Record<string, string[]> = {};
  for (const item of items) {
    if (item.splitAll) continue;
    const rows = await db
      .select({ participantId: itemAssignments.participantId })
      .from(itemAssignments)
      .where(eq(itemAssignments.itemId, item.id));
    const ordered = people
      .filter((p) => rows.some((r) => r.participantId === p.id))
      .map((p) => p.id);
    assignments[item.id] = ordered;
  }
  const clientBill: Bill = {
    id: bill.id,
    owner_id: bill.ownerId,
    name: bill.name,
    currency: bill.currency,
    tax_cents: bill.taxCents,
    service_charge_cents: bill.serviceChargeCents,
    adjustment_cents: bill.adjustmentCents,
    tax_inclusive: bill.taxInclusive,
    total_cents: bill.totalCents,
    status: bill.status as Bill["status"],
    items: items.map((i) => ({
      id: i.id,
      name: i.name,
      price_cents: i.priceCents,
      split_all: i.splitAll,
      sort_order: i.sortOrder,
    })),
    participants: people.map((p) => ({
      id: p.id,
      display_name: p.displayName,
      user_id: p.userId,
      is_claimed: p.isClaimed,
      sort_order: p.sortOrder,
    })),
    created_at: bill.createdAt.toISOString(),
    updated_at: bill.updatedAt.toISOString(),
  };
  const result = splitBill(clientBill, assignments);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <a href="/history" className="self-start text-xs text-slate-500 underline">
        ← My bills
      </a>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">
        {bill.name || "Untitled bill"}
      </h1>
      <p className="mt-1 text-xs text-slate-400">
        {bill.createdAt.toLocaleDateString()} ·{" "}
        {bill.status === "settled" ? "settled" : "unsettled"}
        {bill.expiresAt && ` · expires ${bill.expiresAt.toLocaleDateString()}`}
      </p>
      {bill.receiptPath && <ReceiptDisclosure billId={bill.id} />}

      {/* Per-person split */}
      <section className="mt-5 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Who pays what</h2>
        <ul className="mt-2 divide-y">
          {result.splits.map((split) => {
            const person = people.find((p) => p.id === split.participantId);
            return (
              <li
                key={split.participantId}
                className="flex items-baseline justify-between py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {person?.displayName ?? "Unknown"}
                  </p>
                  <p className="text-xs text-slate-400">
                    items {formatCents(split.item_subtotal_cents)}
                    {split.tax_cents !== 0 && ` · tax ${formatCents(split.tax_cents)}`}
                    {split.service_charge_cents !== 0 &&
                      ` · svc ${formatCents(split.service_charge_cents)}`}
                    {split.adjustment_cents !== 0 &&
                      ` · adj ${formatCents(split.adjustment_cents)}`}
                  </p>
                </div>
                <p className="text-sm font-semibold tabular-nums">
                  {bill.currency} {formatCents(split.total_cents)}
                </p>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex justify-between border-t pt-2.5 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">
            {bill.currency} {formatCents(bill.totalCents)}
          </span>
        </div>
      </section>

      {/* Items */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          Items ({items.length})
        </h2>
        <ul className="mt-2 divide-y">
          {items.map((item) => {
            const assigned = assignments[item.id];
            const sharedWith = item.splitAll
              ? "everyone"
              : (assigned?.length ?? 0) === 0
                ? "unassigned"
                : `${assigned.length} of ${people.length}`;
            return (
              <li key={item.id} className="flex items-baseline justify-between py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{item.name || "Unnamed item"}</p>
                  <p className="text-xs text-slate-400">
                    split {sharedWith}
                    {item.splitAll && ` (${people.length})`}
                  </p>
                </div>
                <p className="text-sm tabular-nums text-slate-600">
                  {bill.currency} {formatCents(item.priceCents)}
                </p>
              </li>
            );
          })}
          {items.length === 0 && (
            <li className="py-2 text-sm text-slate-400">No items stored.</li>
          )}
        </ul>
      </section>

      {/* Participants */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">
          People ({people.length})
        </h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {people.map((p) => (
            <span
              key={p.id}
              className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600"
            >
              {p.displayName}
            </span>
          ))}
        </div>
      </section>

      <OwnerAssignmentEditor billId={bill.id} />

      {/* Charges breakdown */}
      <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Charges</h2>
        <dl className="mt-2 text-sm">
          <Row label="Tax (SST)" value={bill.taxCents} currency={bill.currency} skipped={bill.taxInclusive} />
          <Row label="Service charge" value={bill.serviceChargeCents} currency={bill.currency} />
          <Row label="Rounding / discount" value={bill.adjustmentCents} currency={bill.currency} />
        </dl>
      </section>

      <ShareControls
        billId={bill.id}
        initialToken={bill.shareToken}
        hasConfirmedSummary={
          latestSummary?.basedOnVersion === bill.assignmentsVersion
        }
      />

      <div className="mt-4">
        <HistoryActions
          billId={bill.id}
          status={bill.status}
          isArchived={bill.expiresAt === null}
        />
      </div>
    </main>
  );
}

function Row({
  label,
  value,
  currency,
  skipped,
}: {
  label: string;
  value: number;
  currency: string;
  skipped?: boolean;
}) {
  return (
    <div className="flex justify-between py-1">
      <dt className="text-slate-600">
        {label}
        {skipped && (
          <span className="ml-1 text-xs text-slate-400">(in item prices)</span>
        )}
      </dt>
      <dd className="tabular-nums">
        {currency} {formatCents(value)}
      </dd>
    </div>
  );
}
