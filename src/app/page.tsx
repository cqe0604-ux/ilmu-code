import Wizard from "@/components/Wizard";
import AccountBar from "@/components/AccountBar";
import TopNav from "@/components/TopNav";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <AccountBar variant="topline" />
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Bill Splitter</h1>
      <p className="mt-1 text-sm text-slate-500">
        Split any bill exactly — down to the last sen.
      </p>
      <div className="mt-4 flex items-center justify-between">
        <TopNav />
        <AccountBar variant="actions" />
      </div>
      <Wizard />
    </main>
  );
}
