import Wizard from "@/components/Wizard";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight">Bill Splitter</h1>
      <p className="mt-1 text-sm text-slate-500">
        Split any bill exactly — down to the last sen.
      </p>
      <Wizard />
    </main>
  );
}
