import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/db";
import { trips } from "@/db/schema";
import { generateShareToken } from "@/lib/shareToken";

type Ctx = { params: Promise<{ id: string }> };

/** POST: create (or regenerate) the share link for an owned trip. */
export async function POST(_request: NextRequest, { params }: Ctx) {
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
    .update(trips)
    .set({ shareToken: token })
    .where(and(eq(trips.id, id), eq(trips.ownerId, user.id)))
    .returning({ id: trips.id, shareToken: trips.shareToken });

  if (updated.length === 0) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }
  return NextResponse.json({ shareToken: token }, { status: 201 });
}

/** DELETE: revoke the trip share link (friends lose access immediately). */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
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
    .update(trips)
    .set({ shareToken: null })
    .where(and(eq(trips.id, id), eq(trips.ownerId, user.id)))
    .returning({ id: trips.id });

  if (updated.length === 0) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
