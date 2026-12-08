"use client";

import { create } from "zustand";
import {
  Bill,
  BillItem,
  Participant,
  anonymousName,
  computeBillTotalCents,
  newTempId,
} from "@/lib/bill";
import { parseAmountToCents } from "@/lib/money";

export type WizardStep = "bill" | "people" | "assign" | "summary";

interface TripMemberInfo {
  id: string;
  display_name: string;
}

interface BillStore {
  step: WizardStep;
  bill: Bill;
  /** Explicit per-item participant lists (wins over item.split_all). */
  assignments: Record<string, string[]>;
  /**
   * Trip mode: when set, this bill belongs to a trip and its participants
   * are anchored to the trip roster. Not part of the Bill wire shape.
   */
  trip: { id: string; name: string; baseCurrency: string; members: TripMemberInfo[] } | null;
  setTrip: (
    trip: { id: string; name: string; baseCurrency: string; members: TripMemberInfo[] } | null,
  ) => void;
  /** temp participant id -> trip member id (trip mode only). */
  tripMemberMap: Record<string, string>;
  setTripMember: (participantId: string, memberId: string | null) => void;
  /** Trip member who paid this bill (trip mode only). */
  payerMemberId: string | null;
  setPayerMember: (memberId: string | null) => void;
  /**
   * Resized receipt image waiting to be uploaded on save. Intentionally not
   * persisted to sessionStorage (File objects aren't serializable) — it only
   * survives within the current page session.
   */
  pendingReceipt: File | null;
  setPendingReceipt: (file: File | null) => void;
  /** Server-side bill id once the wizard bill has been draft-saved. */
  serverBillId: string | null;
  /** temp participant id -> server uuid, set after draft-save conversion. */
  participantServerIds: Record<string, string> | null;
  markServerSaved: (billId: string, participantIds: Record<string, string>) => void;
  /** Swap item temp ids for server ids after draft-save. */
  convertItemIds: (itemIds: Record<string, string>) => void;
  markFinalized: () => void;
  /** Swap temp participant ids for server ids across bill + assignments. */
  convertToServerBill: (participantIds: Record<string, string>) => void;
  // wizard
  goTo: (step: WizardStep) => void;
  resetAll: () => void;
  /** Replace the whole wizard state (used to restore an in-flight guest bill). */
  restoreBill: (bill: Bill, assignments: Record<string, string[]>, step: WizardStep) => void;
  // bill step
  setBillName: (name: string) => void;
  setCurrency: (currency: string) => void;
  setTaxFromInput: (input: string) => void;
  setServiceFromInput: (input: string) => void;
  setAdjustmentFromInput: (input: string) => void;
  applyPercentToTax: (percent: number) => void;
  applyPercentToService: (percent: number) => void;
  setTaxInclusive: (value: boolean) => void;
  addManualItem: (name: string, cents: number) => void;
  updateItem: (id: string, patch: Partial<Pick<BillItem, "name" | "price_cents">>) => void;
  removeItem: (id: string) => void;
  replaceBillFromExtraction: (
    data: { bill_name: string; currency: string; tax_cents: number; service_charge_cents: number; adjustment_cents: number; tax_inclusive: boolean },
    items: Array<{ name: string; price_cents: number }>,
  ) => void;
  /** Transaction-record extraction: reset to a single full-amount item. */
  loadTransactionBill: (
    name: string,
    cents: number,
    currency: string,
  ) => void;
  // people step
  addParticipant: () => void;
  renameParticipant: (id: string, name: string) => void;
  removeParticipant: (id: string) => void;
  // assign step
  toggleParticipantForItem: (itemId: string, participantId: string) => void;
  selectAllForItem: (itemId: string) => void;
}

function emptyBill(): Bill {
  return {
    id: newTempId("bill"),
    owner_id: null,
    status: "unsettled" as const,
    name: "",
    currency: "MYR",
    tax_cents: 0,
    service_charge_cents: 0,
    adjustment_cents: 0,
    tax_inclusive: true,
    total_cents: 0,
    items: [],
    participants: [],
    created_at: null,
    updated_at: null,
  };
}

