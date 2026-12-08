import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, participants } from "@/db/schema";
import { anonymousName } from "@/lib/bill";

/**
 * Owner participant management:
 * { action: "add" }
 * { action: "unclaim", participantId }
 * { action: "rename", participantId, displayName }
 * { action: "remove", participantId }
 * Every action bumps assignments_version (participants affect the split).
 */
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

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const action = body.action;
  const participantId = typeof body.participantId === "string" ? body.participantId : "";
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim().slice(0, 100) : "";

  const db = getDb();
  const [bill] = await db
    .select({ id: bills.id, assignmentsVersion: bills.assignmentsVersion })
    .from(bills)
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .limit(1);
  if (!bill) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }

  const bump = (newVersion: number) =>
    NextResponse.json({ ok: true, assignments_version: newVersion });

  if (action === "add") {
    const people = await db
      .select({ displayName: participants.displayName })
      .from(participants)
      .where(eq(participants.billId, id));
    const existing = new Set(people.map((p) => p.displayName));
    let name = anonymousName(people.length);
    for (let i = people.length; existing.has(name); i++) {
      name = anonymousName(i);
    }
    const newVersion = bill.assignmentsVersion + 1;
    await db.transaction(async (tx) => {
      await tx.insert(participants).values({
        billId: id,
        displayName: name,
        sortOrder: people.length,
      });
      await tx
        .update(bills)
        .set({ assignmentsVersion: newVersion })
        .where(eq(bills.id, id));
    });
    return bump(newVersion);
  }

  if (!participantId) {
    return NextResponse.json(
      { error: "participantId is required for this action." },
      { status: 400 },
    );
  }
  const [person] = await db
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.billId, id)))
    .limit(1);
  if (!person) {
    return NextResponse.json({ error: "Participant not found." }, { status: 404 });
  }

  if (action === "unclaim") {
    const newVersion = bill.assignmentsVersion + 1;
    await db.transaction(async (tx) => {
      await tx
        .update(participants)
        .set({ isClaimed: false, userId: null })
        .where(eq(participants.id, participantId));
      await tx
        .update(bills)
        .set({ assignmentsVersion: newVersion })
        .where(eq(bills.id, id));
    });
    return bump(newVersion);
  }

  if (action === "rename") {
    if (!displayName) {
      return NextResponse.json({ error: "displayName is required." }, { status: 400 });
    }
    const newVersion = bill.assignmentsVersion + 1;
    await db.transaction(async (tx) => {
      await tx
        .update(participants)
        .set({ displayName })
        .where(eq(participants.id, participantId));
      await tx
        .update(bills)
        .set({ assignmentsVersion: newVersion })
        .where(eq(bills.id, id));
    });
    return bump(newVersion);
  }

  if (action === "remove") {
    const people = await db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.billId, id))
      .orderBy(asc(participants.sortOrder));
    if (people.length <= 1) {
      return NextResponse.json(
        { error: "A bill needs at least one participant." },
        { status: 400 },
      );
    }
    const newVersion = bill.assignmentsVersion + 1;
    await db.transaction(async (tx) => {
      await tx.delete(participants).where(eq(participants.id, participantId));
      const remaining = people.filter((p) => p.id !== participantId);
      for (let i = 0; i < remaining.length; i++) {
        await tx
          .update(participants)
          .set({ sortOrder: i })
          .where(eq(participants.id, remaining[i].id));
      }
      await tx
        .update(bills)
        .set({ assignmentsVersion: newVersion })
        .where(eq(bills.id, id));
    });
    return bump(newVersion);
  }

  return NextResponse.json(
    { error: "Unknown action. Use add | unclaim | rename | remove." },
    { status: 400 },
  );
}
