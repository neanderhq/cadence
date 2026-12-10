import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

let database: NodePgDatabase<typeof schema> | undefined;

export function getDb() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  return database ??= drizzle(new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 10000,
    statement_timeout: 5000,
  }), { schema });
}

export type ReadDatabase = Pick<ReturnType<typeof getDb>, "select">;

export function withReadSnapshot<T>(read: (db: ReadDatabase) => Promise<T>) {
  return getDb().transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
}
