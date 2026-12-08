import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { bills } from "@/db/schema";
import { generateShareToken } from "@/lib/shareToken";

/** POST: create (or regenerate) the share link for an owned bill. */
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
  const token = generateShareToken();
  const updated = await db
    .update(bills)
    .set({ shareToken: token })
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .returning({ id: bills.id, shareToken: bills.shareToken });

  if (updated.length === 0) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }
  return NextResponse.json({ shareToken: token }, { status: 201 });
}

/** DELETE: revoke the share link (collaborators lose access immediately). */
export async function DELETE(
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
  const updated = await db
    .update(bills)
    .set({ shareToken: null })
    .where(and(eq(bills.id, id), eq(bills.ownerId, user.id)))
    .returning({ id: bills.id });

  if (updated.length === 0) {
    return NextResponse.json({ error: "Bill not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
