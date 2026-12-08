"use client";

import { useState } from "react";

/**
 * Small muted text toggle that lazily reveals the stored receipt image
 * inline (for the user's confirmation) instead of always displaying it.
 */
export default function ReceiptDisclosure({ billId }: { billId: string }) {
  const [state, setState] = useState<"idle" | "loading" | "shown" | "error">("idle");
  const [src, setSrc] = useState<string | null>(null);

  async function load() {
    setState("loading");
    try {
      // Navigate to the signed-URL endpoint and capture the final URL.
      const res = await fetch(`/api/bills/${billId}/receipt`, {
        redirect: "follow",
      });
      if (!res.ok) {
        setState("error");
        return;
      }
      // The redirect target is the signed URL; res.url holds it.
      setSrc(res.url);
      setState("shown");
    } catch {
      setState("error");
    }
  }

  if (state === "shown" && src) {
    return (
      <div className="mt-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Original receipt"
          className="max-h-96 w-full rounded-lg border border-slate-200 object-contain"
        />
        <button
          onClick={() => {
            setSrc(null);
            setState("idle");
          }}
          className="mt-1.5 text-xs text-slate-400 underline"
        >
          Hide image
        </button>
      </div>
    );
  }

  if (state === "error") {
    return (
      <button
        onClick={load}
        className="mt-2 text-xs text-red-500 underline"
      >
        Could not load image — retry
      </button>
    );
  }

  return (
    <button
      onClick={load}
      disabled={state === "loading"}
      className="mt-2 text-xs text-slate-400 underline hover:text-slate-600 disabled:opacity-50"
    >
      {state === "loading" ? "Loading…" : "Display the original image"}
    </button>
  );
}
