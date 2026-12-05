import postgres from "postgres";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export async function migrate(sql) {
  const migrations = [
    "001_initial.sql",
    "002_merchant_rates.sql",
    "003_card_cashback.sql",
    "004_payout_orders.sql",
    "005_order_workflow.sql",
    "006_payouts_and_recovery.sql",
    "007_purchase_payments.sql",
    "008_workspace_controls.sql",
    "009_undo_inventory_loss.sql",
    "010_partial_inventory_restores.sql",
    "011_order_adjustments_and_payout_numbers.sql",
    "012_dated_payout_sequences.sql",
  ];
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(830185021)`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied timestamptz NOT NULL DEFAULT now())`;
    for (const [index, file] of migrations.entries()) {
      const version = index + 1;
      if (
        (
          await tx`SELECT version FROM schema_migrations WHERE version=${version}`
        ).length
      )
        continue;
      await tx.unsafe(
        await readFile(new URL("../db/" + file, import.meta.url), "utf8"),
      );
      await tx`INSERT INTO schema_migrations(version) VALUES (${version})`;
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL before running migrations.");
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    await migrate(sql);
    console.log("PostgreSQL schema is ready.");
  } finally {
    await sql.end();
  }
}
