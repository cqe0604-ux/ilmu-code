import type { tripMembers, trips } from "@/db/schema";

type TripRow = typeof trips.$inferSelect;
type MemberRow = typeof tripMembers.$inferSelect;

export type TripPermission = "owner" | "collaborator" | "viewer" | "guest";

/**
 * Effective permission for a signed-in user on a trip.
 * - owner: full control (roster, settlement, share link, everything).
 * - collaborator: member with role 'collaborator' AND the trip's
 *   allow_collaboration switch on — may edit assignments and add bills.
 * - viewer: signed-in but not a collaborator (incl. collaborators while the
 *   switch is off) — read-only.
 * - guest: signed-out — read-only.
 */
export function tripPermission(
  trip: Pick<TripRow, "ownerId" | "allowCollaboration">,
  members: Array<Pick<MemberRow, "userId" | "role">>,
  userId: string | null,
): TripPermission {
  if (!userId) return "guest";
  if (trip.ownerId === userId) return "owner";
  const member = members.find((m) => m.userId === userId);
  if (member && member.role === "collaborator" && trip.allowCollaboration) {
    return "collaborator";
  }
  return "viewer";
}

export function canEditTrip(
  permission: TripPermission,
): permission is "owner" | "collaborator" {
  return permission === "owner" || permission === "collaborator";
}

/**
 * Access level for a signed-in user on a single BILL: "owner" (row owner),
 * "collaborator" (trip collaborator on a trip bill), or "viewer". Trips are
 * the only multi-user edit context — non-trip bills are owner-only.
 */
export async function billAccessLevel(
  bill: { ownerId: string; tripId: string | null },
  userId: string,
): Promise<"owner" | "collaborator" | "viewer"> {
  if (bill.ownerId === userId) return "owner";
  if (!bill.tripId) return "viewer";
  const { getDb } = await import("@/db");
  const { tripMembers, trips } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const db = getDb();
  const [trip] = await db
    .select({ id: trips.id, ownerId: trips.ownerId, allowCollaboration: trips.allowCollaboration })
    .from(trips)
    .where(eq(trips.id, bill.tripId))
    .limit(1);
  if (!trip) return "viewer";
  const members = await db
    .select({ userId: tripMembers.userId, role: tripMembers.role })
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id));
  // tripPermission with a non-null user can only return owner/collaborator/viewer.
  const permission = tripPermission(trip, members, userId);
  return permission === "owner" || permission === "collaborator" ? permission : "viewer";
}
