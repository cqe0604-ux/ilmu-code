import { redirect } from "next/navigation";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills } from "@/db/schema";
import { formatCents } from "@/lib/money";
import HistoryActions from "@/components/HistoryActions";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=%2Fhistory");

  const db = getDb();
  const rows = await db
    .select()
    .from(bills)
    .where(eq(bills.ownerId, user.id))
    .orderBy(desc(bills.createdAt))
    .limit(200);

  // Unsettled (Mode 1): expires_at set — auto-deleted after 7 days unless
  // archived. Archived/settled (Mode 2): expires_at cleared — permanent.
  const unsettled = rows.filter((b) => b.expiresAt !== null && b.status !== "settled");
  const archived = rows.filter((b) => b.expiresAt === null || b.status === "settled");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">My bills</h1>
        <a href="/" className="text-xs font-medium text-emerald-700 hover:underline">
          + New bill
        </a>
      </div>

      <BillSection
        title="Active (last 7 days)"
        empty="No active bills — saved bills appear here."
        rows={unsettled}
      />
      <BillSection
        title="Archived / settled"
        empty="Nothing archived yet. Archive a bill to keep it permanently."
        rows={archived}
      />
    </main>
  );
}

function BillSection({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: Awaited<ReturnType<typeof loadRows>>;
}) {
  return (
    <section className="mt-5">
      <h2 className="text-sm font-semibold text-slate-700">
        {title} ({rows.length})
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 rounded-xl bg-white p-4 text-sm text-slate-400 shadow-sm">
          {empty}
        </p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {rows.map((bill) => (
            <li key={bill.id} className="rounded-xl bg-white p-4 shadow-sm">
              <a href={`/history/${bill.id}`} className="block">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {bill.name || "Untitled bill"}
                      {bill.status === "draft" && (
                        <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-500">
                          draft
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-400">
                      {bill.createdAt.toLocaleDateString()} ·{" "}
                      {bill.status === "settled"
                        ? "settled"
                        : bill.status === "draft"
                          ? "draft — invite sent"
                          : "unsettled"}
                      {bill.expiresAt &&
                        ` · expires ${bill.expiresAt.toLocaleDateString()}`}
                    </p>
                  </div>
                  <p className="text-sm font-semibold tabular-nums">
                    {bill.currency} {formatCents(bill.totalCents)}
                  </p>
                </div>
              </a>
              <HistoryActions
                billId={bill.id}
                status={bill.status}
                isArchived={bill.expiresAt === null}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Type-only helper so BillSection inherits the exact row shape.
declare function loadRows(): Promise<
  Array<typeof bills.$inferSelect>
>;
void and; void isNotNull; void isNull;
