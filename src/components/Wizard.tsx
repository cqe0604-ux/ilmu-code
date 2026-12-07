"use client";

import { useBillStore, WizardStep } from "@/store/useBillStore";
import BillStep from "./steps/BillStep";
import PeopleStep from "./steps/PeopleStep";
import AssignStep from "./steps/AssignStep";
import SummaryStep from "./steps/SummaryStep";

const STEPS: Array<{ key: WizardStep; label: string }> = [
  { key: "bill", label: "Bill" },
  { key: "people", label: "People" },
  { key: "assign", label: "Assign" },
  { key: "summary", label: "Summary" },
];

export default function Wizard() {
  const step = useBillStore((s) => s.step);
  const goTo = useBillStore((s) => s.goTo);
  const stepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="mt-4 flex flex-1 flex-col">
      {/* Progress bar */}
      <ol className="flex items-center gap-1" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex flex-1 flex-col items-center gap-1">
            <div
              className={`h-1.5 w-full rounded-full ${
                i <= stepIndex ? "bg-emerald-500" : "bg-slate-300"
              }`}
            />
            <span
              className={`text-xs ${
                i === stepIndex
                  ? "font-semibold text-emerald-600"
                  : "text-slate-400"
              }`}
            >
              {s.label}
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-6 flex-1">
        {step === "bill" && <BillStep />}
        {step === "people" && <PeopleStep />}
        {step === "assign" && <AssignStep />}
        {step === "summary" && <SummaryStep />}
      </div>

      {step !== "bill" && (
        <button
          onClick={() => goTo(STEPS[Math.max(0, stepIndex - 1)].key)}
          className="mt-4 self-start text-sm text-slate-500 underline"
        >
          ← Back
        </button>
      )}
    </div>
  );
}
