import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, participants, tripMembers, trips } from "@/db/schema";

type Ctx = { params: Promise<{ id: string }> };

async function loadOwnedTrip(tripId: string, userId: string) {
  const db = getDb();
  const [trip] = await db
    .select()
    .from(trips)
    .where(and(eq(trips.id, tripId), eq(trips.ownerId, userId)))
    .limit(1);
  return trip ?? null;
}

/** List the trip's roster. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }
  const db = getDb();
  const members = await db
    .select()
    .from(tripMembers)
    .where(eq(tripMembers.tripId, trip.id))
    .orderBy(asc(tripMembers.sortOrder));
  return NextResponse.json({ members });
}

const postSchema = z.object({
  action: z.enum(["add", "rename", "set_role", "unbind"]),
  member_id: z.string().uuid().optional(),
  display_name: z.string().min(1).max(100).optional(),
  role: z.enum(["viewer", "collaborator"]).optional(),
});

/** Add a member or rename an existing one. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid member payload." }, { status: 400 });
  }
  const { action, member_id, display_name, role } = parsed.data;

  const db = getDb();
  // set_role / unbind need a member_id but not a display_name.
  if ((action === "set_role" || action === "unbind") && !member_id) {
    return NextResponse.json({ error: "member_id required." }, { status: 400 });
  }

  if (action === "set_role") {
    await db
      .update(tripMembers)
      .set({ role })
      .where(and(eq(tripMembers.id, member_id!), eq(tripMembers.tripId, trip.id)));
    return NextResponse.json({ ok: true });
  }

  if (action === "unbind") {
    // Owner releases a claimed slot back to a placeholder.
    await db
      .update(tripMembers)
      .set({ userId: null, role: "viewer" })
      .where(and(eq(tripMembers.id, member_id!), eq(tripMembers.tripId, trip.id)));
    return NextResponse.json({ ok: true });
  }

  if (action === "add") {
    if (!display_name) {
      return NextResponse.json({ error: "display_name required." }, { status: 400 });
    }
    const existing = await db
      .select({ id: tripMembers.id })
      .from(tripMembers)
      .where(eq(tripMembers.tripId, trip.id));
    if (existing.length >= 100) {
      return NextResponse.json({ error: "Trip roster is full (100)." }, { status: 409 });
    }
    const all = await db
      .select({ sortOrder: tripMembers.sortOrder })
      .from(tripMembers)
      .where(eq(tripMembers.tripId, trip.id));
    const nextSort = all.reduce((m, r) => Math.max(m, r.sortOrder), -1) + 1;
    try {
      const [member] = await db
        .insert(tripMembers)
        .values({ tripId: trip.id, displayName: display_name, sortOrder: nextSort })
        .returning();
      return NextResponse.json({ member }, { status: 201 });
    } catch (err) {
      if (err instanceof Error && err.message.includes("trip_members_trip_display_key")) {
        return NextResponse.json(
          { error: "A member with that name already exists." },
          { status: 409 },
        );
      }
      throw err;
    }
  }

  // rename
  if (!member_id || !display_name) {
    return NextResponse.json({ error: "member_id and display_name required." }, { status: 400 });
  }
  const [member] = await db
    .select()
    .from(tripMembers)
    .where(and(eq(tripMembers.id, member_id), eq(tripMembers.tripId, trip.id)))
    .limit(1);
  if (!member) {
    return NextResponse.json({ error: "Member not found." }, { status: 404 });
  }
  try {
    await db
      .update(tripMembers)
      .set({ displayName: display_name })
      .where(eq(tripMembers.id, member.id));
    // Keep bill participant labels in sync — they mirror the roster name.
    await db
      .update(participants)
      .set({ displayName: display_name })
      .where(eq(participants.tripMemberId, member.id));
  } catch (err) {
    if (err instanceof Error && err.message.includes("trip_members_trip_display_key")) {
      return NextResponse.json(
        { error: "A member with that name already exists." },
        { status: 409 },
      );
    }
    throw err;
  }
  return NextResponse.json({ ok: true });
}

const deleteSchema = z.object({ member_id: z.string().uuid() });

/** Remove a member — blocked while they are a payer or on any bill. */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const trip = await loadOwnedTrip(id, user.id);
  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "member_id required." }, { status: 400 });
  }

  const db = getDb();
  const [member] = await db
    .select()
    .from(tripMembers)
    .where(and(eq(tripMembers.id, parsed.data.member_id), eq(tripMembers.tripId, trip.id)))
    .limit(1);
  if (!member) {
    return NextResponse.json({ error: "Member not found." }, { status: 404 });
  }

  const tripBills = await db
    .select({ id: bills.id })
    .from(bills)
    .where(eq(bills.tripId, trip.id));
  if (tripBills.length > 0) {
    const [asPayer] = await db
      .select({ id: bills.id })
      .from(bills)
      .where(and(eq(bills.tripId, trip.id), eq(bills.payerMemberId, member.id)))
      .limit(1);
    const [onBill] = await db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.tripMemberId, member.id))
      .limit(1);
    if (asPayer || onBill) {
      return NextResponse.json(
        { error: "This member is a payer or participant on a bill and can't be removed." },
        { status: 409 },
      );
    }
  }

  await db.delete(tripMembers).where(eq(tripMembers.id, member.id));
  return NextResponse.json({ ok: true });
}
