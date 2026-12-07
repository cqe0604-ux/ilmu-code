import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills } from "@/db/schema";

/** List the signed-in user's bills, newest first. */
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
    .from(bills)
    .where(and(eq(bills.ownerId, user.id), eq(bills.status, "unsettled")))
    .orderBy(desc(bills.createdAt))
    .limit(100);

  return NextResponse.json({ bills: rows });
}
