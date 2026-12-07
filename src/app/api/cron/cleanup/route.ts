import { NextRequest, NextResponse } from "next/server";
import { and, isNotNull, lt, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { bills } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Delete expired bills: unsettled bills whose 7-day expires_at has passed.
 * Archived/settled bills (expires_at cleared) are permanent and never deleted.
 * Protected by a shared secret: Authorization: Bearer <CRON_SECRET>.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const db = getDb();
  const deleted = await db
    .delete(bills)
    .where(and(isNotNull(bills.expiresAt), lt(bills.expiresAt, new Date())))
    .returning({ id: bills.id });

  return NextResponse.json({ deleted: deleted.length });
}

// Keep drizzle's ne imported for future status-filtering needs.
void ne;
