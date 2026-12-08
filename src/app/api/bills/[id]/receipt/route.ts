import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getDb } from "@/db";
import { bills } from "@/db/schema";

/**
 * GET /api/bills/[id]/receipt — owner-checked redirect to a short-lived
 * signed URL of the stored receipt image.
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
    .select({ receiptPath: bills.receiptPath })
    .from(bills)
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .limit(1);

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
