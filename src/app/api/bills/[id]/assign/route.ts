import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills } from "@/db/schema";
import { applyAssignment } from "@/lib/billMutations";
import { billAccessLevel, canEditTrip } from "@/lib/tripAuth";

/** Owner- or trip-collaborator-scoped assignment edit: { itemId, participantIds }. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let body: { itemId?: string; participantIds?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const itemId = typeof body.itemId === "string" ? body.itemId : "";
  const participantIds = Array.isArray(body.participantIds)
    ? body.participantIds.filter((v): v is string => typeof v === "string")
    : null;
  if (!itemId || !participantIds) {
    return NextResponse.json(
      { error: "Expected { itemId, participantIds }." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [bill] = await db
    .select({ id: bills.id, ownerId: bills.ownerId, tripId: bills.tripId })
    .from(bills)
    .where(eq(bills.id, id))
    .limit(1);
  if (!bill) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }
  const access = await billAccessLevel(bill, user.id);
  if (!canEditTrip(access)) {
    // viewer => 403; non-existent (shouldn't happen since bill was found) => 404
    return NextResponse.json(
      { error: "You don't have permission to edit this bill." },
      { status: 403 },
    );
  }

  try {
    let result = { assignmentsVersion: 0 };
    await db.transaction(async (tx) => {
      result = await applyAssignment(tx, id, itemId, participantIds);
    });
    return NextResponse.json({ ok: true, assignments_version: result.assignmentsVersion });
  } catch (err) {
    console.error("Owner assign failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Assign failed." },
      { status: 400 },
    );
  }
}
