"use client";

import { useEffect } from "react";
import { useBillStore } from "@/store/useBillStore";

const STORAGE_KEY = "bill-splitter:guest-bill";

/**
 * Persist the in-memory bill across page navigations (e.g. the sign-in
 * redirect) so "Sign in to save & share" never loses the user's work.
 */
export function usePersistGuestBill() {
  const bill = useBillStore((s) => s.bill);
  const assignments = useBillStore((s) => s.assignments);
  const step = useBillStore((s) => s.step);

  useEffect(() => {
    const hasContent =
      bill.items.length > 0 || bill.participants.length > 0 || bill.name !== "";
    if (hasContent) {
      try {
        sessionStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ bill, assignments, step }),
        );
      } catch {
        // Storage full/blocked — non-fatal.
      }
    }
  }, [bill, assignments, step]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(STORAGE_KEY);
      const saved = JSON.parse(raw) as {
        bill: typeof bill;
        assignments: typeof assignments;
        step: typeof step;
      };
      if (saved.bill?.items?.length) {
        const store = useBillStore.getState();
        store.restoreBill(saved.bill, saved.assignments, saved.step);
      }
    } catch {
      // Corrupt payload — ignore.
    }
    // Run once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
