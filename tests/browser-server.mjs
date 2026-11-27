import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedDatabase } from "./database.mjs";

// Exercise Secure session cookies over HTTPS in both browser engines.
const dir = await mkdtemp(join(tmpdir(), "verinance-test-tls-"));
let tls;
try {
  const cert = join(dir, "cert.pem"),
    key = join(dir, "key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  tls = { cert: await readFile(cert), key: await readFile(key) };
} finally {
  await rm(dir, { recursive: true, force: true });
}

const testDb = await isolatedDatabase();
Object.assign(process.env, {
  NODE_ENV: "production",
  DATABASE_URL: testDb.url,
  ACCOUNT_KEY: testDb.key,
});
const { default: next } = await import("next");
const app = next({ dev: false, hostname: "127.0.0.1", port: 3319 });
try {
  await app.prepare();
  const server = createServer(tls, app.getRequestHandler());
  server.listen(3319, "127.0.0.1");
  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    server.close();
    server.closeAllConnections();
    try {
      await app.close();
    } finally {
      await testDb.close();
    }
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
} catch (err) {
  await testDb.close();
  throw err;
}
