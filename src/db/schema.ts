import { sql } from "drizzle-orm";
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

export const trips = pgTable(
  "trips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    baseCurrency: text("base_currency").notNull().default("MYR"),
    status: text("status").notNull().default("active"),
    /** Map currency -> manual exchange rate to base, written at settlement. */
    settledRates: jsonb("settled_rates"),
    /** Capability token for the shared/join trip view (null = private). */
    shareToken: text("share_token"),
    /** Owner's global switch: collaborators may edit when true. */
    allowCollaboration: boolean("allow_collaboration").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trips_owner_id_idx").on(t.ownerId, t.createdAt)],
);

export const tripMembers = pgTable(
  "trip_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull().default(""),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** 'viewer' | 'collaborator' — effective only when trip.allow_collaboration. */
    role: text("role").notNull().default("viewer"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("trip_members_trip_id_idx").on(t.tripId, t.sortOrder),
    uniqueIndex("trip_members_trip_display_key").on(t.tripId, t.displayName),
    // One claimed slot per user per trip (partial: unclaimed slots are null).
    uniqueIndex("trip_members_trip_user_key")
      .on(t.tripId, t.userId)
      .where(sql`user_id is not null`),
  ],
);

export const bills = pgTable(
  "bills",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tripId: uuid("trip_id").references(() => trips.id, { onDelete: "cascade" }),
    payerMemberId: uuid("payer_member_id").references(() => tripMembers.id, {
      onDelete: "set null",
    }),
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
    /** Trip-mode anchor: this participant is a roster member of the trip. */
    tripMemberId: uuid("trip_member_id").references(() => tripMembers.id, {
      onDelete: "set null",
    }),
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
