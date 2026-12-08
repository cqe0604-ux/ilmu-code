import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Profiles mirroring Supabase auth.users (kept in sync by DB trigger). */
export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bills = pgTable(
  "bills",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    currency: text("currency").notNull().default("MYR"),
    taxCents: integer("tax_cents").notNull().default(0),
    serviceChargeCents: integer("service_charge_cents").notNull().default(0),
    adjustmentCents: integer("adjustment_cents").notNull().default(0),
    taxInclusive: boolean("tax_inclusive").notNull().default(true),
    totalCents: integer("total_cents").notNull().default(0),
    /** Storage path of the original receipt image (private bucket). */
    receiptPath: text("receipt_path"),
    shareToken: text("share_token"),
    assignmentsVersion: integer("assignments_version").notNull().default(1),
    status: text("status").notNull().default("unsettled"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("bills_owner_id_idx").on(t.ownerId, t.createdAt),
    uniqueIndex("bills_share_token_key").on(t.shareToken),
  ],
);

export const billItems = pgTable(
  "bill_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    priceCents: integer("price_cents").notNull().default(0),
    splitAll: boolean("split_all").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("bill_items_bill_id_idx").on(t.billId, t.sortOrder)],
);

export const participants = pgTable(
  "participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull().default(""),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    isClaimed: boolean("is_claimed").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("participants_bill_id_idx").on(t.billId, t.sortOrder)],
);

/** Written only when an item's split_all = false. */
export const itemAssignments = pgTable(
  "item_assignments",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => billItems.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.participantId] })],
);

export const summaries = pgTable(
  "summaries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    snapshot: jsonb("snapshot").notNull(),
    basedOnVersion: integer("based_on_version").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("summaries_bill_id_idx").on(t.billId, t.confirmedAt)],
);
