import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import SignInForm from "@/components/SignInForm";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect(next ?? "/");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-6">
      <div className="rounded-xl bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold">Sign in</h1>
        <p className="mt-1 mb-4 text-sm text-slate-500">
          Save your bills, keep a history, and share with friends.
        </p>
        {error === "auth" && (
          <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
            Sign-in could not be completed. Please try again.
          </p>
        )}
        <SignInForm nextPath={next ?? "/"} />
      </div>
    </main>
  );
}
