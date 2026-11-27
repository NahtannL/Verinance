import postgres from "postgres";
import { randomBytes, randomUUID } from "node:crypto";
import { migrate } from "../scripts/migrate.mjs";
export async function isolatedDatabase(initialize = migrate) {
  const url = new URL(
    process.env.TEST_DATABASE_URL || process.env.DATABASE_URL,
  );
  const name = "verinance_test_" + randomUUID().replaceAll("-", "");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  await admin`CREATE DATABASE ${admin(name)}`;
  url.pathname = "/" + name;
  const sql = postgres(url.toString(), { max: 4, onnotice: () => {} });
  const close = async () => {
    await sql.end();
    try {
      await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    } finally {
      await admin.end();
    }
  };
  try {
    await initialize(sql);
  } catch (err) {
    await close();
    throw err;
  }
  return {
    sql,
    url: url.toString(),
    key: randomBytes(32).toString("base64"),
    close,
  };
}