export const useBillStore = create<BillStore>((set, get) => ({
  step: "bill",
  bill: emptyBill(),
  assignments: {},
  pendingReceipt: null,
  setPendingReceipt: (file) => set({ pendingReceipt: file }),
  trip: null,
  setTrip: (trip) =>
    set({ trip, tripMemberMap: {}, payerMemberId: null }),
  tripMemberMap: {},
  setTripMember: (participantId, memberId) =>
    set((s) => {
      const map = { ...s.tripMemberMap };
      if (memberId === null) delete map[participantId];
      else map[participantId] = memberId;
      return { tripMemberMap: map };
    }),
  payerMemberId: null,
  setPayerMember: (memberId) => set({ payerMemberId: memberId }),
  serverBillId: null,
  participantServerIds: null,
  markServerSaved: (billId, participantIds) => {
    get().convertToServerBill(participantIds);
    set({ serverBillId: billId, participantServerIds: participantIds });
  },
  convertItemIds: (itemIds) =>
    set((s) => {
      const remap = (id: string) => itemIds[id] ?? id;
      return {
        bill: {
          ...s.bill,
          items: s.bill.items.map((i) => ({ ...i, id: remap(i.id) })),
        },
        assignments: Object.fromEntries(
          Object.entries(s.assignments).map(([itemId, ids]) => [
            remap(itemId),
            ids,
          ]),
        ),
      };
    }),
  markFinalized: () =>
    set((s) =>
      s.bill.status === "draft"
        ? { bill: { ...s.bill, status: "unsettled" } }
        : {},
    ),
  convertToServerBill: (participantIds) =>
    set((s) => {
      const remap = (id: string) => participantIds[id] ?? id;
      return {
        bill: {
          ...s.bill,
          participants: s.bill.participants.map((p) => ({
            ...p,
            id: remap(p.id),
          })),
        },
        assignments: Object.fromEntries(
          Object.entries(s.assignments).map(([itemId, ids]) => [
            itemId,
            ids.map(remap),
          ]),
        ),
      };
    }),

  goTo: (step) => set({ step }),
  resetAll: () =>
    set({
      step: "bill",
      bill: emptyBill(),
      assignments: {},
      pendingReceipt: null,
      trip: null,
      tripMemberMap: {},
    }),
  restoreBill: (bill, assignments, step) =>
    set({ bill, assignments, step }),

  setBillName: (name) =>
    set((s) => ({ bill: { ...s.bill, name } })),

  setCurrency: (currency) =>
    set((s) => ({ bill: { ...s.bill, currency } })),

  setTaxFromInput: (input) =>
    set((s) => ({
      bill: refreshTotal({ ...s.bill, tax_cents: parseAmountToCents(input) ?? 0 }),
    })),

  setServiceFromInput: (input) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        service_charge_cents: parseAmountToCents(input) ?? 0,
      }),
    })),

  setAdjustmentFromInput: (input) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        adjustment_cents: parseAmountToCents(input) ?? 0,
      }),
    })),

  applyPercentToTax: (percent) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        tax_cents: Math.round((percent / 100) * itemsTotal(s.bill) ),
      }),
    })),

  applyPercentToService: (percent) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        service_charge_cents: Math.round((percent / 100) * itemsTotal(s.bill)),
      }),
    })),

  setTaxInclusive: (value) =>
    set((s) => ({ bill: refreshTotal({ ...s.bill, tax_inclusive: value }) })),

  addManualItem: (name, cents) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        items: [
          ...s.bill.items,
          {
            id: newTempId("item"),
            name,
            price_cents: cents,
            split_all: true,
            sort_order: s.bill.items.length,
          },
        ],
      }),
    })),

  updateItem: (id, patch) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        items: s.bill.items.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }),
    })),

  removeItem: (id) =>
    set((s) => {
      const assignments = { ...s.assignments };
      delete assignments[id];
      return {
        assignments,
        bill: refreshTotal({
          ...s.bill,
          items: s.bill.items
            .filter((item) => item.id !== id)
            .map((item, i) => ({ ...item, sort_order: i })),
        }),
      };
    }),

  replaceBillFromExtraction: (data, items) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        name: data.bill_name || s.bill.name,
        currency: data.currency || "MYR",
        tax_cents: data.tax_cents,
        service_charge_cents: data.service_charge_cents,
        adjustment_cents: data.adjustment_cents,
        tax_inclusive: data.tax_inclusive,
        items: items.map((item, i) => ({
          id: newTempId("item"),
          name: item.name,
          price_cents: item.price_cents,
          split_all: true,
          sort_order: i,
        })),
        participants: s.bill.participants,
      }),
      assignments: {},
    })),

  loadTransactionBill: (name, cents, currency) =>
    set((s) => ({
      bill: refreshTotal({
        ...s.bill,
        name,
        currency,
        tax_cents: 0,
        service_charge_cents: 0,
        adjustment_cents: 0,
        tax_inclusive: true,
        items: [
          {
            id: newTempId("item"),
            name: name || "Payment",
            price_cents: cents,
            split_all: true,
            sort_order: 0,
          },
        ],
        participants: s.bill.participants,
      }),
      assignments: {},
    })),

  addParticipant: () =>
    set((s) => {
      const index = s.bill.participants.length;
      const participant: Participant = {
        id: newTempId("p"),
        display_name: anonymousName(index),
        user_id: null,
        is_claimed: false,
        sort_order: index,
      };
      return {
        bill: {
          ...s.bill,
          participants: [...s.bill.participants, participant],
        },
      };
    }),

  renameParticipant: (id, name) =>
    set((s) => ({
      bill: {
        ...s.bill,
        participants: s.bill.participants.map((p) =>
          p.id === id ? { ...p, display_name: name } : p,
        ),
      },
    })),

  removeParticipant: (id) =>
    set((s) => {
      const assignments: Record<string, string[]> = {};
      for (const [itemId, ids] of Object.entries(s.assignments)) {
        const next = ids.filter((pid) => pid !== id);
        assignments[itemId] = next;
      }
      return {
        assignments,
        bill: {
          ...s.bill,
          participants: s.bill.participants
            .filter((p) => p.id !== id)
            .map((p, i) => ({ ...p, sort_order: i })),
        },
      };
    }),

  toggleParticipantForItem: (itemId, participantId) =>
    set((s) => {
      const current = s.assignments[itemId];
      const participantIds = s.bill.participants.map((p) => p.id);
      // split_all is represented by absence of an explicit entry or a full list.
      const base =
        current === undefined
          ? participantIds
          : current;
      const next = base.includes(participantId)
        ? base.filter((id) => id !== participantId)
        : [...base, participantId];
      const isAll = next.length === participantIds.length;
      const assignments = { ...s.assignments };
      if (isAll && current === undefined) {
        // stay implicit split_all
      } else if (isAll) {
        delete assignments[itemId];
      } else {
        assignments[itemId] = next;
      }
      return { assignments };
    }),

  selectAllForItem: (itemId) =>
    set((s) => {
      const assignments = { ...s.assignments };
      delete assignments[itemId];
      return {
        assignments,
        bill: {
          ...s.bill,
          items: s.bill.items.map((item) =>
            item.id === itemId ? { ...item, split_all: true } : item,
          ),
        },
      };
    }),
}));

function itemsTotal(bill: Bill): number {
  return bill.items.reduce((sum, item) => sum + item.price_cents, 0);
}

function refreshTotal(bill: Bill): Bill {
  return { ...bill, total_cents: computeBillTotalCents(bill) };
}

/** True when every item has at least one assigned participant. */
export function allItemsAssigned(
  items: BillItem[],
  assignments: Record<string, string[]>,
  participantCount: number,
): boolean {
  if (participantCount === 0) return false;
  return items.every((item) => {
    const explicit = assignments[item.id];
    if (explicit) return explicit.length > 0;
    return item.split_all;
  });
}
