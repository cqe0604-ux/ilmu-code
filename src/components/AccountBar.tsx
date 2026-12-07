"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";

function displayName(user: User): string {
  const meta = user.user_metadata ?? {};
  return (
    (meta.full_name as string) ||
    (meta.name as string) ||
    (user.email ?? "").split("@")[0] ||
    "Account"
  );
}

/** Header account indicator: shows the signed-in user or a Sign in link. */
export default function AccountBar() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setReady(true);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  if (!ready) return <div className="h-8" aria-hidden />;

  if (!user) {
    return (
      <a
        href="/auth/signin"
        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-emerald-400"
      >
        Sign in
      </a>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <a href="/history" className="text-xs font-medium text-emerald-700 hover:underline">
        My bills
      </a>
      <span className="max-w-28 truncate text-xs text-slate-600">
        {displayName(user)}
      </span>
      <form action="/auth/signout" method="post">
        <button
          type="submit"
          className="text-xs text-slate-400 underline hover:text-slate-600"
        >
          Sign out
        </button>
      </form>
    </div>
  );
}
