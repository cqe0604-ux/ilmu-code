import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getDb } from "@/db";
import { bills } from "@/db/schema";

type Action = "settle" | "reopen" | "archive" | "delete";

/**
 * POST /api/bills/actions  { billId, action: "settle" | "reopen" | "archive" | "delete" }
 * - settle:  status -> "settled"
 * - reopen:  undo settle — back to "unsettled" with a fresh 7-day expiry
 * - archive: clears expires_at (Mode 2 permanent history)
 * - delete:  removes the bill (cascade to items/participants)
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let body: { billId?: string; action?: Action };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { billId, action } = body;
  if (
    !billId ||
    !["settle", "reopen", "archive", "delete"].includes(action ?? "")
  ) {
    return NextResponse.json(
      { error: "Expected { billId, action } with action settle|reopen|archive|delete." },
      { status: 400 },
    );
  }

  const db = getDb();
  const owned = and(eq(bills.id, billId), eq(bills.ownerId, user.id));

  try {
    if (action === "delete") {
      // Fetch the storage path first so the receipt image can be removed too.
      const [row] = await db
        .select({ receiptPath: bills.receiptPath })
        .from(bills)
        .where(owned)
        .limit(1);
      const deleted = await db.delete(bills).where(owned).returning({ id: bills.id });
      if (deleted.length === 0) {
        return NextResponse.json({ error: "Bill not found." }, { status: 404 });
      }
      // Best-effort storage cleanup; the DB row is the source of truth.
      if (row?.receiptPath) {
        await createAdminClient().storage.from("receipt-images").remove([row.receiptPath]);
      }
      return NextResponse.json({ ok: true });
    }

    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const updates =
      action === "settle"
        ? { status: "settled" as const }
        : action === "reopen"
          ? { status: "unsettled" as const, expiresAt: new Date(Date.now() + SEVEN_DAYS_MS) }
          : { expiresAt: null };

    const updated = await db
      .update(bills)
      .set(updates)
      .where(owned)
      .returning({ id: bills.id });
    if (updated.length === 0) {
      return NextResponse.json({ error: "Bill not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Bill action failed:", err);
    return NextResponse.json(
      { error: "Action failed. Please try again." },
      { status: 500 },
    );
  }
}
