import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getDb } from "@/db";
import { bills } from "@/db/schema";
import { billAccessLevel } from "@/lib/tripAuth";

/**
 * GET /api/bills/[id]/receipt — owner or trip-member-checked redirect to a
 * short-lived signed URL of the stored receipt image. Trip collaborators and
 * viewers may view evidence for bills they're splitting.
 */
export async function GET(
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
    .select({ receiptPath: bills.receiptPath, ownerId: bills.ownerId, tripId: bills.tripId })
    .from(bills)
    .where(eq(bills.id, id))
    .limit(1);
  if (!bill) {
    return NextResponse.json({ error: "No receipt stored." }, { status: 404 });
  }
  const access = await billAccessLevel(bill, user.id);
  if (access === "viewer") {
    return NextResponse.json({ error: "No receipt stored." }, { status: 404 });
  }

  if (!bill?.receiptPath) {
    return NextResponse.json({ error: "No receipt stored." }, { status: 404 });
  }

  const { data, error } = await createAdminClient()
    .storage.from("receipt-images")
    .createSignedUrl(bill.receiptPath, 300); // 5 minutes, confirmation only
  if (error || !data) {
    console.error("Signed URL failed:", error);
    return NextResponse.json(
      { error: "Could not generate receipt link." },
      { status: 500 },
    );
  }

  return NextResponse.redirect(data.signedUrl, { status: 302 });
}
