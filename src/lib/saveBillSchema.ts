import { z } from "zod";

/**
 * The wire format for saving a bill — intentionally identical to the guest
 * in-memory bill shape so the wizard can POST it without transformation.
 */
export const saveBillSchema = z.object({
  name: z.string().max(200).default(""),
  currency: z.string().length(3).default("MYR"),
  tax_cents: z.number().int(),
  service_charge_cents: z.number().int(),
  adjustment_cents: z.number().int(),
  tax_inclusive: z.boolean(),
  total_cents: z.number().int(),
  items: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().max(200),
        price_cents: z.number().int(),
        split_all: z.boolean(),
        sort_order: z.number().int(),
      }),
    )
    .max(500),
  participants: z
    .array(
      z.object({
        id: z.string(),
        display_name: z.string().max(100),
        sort_order: z.number().int(),
      }),
    )
    .max(100),
  /** Explicit non-full assignment lists keyed by item temp id. */
  assignments: z.record(z.string(), z.array(z.string())),
  /** Drafts are bills saved mid-setup for invite-first collaboration. */
  status: z.enum(["draft", "unsettled"]).default("unsettled"),
  /** Trip mode: the trip this bill belongs to and who paid it. */
  trip_id: z.string().uuid().optional(),
  payer_member_id: z.string().uuid().optional(),
  /** Trip member backing each participant, keyed by participant payload id. */
  participant_trip_members: z
    .record(z.string(), z.string().uuid())
    .optional(),
});

export type SaveBillPayload = z.infer<typeof saveBillSchema>;

export interface SavedBillResult {
  billId: string;
}
