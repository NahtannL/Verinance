import postgres from "postgres";

const shared = globalThis as typeof globalThis & {
  verinanceSql?: ReturnType<typeof postgres>;
};
export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing");
  return (shared.verinanceSql ??= postgres(process.env.DATABASE_URL, {
    max: 8,
    idle_timeout: 30,
  }));
}
export type Tx = postgres.TransactionSql;
