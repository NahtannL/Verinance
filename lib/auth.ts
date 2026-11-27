import {
  argon2,
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { db, type Tx } from "./db.ts";
import { fail, value } from "./validate.ts";

export const cookieName = "verinance_session";
export const sessionSeconds = 60 * 60 * 24 * 14;
type Profile = { name: string; email: string; username: string; phone: string };
function key(purpose: string) {
  const master = Buffer.from(process.env.ACCOUNT_KEY || "", "base64");
  if (master.length !== 32)
    throw new Error("ACCOUNT_KEY must be a 32-byte base64 key");
  return Buffer.from(hkdfSync("sha256", master, "verinance.v1", purpose, 32));
}
function lookup(field: string, identifier: string) {
  return createHmac("sha256", key("lookup." + field))
    .update(identifier.trim().toLowerCase())
    .digest();
}
function encrypt(profile: Profile, id: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key("profile"), iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(profile), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}
function decrypt(data: Buffer, id: string): Profile {
  const cipher = createDecipheriv(
    "aes-256-gcm",
    key("profile"),
    data.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString(
      "utf8",
    ),
  );
}
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    argon2(
      "argon2id",
      {
        message: password,
        nonce: salt,
        memory: 65536,
        passes: 3,
        parallelism: 1,
        tagLength: 32,
      },
      (err, result) => (err ? reject(err) : resolve(result)),
    ),
  );
}
const digest = (token: string) => createHash("sha256").update(token).digest();
async function issue(tx: Tx, owner: string) {
  const token = randomBytes(32).toString("base64url");
  await tx`INSERT INTO sessions VALUES (${digest(token)}, ${owner}, now() + interval '14 days')`;
  return token;
}
function validatedProfile(input: Record<string, unknown>) {
  const profile = {
    name: value(input.name, "full name"),
    email: value(input.email, "email", 254).toLowerCase(),
    username: value(input.username, "username", 40),
    phone: value(input.phone, "phone number", 32),
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))
    fail("Enter a valid email address.");
  if (!/^[a-z0-9_.-]{3,40}$/i.test(profile.username))
    fail(
      "Use 3–40 letters, numbers, periods, dashes or underscores for your username.",
    );
  if (
    !/^\+?[\d ().-]+$/.test(profile.phone) ||
    !/^\d{7,15}$/.test(profile.phone.replace(/\D/g, ""))
  )
    fail("Enter a valid phone number.");
  return profile;
}
async function passwordHash(password: unknown) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 256
  )
    fail("Use a password between 12 and 256 characters.");
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return [
    "$argon2id",
    "v=19",
    "m=65536,t=3,p=1",
    salt.toString("base64"),
    hash.toString("base64"),
  ].join("$");
}
export async function prepareAccount(input: Record<string, unknown>) {
  const profile = validatedProfile(input);
  const stored = await passwordHash(input.password);
  const id = randomUUID();
  return {
    id,
    profile: encrypt(profile, id),
    email_key: lookup("email", profile.email),
    username_key: lookup("username", profile.username),
    password_hash: stored,
  };
}
export async function register(input: Record<string, unknown>) {
  const account = await prepareAccount(input);
  return db().begin(async (tx) => {
    const rows =
      await tx`INSERT INTO accounts ${tx(account)} ON CONFLICT DO NOTHING RETURNING id`;
    if (!rows.length) fail("That email or username is already in use.", 409);
    return issue(tx, account.id);
  });
}
async function matchesPassword(password: string, hash?: string) {
  const [, , , , salt, stored] = String(hash || "").split("$");
  const actual = await derive(
    password,
    salt ? Buffer.from(salt, "base64") : Buffer.alloc(16),
  );
  return !!hash && timingSafeEqual(actual, Buffer.from(stored, "base64"));
}
export async function login(input: Record<string, unknown>) {
  const identifier = value(input.identifier, "email or username", 254);
  const password = input.password;
  if (typeof password !== "string" || !password.length || password.length > 256)
    fail("Enter your password.");
  const field = identifier.includes("@") ? "email" : "username";
  const index = lookup(field, identifier);
  const sql = db();
  const [attempt] =
    await sql`INSERT INTO login_attempts(key,attempts,since) VALUES (${index},1,now()) ON CONFLICT(key) DO UPDATE SET
    attempts = CASE WHEN login_attempts.since < now() - interval '15 minutes' THEN 1 ELSE login_attempts.attempts+1 END,
    since = CASE WHEN login_attempts.since < now() - interval '15 minutes' THEN now() ELSE login_attempts.since END RETURNING attempts`;
  if (attempt.attempts > 12)
    fail("Too many attempts. Try again in 15 minutes.", 429);
  const [account] =
    await sql`SELECT id,password_hash FROM accounts WHERE ${sql(field + "_key")} = ${index}`;
  if (!(await matchesPassword(password, account?.password_hash)))
    fail("Email, username, or password is incorrect.", 401);
  return sql.begin(async (tx) => {
    const [current] =
      await tx`SELECT password_hash,email_key,username_key FROM accounts WHERE id=${account.id} FOR SHARE`;
    if (
      !current ||
      current.password_hash !== account.password_hash ||
      !current[field + "_key"].equals(index)
    )
      fail("Email, username, or password is incorrect.", 401);
    await tx`DELETE FROM login_attempts WHERE key=${index}`;
    return issue(tx, account.id);
  });
}
export async function session(token?: string) {
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const [row] =
    await db()`SELECT a.id,a.profile FROM sessions s JOIN accounts a ON a.id=s.owner WHERE digest=${digest(token)} AND expires_at > now()`;
  return row
    ? { id: String(row.id), name: decrypt(row.profile, row.id).name }
    : null;
}
export async function logout(token?: string) {
  if (token) await db()`DELETE FROM sessions WHERE digest=${digest(token)}`;
}

