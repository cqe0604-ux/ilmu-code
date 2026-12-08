import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/** Shared Drizzle client (server-side only, uses DATABASE_URL). */
let dbInstance: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!dbInstance) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is not set");
    }
    const client = postgres(process.env.DATABASE_URL, {
      prepare: false, // required by Supabase's PgBouncer pooler
      // Supabase session-mode pooler caps clients at 15 per user; dev server
      // compiles many route modules that each grab connections.
      max: 5,
      idle_timeout: 20,
      max_lifetime: 60 * 10,
    });
    dbInstance = drizzle(client, { schema });
  }
  return dbInstance;
}
