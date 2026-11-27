import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { mkdir, access, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { migrate } from "./migrate.mjs";

const dir = resolve(".local/postgres");
const socket = resolve(".local/socket");
await mkdir(socket, { recursive: true, mode: 0o700 });
try {
  await access(".env.local");
} catch {
  const password = randomBytes(24).toString("hex");
  const key = randomBytes(32).toString("base64");
  await writeFile(
    ".env.local",
    "DATABASE_URL=postgresql://verinance:" +
      password +
      "@127.0.0.1:55432/verinance\nACCOUNT_KEY=" +
      key +
      "\n",
    { mode: 0o600, flag: "wx" },
  );
}
process.loadEnvFile(".env.local");
const url = new URL(process.env.DATABASE_URL);
if (
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/verinance" ||
  url.username !== "verinance"
)
  throw new Error(
    "db:local requires a local Verinance URL. Use db:migrate for an external database.",
  );
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: url.username,
  password: decodeURIComponent(url.password),
  port: Number(url.port),
  persistent: true,
  authMethod: "scram-sha-256",
  autoRehydrateSymlinks: true,
  postgresFlags: ["-h", "127.0.0.1", "-k", socket],
  onLog: () => {},
});
if (
  !(await access(dir + "/PG_VERSION").then(
    () => true,
    () => false,
  ))
)
  await pg.initialise();
await pg.start();
try {
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";
  const admin = postgres(maintenance.toString(), { max: 1 });
  try {
    if (
      !(await admin`SELECT 1 FROM pg_database WHERE datname='verinance'`).length
    )
      await admin`CREATE DATABASE verinance`;
  } finally {
    await admin.end();
  }
  const sql = postgres(url.toString(), { max: 1 });
  try {
    await migrate(sql);
  } finally {
    await sql.end();
  }
  console.log(
    "Local PostgreSQL is ready on " + url.host + ". Press Ctrl+C to stop.",
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, async () => {
      await pg.stop();
      process.exit(0);
    });
} catch (err) {
  await pg.stop();
  throw err;
}
