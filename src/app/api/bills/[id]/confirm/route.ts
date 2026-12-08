import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills, summaries } from "@/db/schema";

/**
 * POST: owner confirms the current split. Stores a JSONB snapshot plus the
 * assignments_version it was based on, so the shared view can flag staleness
 * when collaborators change assignments afterwards.
 */
export async function POST(
  _request: NextRequest,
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

  const db = getDb();
  const [bill] = await db
    .select({
      id: bills.id,
      assignmentsVersion: bills.assignmentsVersion,
      totalCents: bills.totalCents,
      currency: bills.currency,
    })
    .from(bills)
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .limit(1);
  if (!bill) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }

  await db.insert(summaries).values({
    billId: bill.id,
    snapshot: {
      total_cents: bill.totalCents,
      currency: bill.currency,
      // Snapshot content grows with the UI; version tracking is the real
      // staleness signal.
    },
    basedOnVersion: bill.assignmentsVersion,
  });

  const [latest] = await db
    .select({ id: summaries.id })
    .from(summaries)
    .where(eq(summaries.billId, bill.id))
    .orderBy(desc(summaries.confirmedAt))
    .limit(1);

  return NextResponse.json({ summaryId: latest?.id, basedOnVersion: bill.assignmentsVersion }, { status: 201 });
}