export async function readProfile(owner: string) {
  const [account] = await db()`SELECT profile FROM accounts WHERE id=${owner}`;
  return {
    ...decrypt(account.profile, owner),
    revision: digest(account.profile.toString("base64")).toString("hex"),
  };
}
export async function updateProfile(
  owner: string,
  token: string,
  input: Record<string, unknown>,
) {
  const profile = validatedProfile(input);
  return db().begin(async (tx) => {
    const [row] =
      await tx`SELECT profile,password_hash FROM accounts WHERE id=${owner} FOR UPDATE`;
    if (
      !(
        await tx`SELECT 1 FROM sessions WHERE owner=${owner} AND digest=${digest(token)} AND expires_at>now()`
      ).length
    )
      fail("Sign in again.", 401);
    if (
      input.revision !== digest(row.profile.toString("base64")).toString("hex")
    )
      fail(
        "Account details changed. Reopen Settings to edit the latest version.",
        409,
      );
    const old = decrypt(row.profile, owner);
    const sensitive =
      old.email !== profile.email ||
      old.username !== profile.username ||
      !!input.newPassword;
    if (
      sensitive &&
      (typeof input.currentPassword !== "string" ||
        input.currentPassword.length > 256 ||
        !(await matchesPassword(input.currentPassword, row.password_hash)))
    )
      fail("Enter your current password to change login details.", 403);
    const hash = input.newPassword
      ? await passwordHash(input.newPassword)
      : row.password_hash;
    const encrypted = encrypt(profile, owner);
    await tx`UPDATE accounts SET profile=${encrypted},username_key=${lookup("username", profile.username)},email_key=${lookup("email", profile.email)},password_hash=${hash} WHERE id=${owner}`;
    if (sensitive)
      await tx`DELETE FROM sessions WHERE owner=${owner} AND digest<>${digest(token)}`;
    return {
      ...profile,
      revision: digest(encrypted.toString("base64")).toString("hex"),
    };
  });
}
