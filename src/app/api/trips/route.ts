import { NextRequest, NextResponse } from "next/server";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, tripMembers, trips, users } from "@/db/schema";

const createTripSchema = z.object({
  name: z.string().min(1).max(200),
  base_currency: z.string().length(3).default("MYR"),
  /** Number of placeholder slots to create (owner auto-claims the first). */
  member_count: z.number().int().min(1).max(100).default(1),
});

/** List the signed-in user's trips with member and bill counts. */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(trips)
    .where(eq(trips.ownerId, user.id))
    .orderBy(desc(trips.createdAt))
    .limit(100);

  // Counts via grouped queries (Drizzle sql-template subqueries proved
  // unreliable here — they silently returned 0).
  const memberCounts = await db
    .select({ tripId: tripMembers.tripId, count: sql<number>`count(*)::int` })
    .from(tripMembers)
    .where(inArray(tripMembers.tripId, rows.map((r) => r.id)))
    .groupBy(tripMembers.tripId);
  const billCounts = await db
    .select({ tripId: bills.tripId, count: sql<number>`count(*)::int` })
    .from(bills)
    .where(inArray(bills.tripId, rows.map((r) => r.id)))
    .groupBy(bills.tripId);
  const memberMap = new Map(memberCounts.map((r) => [r.tripId, r.count]));
  const billMap = new Map(billCounts.map((r) => [r.tripId, r.count]));

  return NextResponse.json({
    trips: rows.map((t) => ({
      id: t.id,
      name: t.name,
      baseCurrency: t.baseCurrency,
      status: t.status,
      createdAt: t.createdAt,
      memberCount: memberMap.get(t.id) ?? 0,
      billCount: billMap.get(t.id) ?? 0,
    })),
  });
}

/** Create a trip with an initial member roster. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = createTripSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Trip payload failed validation." }, { status: 400 });
  }
  const { name, base_currency, member_count } = parsed.data;

  const db = getDb();
  const tripId = crypto.randomUUID();

  // Owner's profile name for their auto-claimed slot.
  const [profile] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  try {
    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id: tripId,
        ownerId: user.id,
        name,
        baseCurrency: base_currency.toUpperCase(),
      });
      // Placeholder slots "Member 1..N"; slot 1 auto-claimed by the owner.
      const ownerName = profile?.displayName || "Owner";
      await tx.insert(tripMembers).values(
        Array.from({ length: member_count }, (_, i) => ({
          tripId,
          displayName: i === 0 ? ownerName : `Member ${i + 1}`,
          userId: i === 0 ? user.id : null,
          role: i === 0 ? "collaborator" : "viewer",
          sortOrder: i,
        })),
      );
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("trip_members_trip_display_key")) {
      return NextResponse.json(
        { error: "Duplicate member names in the roster." },
        { status: 409 },
      );
    }
    console.error("Failed to create trip:", err);
    return NextResponse.json({ error: "Could not create the trip." }, { status: 500 });
  }

  return NextResponse.json({ tripId }, { status: 201 });
}
