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
      max: 5,
    });
    dbInstance = drizzle(client, { schema });
  }
  return dbInstance;
}
