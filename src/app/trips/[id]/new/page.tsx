import { redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { tripMembers, trips } from "@/db/schema";
import { canEditTrip, tripPermission } from "@/lib/tripAuth";
import TripBillWizard from "@/components/TripBillWizard";

export const dynamic = "force-dynamic";

/**
 * Trip-scoped bill creation. Bills are created FROM inside a trip (never via
 * the generic New bill wizard) so participants are always roster members.
 * Accessible to the owner and, when the collaboration switch is on, to
 * collaborator-role members.
 */
export default async function NewTripBillPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/signin?next=%2Ftrips%2F${id}%2Fnew`);

  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(eq(trips.id, id))
    .limit(1);
  if (!trip) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md px-4 py-6">
        <p className="rounded-xl bg-white p-4 text-sm text-slate-500 shadow-sm">
          Trip not found.
        </p>
      </main>
    );
  }
  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id))
    .orderBy(asc(tripMembers.sortOrder));

  const permission = tripPermission(trip, members, user.id);
  if (!canEditTrip(permission)) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md px-4 py-6">
        <p className="rounded-xl bg-white p-4 text-sm text-slate-500 shadow-sm">
          {permission === "viewer"
            ? "The owner has collaboration switched off — only they can add bills right now."
            : "Only trip collaborators can add bills. Ask the owner to promote you."}
        </p>
      </main>
    );
  }

  const roster = members.map((m) => ({
    id: m.id,
    display_name: m.displayName,
    is_me: m.userId === user.id,
  }));

  return (
    <TripBillWizard
      trip={{ id: trip.id, name: trip.name, baseCurrency: trip.baseCurrency }}
      roster={roster}
      myMemberId={members.find((m) => m.userId === user.id)?.id ?? null}
    />
  );
}
