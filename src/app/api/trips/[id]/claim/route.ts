import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { tripMembers, trips } from "@/db/schema";

const claimSchema = z.object({
  member_id: z.string().uuid(),
  /** Optional rename when claiming a placeholder slot. */
  display_name: z.string().min(1).max(100).optional(),
});

/**
 * Claim an unclaimed roster slot via the trip's share capability.
 * Signed-in users only; one claimed slot per user per trip (enforced by the
 * partial unique index, checked here for a friendly 409).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to join the trip." }, { status: 401 });
  }
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = claimSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid claim payload." }, { status: 400 });
  }
  const { member_id, display_name } = parsed.data;

  const db = getDb();
  const [trip] = await db
    .select({ id: trips.id, ownerId: trips.ownerId, shareToken: trips.shareToken })
    .from(trips)
    .where(eq(trips.id, id))
    .limit(1);
  if (!trip || !trip.shareToken) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id));

  // Already in the trip?
  if (members.some((m) => m.userId === user.id)) {
    return NextResponse.json(
      { error: "You've already claimed a spot in this trip." },
      { status: 409 },
    );
  }

  const member = members.find((m) => m.id === member_id);
  if (!member) {
    return NextResponse.json({ error: "Slot not found." }, { status: 404 });
  }
  if (member.userId) {
    return NextResponse.json({ error: "That spot is already taken." }, { status: 409 });
  }

  // Rename only placeholder slots at claim time (pre-set names need the
  // UI's "Join as Tammy?" confirm and stay unless the claimer changes them).
  const isPlaceholder = /^Member \d+$/.test(member.displayName);
  const newName = isPlaceholder && display_name ? display_name : member.displayName;

  try {
    const [updated] = await db
      .update(tripMembers)
      .set({ userId: user.id, displayName: newName })
      .where(and(eq(tripMembers.id, member.id), isNull(tripMembers.userId)))
      .returning();
    if (!updated) {
      return NextResponse.json({ error: "That spot is already taken." }, { status: 409 });
    }
    return NextResponse.json({ member: updated }, { status: 200 });
  } catch (err) {
    // Partial unique index (trip_id, user_id): claimed a second slot race.
    if (err instanceof Error && err.message.includes("trip_members_trip_user_key")) {
      return NextResponse.json(
        { error: "You've already claimed a spot in this trip." },
        { status: 409 },
      );
    }
    if (err instanceof Error && err.message.includes("trip_members_trip_display_key")) {
      // Name collision with another slot — surface as a friendly error.
      return NextResponse.json(
        { error: "That name is already used by another member." },
        { status: 409 },
      );
    }
    throw err;
  }
}

/** Unclaim (only your own slot; owner unbinding lives in members route). */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const db = getDb();

  const [member] = await db
    .select()
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, id), eq(tripMembers.userId, user.id)))
    .limit(1);
  if (!member) {
    return NextResponse.json({ error: "You haven't claimed a spot here." }, { status: 404 });
  }

  // Leave the slot: back to an unclaimed placeholder; name reverts.
  await db
    .update(tripMembers)
    .set({ userId: null, role: "viewer" })
    .where(eq(tripMembers.id, member.id));
  return NextResponse.json({ ok: true });
}
