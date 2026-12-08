import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bills, users } from "@/db/schema";
import { SHARE_TOKEN_PATTERN } from "@/lib/shareToken";
import SharedBillView from "@/components/SharedBillView";

export const dynamic = "force-dynamic";

export default async function SharedBillPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!SHARE_TOKEN_PATTERN.test(token)) notFound();

  const db = getDb();
  const [row] = await db
    .select({ billId: bills.id, name: bills.name, ownerName: users.displayName })
    .from(bills)
    .leftJoin(users, eq(users.id, bills.ownerId))
    .where(eq(bills.shareToken, token))
    .limit(1);
  if (!row) notFound();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight">
        {row.name || "Shared bill"}
      </h1>
      <p className="mt-1 text-sm text-slate-500">
        Shared by {row.ownerName || "the owner"} — tap your name on each item to
        claim what you ate.
      </p>
      <SharedBillView token={token} billId={row.billId} />
    </main>
  );
}
