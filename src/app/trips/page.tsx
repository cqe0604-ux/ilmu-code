import { redirect } from "next/navigation";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, tripMembers, trips } from "@/db/schema";
import CreateTripForm from "@/components/CreateTripForm";
import TopNav from "@/components/TopNav";

export const dynamic = "force-dynamic";

export default async function TripsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=%2Ftrips");

  const db = getDb();
  const rows = await db
    .select()
    .from(trips)
    .where(eq(trips.ownerId, user.id))
    .orderBy(desc(trips.createdAt))
    .limit(100);

  // Counts via grouped queries (sql-template subqueries return 0 here).
  const tripIds = rows.map((r) => r.id);
  const memberCounts = tripIds.length
    ? await db
        .select({ tripId: tripMembers.tripId, count: sql<number>`count(*)::int` })
        .from(tripMembers)
        .where(inArray(tripMembers.tripId, tripIds))
        .groupBy(tripMembers.tripId)
    : [];
  const billCounts = tripIds.length
    ? await db
        .select({ tripId: bills.tripId, count: sql<number>`count(*)::int` })
        .from(bills)
        .where(inArray(bills.tripId, tripIds))
        .groupBy(bills.tripId)
    : [];
  const memberMap = new Map(memberCounts.map((r) => [r.tripId, r.count]));
  const billMap = new Map(billCounts.map((r) => [r.tripId, r.count]));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">My trips</h1>
        <TopNav />
      </div>

      <CreateTripForm />

      <section className="mt-5">
        <h2 className="text-sm font-semibold text-slate-700">Your trips ({rows.length})</h2>
        {rows.length === 0 ? (
          <p className="mt-2 rounded-xl bg-white p-4 text-sm text-slate-400 shadow-sm">
            No trips yet — create one above, add your friends, then split bills inside it.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {rows.map((trip) => (
              <li key={trip.id} className="rounded-xl bg-white p-4 shadow-sm">
                <a href={`/trips/${trip.id}`} className="block">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-medium">
                      {trip.name || "Untitled trip"}
                      {trip.status === "settled" && (
                        <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                          settled
                        </span>
                      )}
                    </p>
                    <p className="shrink-0 text-xs text-slate-400">
                      {memberMap.get(trip.id) ?? 0} members · {billMap.get(trip.id) ?? 0} bills
                    </p>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
