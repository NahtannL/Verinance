import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isolatedDatabase } from "./database.mjs";
import { migrate } from "../scripts/migrate.mjs";
import { db } from "../lib/db.ts";
import { register, login, logout, session } from "../lib/auth.ts";
import { mutate } from "../lib/operations.ts";
import { workspace } from "../lib/read.ts";
import { stock, totals, months } from "../lib/model.ts";

let testDb, owner, other, token;
const account = {
  name: "Morgan Finch",
  email: "morgan@example.test",
  username: "mfinch",
  phone: "+1 415 555 0199",
  password: "private correct passphrase",
};
const nextUPC = () =>
  String(Math.floor(Math.random() * 1e12)).padStart(12, "0");
const item = (product, quantity, price) => ({ product, quantity, price });
const add = (action, fields = {}) => mutate(owner, { action, ...fields });
before(async () => {
  testDb = await isolatedDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.ACCOUNT_KEY = testDb.key;
  token = await register(account);
  owner = (await session(token)).id;
  const t = await register({
    ...account,
    email: "alex@example.test",
    username: "alexsecond",
  });
  other = (await session(t)).id;
});
after(async () => {
  await db().end();
  await testDb?.close();
});
async function setup() {
  const product = await add("product", {
    name: "Test widget",
    upc: nextUPC(),
    price: 1500,
  });
  const supplier = await add("supplier", {
    name: "Test Wholesale",
    website: "https://example.test",
    category: "Wholesale",
  });
  const card = await add("finance", {
    kind: "card",
    name: "Rewards card",
    balance: 0,
  });
  const buy = (quantity, price, extra = {}) =>
    add("purchase", {
      status: "Received",
      supplier,
      card,
      day: "2026-01-01",
      reference: randomUUID(),
      requestId: randomUUID(),
      items: [item(product, quantity, price)],
      ...extra,
    });
  const sell = (quantity, extra = {}) =>
    add("sale", {
      day: "2026-03-01",
      payment: "Pending",
      customerName: "Customer",
      customerWebsite: "",
      requestId: randomUUID(),
      items: [item(product, quantity, 1500)],
      ...extra,
    });
  return { product, supplier, card, buy, sell };
}
test("migrations are repeatable and fresh accounts start empty", async () => {
  await migrate(testDb.sql);
  const [row] =
    await testDb.sql`SELECT count(*)::int AS n FROM schema_migrations`;
  assert.equal(row.n, 12);
  assert.deepEqual(totals(await workspace(other)), {
    revenue: 0,
    profit: 0,
    cashback: 0,
    purchases: 0,
    sales: 0,
    units: 0,
  });
});
test("account fields use authenticated encryption, session digests, and salted Argon2id", async () => {
  const rows =
    await testDb.sql`SELECT profile,password_hash,email_key,username_key FROM accounts`;
  for (const r of rows) {
    for (const field of Object.values(account))
      assert.equal(r.profile.includes(Buffer.from(field)), false);
    assert.match(r.password_hash, /^\$argon2id\$v=19\$/);
    assert.equal(r.email_key.length, 32);
    assert.equal(r.username_key.length, 32);
  }
  assert.notDeepEqual(rows[0].profile, rows[1].profile);
  assert.notEqual(rows[0].password_hash, rows[1].password_hash);
  assert.equal((await session(token)).name, account.name);
  const [s] =
    await testDb.sql`SELECT digest FROM sessions WHERE owner=${owner}`;
  assert.equal(s.digest.length, 32);
  assert.notEqual(s.digest.toString(), token);
});
test("case-insensitive login, duplicate identifiers, invalid credentials, expiry, logout", async () => {
  await assert.rejects(
    register({
      ...account,
      username: "different",
      email: account.email.toUpperCase(),
    }),
    /already in use/,
  );
  await assert.rejects(
    register({ ...account, email: "new@example.test", username: "MFINCH" }),
    /already in use/,
  );
  await assert.rejects(
    login({ identifier: account.email, password: "incorrect" }),
    /incorrect/,
  );
  const byEmail = await login({
    identifier: account.email.toUpperCase(),
    password: account.password,
  });
  assert.equal((await session(byEmail)).id, owner);
  await logout(byEmail);
  assert.equal(await session(byEmail), null);
  const byName = await login({
    identifier: "MFINCH",
    password: account.password,
  });
  await testDb.sql`UPDATE sessions SET expires_at=now()-interval '1s' WHERE owner=${owner}`;
  assert.equal(await session(byName), null);
});
test("cheapest stock first gives $19 gross profit and three $10 units remaining", async () => {
  const { product, buy, sell } = await setup();
  const prior = totals(await workspace(owner));
  const expensive = await buy(4, 1000);
  const cheap = await buy(2, 800, { day: "2026-02-01" });
  const id = await sell(3);
  await add("price", { id: product, price: 9999 });
  const w = await workspace(owner),
    sale = w.orders.find((o) => o.id === id);
  assert.equal(sale.total, 4500);
  assert.equal(sale.cost, 2600);
  assert.equal(sale.items[0].price, 1500);
  assert.deepEqual(
    sale.items[0].allocations.map((a) => [a.quantity, a.price]),
    [
      [2, 800],
      [1, 1000],
    ],
  );
  assert.equal(w.orders.find((o) => o.id === expensive).items[0].remaining, 3);
  assert.equal(w.orders.find((o) => o.id === cheap).items[0].remaining, 0);
  assert.equal(stock(w)[product], 3);
  const now = totals(w);
  assert.equal(now.profit - prior.profit, 1900);
  assert.equal(now.revenue - prior.revenue, 4500);
  const chart = months(w, 2026);
  assert.equal(chart.length, 12);
  assert.deepEqual(chart[2], { revenue: 4500, profit: 1900 });
  assert.deepEqual(
    w.prices.filter((p) => p.product === product).map((p) => p.price),
    [9999, 1500],
  );
});
test("equal-cost lots use oldest receipt date, then receipt sequence", async () => {
  const { buy, sell } = await setup();
  const newer = await buy(1, 500, { day: "2026-02-02" });
  const older = await buy(1, 500);
  const tied = await buy(1, 500);
  await sell(1);
  const w = await workspace(owner);
  assert.equal(w.orders.find((o) => o.id === older).items[0].remaining, 0);
  for (const id of [newer, tied])
    assert.equal(w.orders.find((o) => o.id === id).items[0].remaining, 1);
});
test("simultaneous orders for one unit produce exactly one committed sale", async () => {
  const { buy, sell, product } = await setup();
  await buy(1, 800);
  const before = await workspace(owner);
  const results = await Promise.allSettled([sell(1), sell(1)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.find((x) => x.status === "rejected").reason.status, 409);
  const after = await workspace(owner);
  assert.equal(stock(after)[product], 0);
  assert.equal(after.orders.length, before.orders.length + 1);
  assert.equal(after.customers.length, before.customers.length + 1);
});
test("a failed later order line rolls back earlier allocations and the new customer", async () => {
  const { buy, sell, product } = await setup();
  const p2 = await add("product", {
    name: "Unstocked item",
    upc: nextUPC(),
    price: 500,
  });
  await buy(2, 700);
  const w = await workspace(owner);
  await assert.rejects(
    sell(2, { items: [item(product, 2, 1000), item(p2, 1, 500)] }),
    /insufficient/,
  );
  const after = await workspace(owner);
  assert.equal(after.orders.length, w.orders.length);
  assert.equal(after.customers.length, w.customers.length);
  assert.equal(stock(after)[product], 2);
});
test("sale date eligibility, invalid inputs, and duplicate lines are checked", async () => {
  const { product, buy, sell } = await setup();
  await buy(3, 500, { day: "2026-04-20" });
  await assert.rejects(sell(1), /insufficient/);
  await assert.rejects(sell(0), /quantity/);
  await assert.rejects(buy(1, -10), /unit price/);
  await assert.rejects(sell(1, { day: "2026-02-31" }), /date/);
  await assert.rejects(
    buy(1, 1, { items: [item(product, 1, 50), item(product, 2, 100)] }),
    /Combine/,
  );
});
test("order retries are idempotent for both order types", async () => {
  const { product, buy, sell } = await setup();
  const requestId = randomUUID();
  const purchases = await Promise.all([
    buy(5, 700, { requestId }),
    buy(5, 700, { requestId }),
  ]);
  assert.equal(purchases[0], purchases[1]);
  const key = randomUUID();
  const ids = await Promise.all([
    sell(2, { requestId: key }),
    sell(2, { requestId: key }),
  ]);
  assert.equal(ids[0], ids[1]);
  assert.equal(stock(await workspace(owner))[product], 3);
});
test("cashback is rounded per order, card-specific, and historically fixed", async () => {
  const { product, supplier, card, buy } = await setup();
  const otherCard = await add("finance", {
    kind: "card",
    name: "Second card",
    balance: 0,
  });
  await add("reward", { supplier, card, rate: 250 });
  await add("reward", { supplier, card: otherCard, rate: 100 });
  const before = totals(await workspace(owner));
  const id = await buy(1, 6020);
  const second = await buy(2, 5000, { card: otherCard });
  await add("reward", { supplier, card, rate: 500 });
  await add("price", { id: product, price: 8000 });
  const w = await workspace(owner);
  assert.equal(w.orders.find((o) => o.id === id).cashback, 151);
  assert.equal(w.orders.find((o) => o.id === id).rate, 250);
  assert.equal(w.orders.find((o) => o.id === second).cashback, 100);
  assert.equal(totals(w).cashback - before.cashback, 251);
  assert.equal(totals(w).profit, before.profit);
});
test("a second account cannot select, read, or change another account’s records", async () => {
  const { product, supplier, card, buy, sell } = await setup();
  await buy(2, 500);
  const sale = await sell(1);
  for (const input of [
    { action: "price", id: product, price: 1 },
    {
      action: "finance",
      id: card,
      kind: "card",
      name: "Foreign",
      balance: 100,
    },
    { action: "reward", supplier, card, rate: 500 },
    { action: "payment", id: sale, payment: "Pending" },
    {
      action: "sale",
      items: [item(product, 1, 200)],
      day: "2026-02-01",
      requestId: randomUUID(),
    },
  ])
    await assert.rejects(mutate(other, input));
  assert.equal((await workspace(other)).orders.length, 0);
  assert.equal(stock(await workspace(owner))[product], 1);
});
test("financial balances retain cents, payment changes preserve recognized revenue, losses chart correctly", async () => {
  for (const kind of ["bank", "payout", "card"]) {
    const id = await add("finance", {
      kind,
      name: "Manual balance",
      ...(kind === "payout" ? { customerName: "Taylor" } : {}),
      balance: 12345,
    });
    await add("finance", { id, kind, name: "Updated", balance: -150 });
    assert.equal(
      (await workspace(owner)).finances.find((f) => f.id === id).balance,
      -150,
    );
  }
  const { buy, sell, product } = await setup();
  await buy(1, 1200);
  const id = await sell(1, {
    day: "2027-01-15",
    payment: "Pending",
    items: [item(product, 1, 1000)],
  });
  await assert.rejects(add("payment", { id, payment: "Paid" }));
  const customer = (await workspace(owner)).orders.find(
    (o) => o.id === id,
  ).party;
  await add("finance", {
    kind: "payout",
    name: "Paid settlement",
    bankId: await add("finance", {
      kind: "bank",
      name: "Deposits",
      balance: 0,
    }),
    customer,
    saleIds: [id],
    completedOn: "2027-01-16",
  });
  const w = await workspace(owner);
  assert.deepEqual(months(w, 2027)[0], { revenue: 1000, profit: -200 });
  assert.equal(w.orders.find((o) => o.id === id).payment, "Paid");
});
test("invoice bytes and owner are stored atomically with the purchase", async () => {
  const { buy } = await setup();
  const before = await workspace(owner);
  await assert.rejects(
    buy(2, 100, {
      invoice: {
        name: "bad.pdf",
        data: Buffer.from("not a PDF").toString("base64"),
      },
    }),
    /Choose a PDF/,
  );
  assert.equal((await workspace(owner)).orders.length, before.orders.length);
  const content = Buffer.from("%PDF-1.4 invoice fixture");
  const id = await buy(1, 200, {
    invoice: { name: "receipt.pdf", data: content.toString("base64") },
  });
  const [f] =
    await testDb.sql`SELECT * FROM invoices WHERE owner=${owner} AND purchase=${id}`;
  assert.deepEqual(f.content, content);
  assert.equal(f.mime, "application/pdf");
});
test("retired category rates cannot be selected or applied to new orders", async () => {
  const { supplier, card, buy } = await setup();
  await testDb.sql`UPDATE suppliers SET category='Wholesale' WHERE id=${supplier}`;
  await testDb.sql`INSERT INTO category_rewards(owner,category,card,rate) VALUES(${owner},'wholesale',${card},750)`;
  await assert.rejects(
    add("reward", { supplier, card, scope: "category", rate: 100 }),
    /valid option/,
  );
  await add("reward", { card, scope: "default", rate: 125 });
  const sale = await buy(2, 1000);
  const w = await workspace(owner);
  assert.equal(w.orders.find((o) => o.id === sale).cashback, 25);
  assert.equal("categoryRewards" in w, false);
  assert.equal("category" in w.suppliers.find((s) => s.id === supplier), false);
});
test("card default, merchant, and strict total threshold use the best qualifying rate once", async () => {
  const { card, supplier, buy } = await setup();
  const otherSupplier = await add("supplier", {
    name: "Another merchant",
    category: "Retail",
    website: "",
  });
  const rule = (scope, rate, extra = {}) =>
    add("reward", { card, supplier, scope, rate, ...extra });
  await rule("default", 100);
  await rule("supplier", 200);
  await rule("threshold", 200, { thresholdCents: 500000 });
  const cases = [
    [otherSupplier, 499999, 100, 5000],
    [otherSupplier, 500000, 100, 5000],
    [otherSupplier, 500001, 200, 10000],
    [supplier, 499999, 200, 10000],
    [supplier, 600000, 200, 12000],
  ];
  const before = totals(await workspace(owner)).cashback;
  for (const [merchant, cents, rate, expected] of cases) {
    const id = await buy(1, cents, { supplier: merchant });
    const o = (await workspace(owner)).orders.find((o) => o.id === id);
    assert.equal(o.rate, rate);
    assert.equal(o.cashback, expected);
  }
  await rule("supplier", 400);
  const saved = await buy(1, 600000);
  let w = await workspace(owner);
  assert.equal(w.orders.find((o) => o.id === saved).cashback, 24000);
  const original = totals(w).cashback;
  assert.equal(original - before, 66000);
  await rule("inherit", 0);
  await rule("remove-threshold", 0);
  w = await workspace(owner);
  assert.equal(totals(w).cashback, original);
  const after = await buy(1, 600000);
  assert.equal(
    (await workspace(owner)).orders.find((o) => o.id === after).cashback,
    6000,
  );
});
test("card policies preserve explicit zeroes and enforce ownership, limits, and card-default fallback", async () => {
  const { card, supplier, buy } = await setup();
  for (const scope of [
    "default",
    "threshold",
    "remove-threshold",
    "remove-category",
    "inherit",
  ])
    await assert.rejects(
      mutate(other, {
        action: "reward",
        card,
        supplier,
        scope,
        rate: 200,
        thresholdCents: 50,
      }),
    );
  for (const invalid of [
    { scope: "default", rate: 10001 },
    { scope: "threshold", rate: 200, thresholdCents: -1 },
    { scope: "threshold", rate: 200, thresholdCents: 0.99 },
  ])
    await assert.rejects(add("reward", { card, supplier, ...invalid }));
  const set = (scope, rate) => add("reward", { card, supplier, scope, rate });
  await set("default", 100);
  await set("supplier", 0);
  const zero = await buy(1, 10000);
  await set("inherit", 0);
  const base = await buy(1, 10000);
  const w = await workspace(owner);
  assert.deepEqual(
    [zero, base].map((id) => w.orders.find((o) => o.id === id).cashback),
    [0, 100],
  );
});

test("payouts derive totals from purchaser orders, support manual amounts and roll back invalid changes", async () => {
  const { buy, sell } = await setup();
  await buy(10, 800);
  const one = await sell(1);
  const customer = (await workspace(owner)).orders.find(
    (o) => o.id === one,
  ).party;
  const two = await sell(2, { customer }),
    wrong = await sell(3);
  const input = { kind: "payout", name: "April settlement", customer };
  const payout = await add("finance", { ...input, saleIds: [], balance: 987 });
  const get = async () =>
    (await workspace(owner)).finances.find((f) => f.id === payout);
  assert.equal((await get()).balance, 987);
  await add("finance", {
    ...input,
    id: payout,
    saleIds: [one, two],
    balance: 1,
  });
  assert.equal((await get()).balance, 4500);
  assert.equal((await get()).payoutCustomer, customer);
  for (const saleIds of [[one, wrong], [one, one], [randomUUID()]]) {
    await assert.rejects(add("finance", { ...input, id: payout, saleIds }));
    assert.deepEqual((await get()).saleIds.sort(), [one, two].sort());
  }
  await assert.rejects(
    mutate(other, { action: "finance", ...input, saleIds: [one] }),
  );
  await assert.rejects(
    mutate(other, {
      action: "finance",
      ...input,
      id: payout,
      saleIds: [],
      balance: 5,
    }),
  );
  await assert.rejects(
    add("finance", {
      kind: "payout",
      name: "Missing purchaser",
      balance: 10,
      saleIds: [],
    }),
  );
  await add("finance", { ...input, id: payout, saleIds: [two] });
  assert.equal((await get()).balance, 3000);
  await add("finance", { ...input, id: payout, saleIds: [], balance: 2222 });
  assert.equal((await get()).balance, 2222);
  assert.deepEqual((await get()).saleIds, []);
  const manual = await add("finance", {
    kind: "payout",
    name: "Manual",
    customerName: "Manual purchaser",
    saleIds: [],
    balance: 1234,
  });
  const w = await workspace(owner),
    f = w.finances.find((f) => f.id === manual);
  assert.equal(
    w.customers.find((c) => c.id === f.payoutCustomer).name,
    "Manual purchaser",
  );
});

test("migration keeps existing manual payout amounts and booked cashback", async () => {
  const { readFile } = await import("node:fs/promises");
  const legacy = await isolatedDatabase(async (sql) => {
    await sql`CREATE TABLE schema_migrations(version integer PRIMARY KEY)`;
    for (const [i, file] of [
      "001_initial.sql",
      "002_merchant_rates.sql",
      "003_card_cashback.sql",
    ].entries()) {
      await sql.unsafe(
        await readFile(new URL("../db/" + file, import.meta.url), "utf8"),
      );
      await sql`INSERT INTO schema_migrations VALUES(${i + 1})`;
    }
  });
  const sql = legacy.sql;
  try {
    const [user] =
      await sql`INSERT INTO accounts(profile,email_key,username_key,password_hash) VALUES('p','e','u','fixture') RETURNING id`;
    const o = user.id;
    await sql`INSERT INTO finances(owner,kind,name,balance) VALUES(${o},'payout','Legacy payout',12345)`;
    const [card] =
      await sql`INSERT INTO finances(owner,kind,name,balance) VALUES(${o},'card','Card',0) RETURNING id`;
    const [s] =
      await sql`INSERT INTO suppliers(owner,name,website,category) VALUES(${o},'Supplier','','Old category') RETURNING id`;
    const [legacyOrder] =
      await sql`INSERT INTO purchases(owner,supplier,card,reference,day,total,rate,cashback,request_id)
      VALUES(${o},${s.id},${card.id},'Legacy',current_date,10000,425,425,${randomUUID()}) RETURNING id`;
    const [product] =
      await sql`INSERT INTO products(owner,name,upc,price) VALUES(${o},'Adapter','11111111',1500) RETURNING id`;
    const [lot] =
      await sql`INSERT INTO lots(owner,purchase,product,quantity,remaining,cost) VALUES(${o},${legacyOrder.id},${product.id},10,7,1000) RETURNING id`;
    await migrate(sql);
    await migrate(sql);
    const [payout] =
      await sql`SELECT balance,payout_customer FROM finances WHERE kind='payout'`;
    assert.equal(Number(payout.balance), 12345);
    assert.equal(payout.payout_customer, null);
    const [order] = await sql`SELECT rate,cashback,status FROM purchases`;
    assert.equal(order.status, "Received");
    assert.equal(
      (await sql`SELECT remaining FROM lots WHERE id=${lot.id}`)[0].remaining,
      7,
    );
    assert.equal(order.rate, 425);
    assert.equal(Number(order.cashback), 425);
    await sql`INSERT INTO suppliers(owner,name,website) VALUES(${o},'New','')`;
  } finally {
    await legacy.close();
  }
});

test("receiving, retrying and editing an order reconciles stock, cashback, cost and linked payouts", async () => {
  const { product, supplier, card, buy, sell } = await setup();
  const customer = await add("purchaser", {
    name: "West Studio",
    website: "https://west.example",
  });
  await add("reward", { card, supplier, rate: 400 });
  const id = await buy(5, 1000, {
    status: undefined,
    reference: "Receive once",
  });
  const read = async (id) =>
    (await workspace(owner)).orders.find((o) => o.id === id);
  const ordered = await read(id);
  assert.equal(ordered.payment, "Ordered");
  assert.equal(ordered.cashback, 200);
  assert.equal(ordered.items[0].remaining, 0);
  await assert.rejects(sell(1, { customer }), /insufficient/);
  const receive = {
    id,
    version: 1,
    status: "Received",
    reference: ordered.reference,
    requestId: randomUUID(),
  };
  await buy(5, 1000, receive);
  await buy(5, 1000, receive);
  assert.equal((await read(id)).items[0].remaining, 5);
  assert.equal((await read(id)).cashback, 200);
  const sale = await sell(3, { customer, payment: undefined });
  assert.equal((await read(sale)).payment, "Pending");
  const payout = await add("finance", {
    kind: "payout",
    name: "Batch",
    customer,
    saleIds: [sale],
  });
  await assert.rejects(
    buy(2, 1000, { ...receive, version: 2, requestId: randomUUID() }),
    /existing purchaser orders/,
  );
  await assert.rejects(
    buy(5, 1000, {
      ...receive,
      status: "Ordered",
      version: 2,
      requestId: randomUUID(),
    }),
    /existing purchaser orders/,
  );
  assert.equal((await read(id)).version, 2);
  const cheap = await buy(1, 500);
  await sell(3, {
    id: sale,
    version: 1,
    customer,
    payment: "Pending",
    items: [item(product, 3, 1700)],
  });
  assert.equal((await read(sale)).cost, 3000);
  assert.equal((await read(cheap)).items[0].remaining, 1);
  assert.equal(
    (await workspace(owner)).finances.find((f) => f.id === payout).balance,
    5100,
  );
  await assert.rejects(
    sell(200, { id: sale, version: 2, customer }),
    /insufficient/,
  );
  assert.equal((await read(id)).items[0].remaining, 2);
  await sell(2, { id: sale, version: 2, customer });
  assert.equal((await read(sale)).cost, 1500);
  assert.equal((await read(cheap)).items[0].remaining, 0);
  await buy(5, 1200, { ...receive, version: 2, requestId: randomUUID() });
  assert.equal((await read(sale)).cost, 1700);
  await assert.rejects(
    buy(5, 1000, { ...receive, version: 2, requestId: randomUUID() }),
    /latest version/,
  );
  await add("purchaser", {
    id: customer,
    name: "West Supply",
    website: "https://new.example",
  });
  assert.equal((await read(sale)).party, customer);
  await assert.rejects(
    mutate(other, { action: "purchaser", id: customer, name: "X" }),
    /unavailable/,
  );
});

const previewDelete = (kind, id) => add("delete-preview", { kind, id });
async function remove(kind, id, acceptShortages = false) {
  const { token } = await previewDelete(kind, id);
  return add("delete", { kind, id, token, acceptShortages });
}
test("deleting cards preserves recorded cashback, separates former cards and repairs selected orders atomically", async () => {
  const { card, buy, supplier } = await setup();
  await add("reward", { card, supplier, rate: 400 });
  const one = await buy(2, 500, { status: "Ordered" }),
    two = await buy(1, 500);
  const replacement = await add("finance", {
    kind: "card",
    name: "Replacement",
    balance: 0,
  });
  await add("reward", { card: replacement, supplier, rate: 200 });
  const read = async (id) =>
    (await workspace(owner)).orders.find((o) => o.id === id);
  await add("status", { id: one, version: 1, status: "Received" });
  assert.equal((await read(one)).cashback, 40);
  const { token } = await previewDelete("card", card);
  assert.equal((await read(one)).card, card);
  await add("delete", { kind: "card", id: card, token });
  assert.equal((await read(one)).cashback, 40);
  assert.equal((await read(two)).formerCard, card);
  await assert.rejects(
    add("repair-card", {
      formerCard: card,
      card: replacement,
      orders: [one, randomUUID()],
    }),
  );
  assert.equal((await read(one)).card, "");
  await add("repair-card", {
    formerCard: card,
    card: replacement,
    orders: [one, two],
  });
  assert.equal((await read(one)).cashback, 20);
  assert.equal((await read(two)).card, replacement);
  await assert.rejects(
    mutate(other, { action: "delete-preview", kind: "card", id: replacement }),
  );
  const bank = await add("finance", {
    kind: "bank",
    name: "Bank",
    balance: 100,
  });
  await remove("bank", bank);
  assert.ok(!(await workspace(owner)).finances.some((f) => f.id === bank));
});
test("deleting sales holds an overridden payout until each deduction is approved, and deleting a completed payout resets payments", async () => {
  const { buy, sell, product } = await setup();
  await buy(10, 100);
  const customer = await add("purchaser", { name: "Example buyer" });
  const ids = [];
  for (let n = 0; n < 3; n++)
    ids.push(await sell(1, { customer, items: [item(product, 1, 10000)] }));
  const input = {
    kind: "payout",
    name: "Settlement",
    customer,
    saleIds: ids,
    override: 47500,
  };
  const payout = await add("finance", input);
  await assert.rejects(
    add("finance", { ...input, name: "Duplicate" }),
    /another payout/,
  );
  await add("finance", {
    ...input,
    id: payout,
    bankId: await add("finance", {
      kind: "bank",
      name: "Settlement bank",
      balance: 0,
    }),
    completedOn: "2026-03-15",
  });
  const read = () => workspace(owner);
  const f = (w) => w.finances.find((f) => f.id === payout);
  let w = await read();
  assert.equal(f(w).balance, 47500);
  assert.equal(w.orders.find((o) => o.id === ids[0]).payment, "Paid");
  await remove("sale", ids[0]);
  await remove("sale", ids[1]);
  w = await read();
  assert.equal(stock(w)[product], 9);
  assert.equal(f(w).balance, 47500);
  const issues = w.adjustments.filter((a) => a.payout === payout);
  assert.equal(issues.length, 2);
  await add("repair-payout", {
    id: issues[0].id,
    previous: 47500,
    total: 37500,
  });
  await assert.rejects(
    add("repair-payout", { id: issues[1].id, previous: 47500, total: 36000 }),
  );
  await add("repair-payout", {
    id: issues[1].id,
    previous: 37500,
    total: 28000,
  });
  assert.equal(f(await read()).balance, 28000);
  await remove("payout", payout);
  assert.equal(
    (await read()).orders.find((o) => o.id === ids[2]).payment,
    "Pending",
  );
});
test("deleting a supplier reallocates sold units by cost and date, and requires approval for any shortage", async () => {
  const { product, buy, sell } = await setup();
  const deletedSupplier = await add("supplier", { name: "Outgoing merchant" });
  await buy(4, 100, { supplier: deletedSupplier });
  await buy(1, 300);
  await buy(1, 200);
  await buy(10, 50, { day: "2026-04-01" });
  const sale = await sell(3);
  const get = async () =>
    (await workspace(owner)).orders.find((o) => o.id === sale);
  const preview = await previewDelete("supplier", deletedSupplier);
  assert.equal(preview.shortages.length, 1);
  assert.equal((await get()).cost, 300);
  await assert.rejects(
    add("delete", {
      kind: "supplier",
      id: deletedSupplier,
      token: preview.token,
    }),
    /reductions/,
  );
  await remove("supplier", deletedSupplier, true);
  const order = await get();
  assert.equal(order.items[0].quantity, 2);
  assert.equal(order.cost, 500);
  assert.equal(order.total, 3000);
  assert.equal(stock(await workspace(owner))[product], 10);
});
test("product and purchaser deletions reconcile mixed and empty orders and preserve purchaser names on payouts", async () => {
  const { product, buy, sell, supplier, card } = await setup();
  const extra = await add("product", {
    name: "Other",
    upc: nextUPC(),
    price: 400,
  });
  await add("reward", { card, supplier, rate: 500 });
  const po = await buy(1, 300, {
    items: [item(product, 2, 100), item(extra, 2, 300)],
  });
  const only = await buy(1, 200);
  const customer = await add("purchaser", { name: "Remember this buyer" });
  const sale = await sell(1, {
    customer,
    items: [item(product, 1, 150), item(extra, 1, 400)],
  });
  const payout = await add("finance", {
    kind: "payout",
    customer,
    name: "Linked",
    saleIds: [sale],
  });
  await remove("product", product);
  let w = await workspace(owner);
  let purchase = w.orders.find((o) => o.id === po);
  assert.equal(purchase.total, 600);
  assert.equal(purchase.cashback, 30);
  assert.equal(purchase.items.length, 1);
  assert.ok(!w.orders.some((o) => o.id === only));
  assert.equal(w.orders.find((o) => o.id === sale).total, 400);
  assert.equal(w.finances.find((f) => f.id === payout).balance, 550);
  const issue = w.adjustments.find((a) => a.payout === payout);
  await add("repair-payout", { id: issue.id, previous: 550, total: 400 });
  await remove("purchaser", customer);
  w = await workspace(owner);
  const f = w.finances.find((f) => f.id === payout);
  assert.equal(f.purchaserSnapshot, "Remember this buyer");
  assert.equal(f.balance, 400);
  assert.ok(!w.orders.some((o) => o.id === sale));
  assert.equal(stock(w)[extra], 2);
  await remove("purchase", po);
  assert.equal(stock(await workspace(owner))[extra] ?? 0, 0);
});

test("upgrade restores Ordered cashback and preserves historical payment and duplicate payout links for explicit review", async () => {
  const { readFile } = await import("node:fs/promises");
  const { repair } = await import("../lib/recovery.ts");
  const legacy = await isolatedDatabase(async (sql) => {
    await sql`CREATE TABLE schema_migrations(version integer PRIMARY KEY)`;
    for (const [i, file] of [
      "001_initial.sql",
      "002_merchant_rates.sql",
      "003_card_cashback.sql",
      "004_payout_orders.sql",
      "005_order_workflow.sql",
    ].entries()) {
      await sql.unsafe(
        await readFile(new URL("../db/" + file, import.meta.url), "utf8"),
      );
      await sql`INSERT INTO schema_migrations VALUES(${i + 1})`;
    }
  });
  const sql = legacy.sql;
  try {
    const [acct] =
      await sql`INSERT INTO accounts(profile,email_key,username_key,password_hash) VALUES('p','e','u','fixture') RETURNING id`;
    const owner = acct.id;
    const [merchant] =
      await sql`INSERT INTO suppliers(owner,name,website) VALUES(${owner},'Legacy merchant','') RETURNING id`;
    const [card] =
      await sql`INSERT INTO finances(owner,kind,name,balance) VALUES(${owner},'card','Legacy card',0) RETURNING id`;
    await sql`INSERT INTO purchases(owner,supplier,card,reference,day,total,rate,cashback,request_id) VALUES(${owner},${merchant.id},${card.id},'PO-legacy',current_date,5000,250,0,${randomUUID()})`;
    const [c] =
      await sql`INSERT INTO customers(owner,name,website) VALUES(${owner},'Historic purchaser','') RETURNING id`;
    const [s] =
      await sql`INSERT INTO sales(owner,customer,day,payment,total,cost,request_id) VALUES(${owner},${c.id},current_date,'Partial',1200,700,${randomUUID()}) RETURNING id`;
    const links = [];
    for (const label of ["One", "Two"]) {
      const [p] =
        await sql`INSERT INTO finances(owner,kind,name,payout_customer,balance) VALUES(${owner},'payout',${label},${c.id},0) RETURNING id`;
      links.push(p.id);
      await sql`INSERT INTO payout_orders VALUES(${owner},${p.id},${c.id},${s.id})`;
    }
    await migrate(sql);
    await migrate(sql);
    assert.equal(
      Number((await sql`SELECT cashback FROM purchases`)[0].cashback),
      125,
    );
    assert.deepEqual(
      { ...(await sql`SELECT payment,legacy_payment FROM sales`)[0] },
      { payment: "Pending", legacy_payment: "Partial" },
    );
    assert.equal((await sql`SELECT * FROM payout_orders`).length, 2);
    const fix = (input) => sql.begin((tx) => repair(tx, owner, input));
    await fix({ action: "repair-duplicate", id: s.id, payout: links[0] });
    assert.equal(
      (await sql`SELECT payout FROM payout_orders`)[0].payout,
      links[0],
    );
    const [issue] = await sql`SELECT id,payout FROM payout_adjustments`;
    assert.equal(issue.payout, links[1]);
    await fix({
      action: "repair-payout",
      id: issue.id,
      previous: 1200,
      total: 0,
    });
    await fix({ action: "repair-payment", id: s.id });
    assert.equal(
      (await sql`SELECT legacy_payment FROM sales`)[0].legacy_payment,
      null,
    );
    assert.equal((await sql`SELECT * FROM payout_adjustments`).length, 0);
  } finally {
    await legacy.close();
  }
});

test("an imported purchase retains its tax, gift card payment and booked reward when edited", async () => {
  const { product, supplier, card, buy, sell } = await setup();
  const id = await buy(3, 1000);
  await testDb.sql`UPDATE purchases SET tax=150,gift_card=500,total=2650,rate=200,cashback=54 WHERE id=${id}`;
  const original = (await workspace(owner)).orders.find((o) => o.id === id);
  const edit = (version, quantity) =>
    add("purchase", {
      id,
      version,
      reference: original.reference,
      day: original.day,
      supplier,
      card,
      requestId: randomUUID(),
      items: [item(product, quantity, 1000)],
    });
  await edit(original.version, 3);
  const saved = (await workspace(owner)).orders.find((o) => o.id === id);
  assert.deepEqual(
    [saved.tax, saved.giftCard, saved.total, saved.cashback],
    [150, 500, 2650, 54],
  );
  const sale = await sell(1);
  assert.equal(
    (await workspace(owner)).orders.find((o) => o.id === sale).cost,
    1000,
  );
  await edit(saved.version, 2);
  assert.equal(
    (await workspace(owner)).orders.find((o) => o.id === id).total,
    1650,
  );
});

test("losses are atomic, retryable, date-bound and separately costed", async () => {
  const { product, buy, sell } = await setup();
  const purchase = await buy(2, 1100);
  const fields = {
    product,
    purchase,
    quantity: 1,
    day: "2026-02-01",
    note: "Damaged carton",
    requestId: randomUUID(),
  };
  await assert.rejects(add("loss", { ...fields, day: "2025-12-31" }), /date/);
  await assert.rejects(
    mutate(other, { action: "loss", ...fields }),
    /remaining/,
  );
  const id = await add("loss", fields);
  assert.equal(await add("loss", fields), id);
  const w = await workspace(owner);
  assert.equal(w.losses.find((l) => l.id === id).unitCost, 1100);
  assert.equal(stock(w)[product], 1);
  const race = await Promise.allSettled([
    sell(1),
    add("loss", { ...fields, requestId: randomUUID() }),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(stock(await workspace(owner))[product], 0);
});
test("Pacific business dates cross midnight and both daylight-saving transitions", async () => {
  const { today, pacificZone } = await import("../lib/model.ts");
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: pacificZone,
    hour: "numeric",
    timeZoneName: "short",
  });
  for (const [instant, day, hour] of [
    ["2026-01-01T07:59Z", "2025-12-31", "11 PM PST"],
    ["2026-01-01T08:00Z", "2026-01-01", "12 AM PST"],
    ["2026-03-08T09:59Z", "2026-03-08", "1 AM PST"],
    ["2026-03-08T10:00Z", "2026-03-08", "3 AM PDT"],
    ["2026-07-01T06:59Z", "2026-06-30", "11 PM PDT"],
    ["2026-07-01T07:00Z", "2026-07-01", "12 AM PDT"],
    ["2026-11-01T08:30Z", "2026-11-01", "1 AM PDT"],
    ["2026-11-01T09:30Z", "2026-11-01", "1 AM PST"],
  ]) {
    assert.equal(today(new Date(instant)), day);
    assert.equal(format.format(new Date(instant)), hour);
  }
});

test("cashback overrides apply to one order and restore the current card rule", async () => {
  const { product, supplier, card, buy } = await setup();
  await add("reward", { scope: "default", card, rate: 100 });
  const id = await buy(3, 1000, {
    cashbackMode: "rate",
    cashbackValue: 1100,
    reference: "Newegg-11",
  });
  const otherId = await buy(1, 1000);
  const get = async (id) =>
    (await workspace(owner)).orders.find((o) => o.id === id);
  const edit = async (quantity, fields) => {
    const o = await get(id);
    return add("purchase", {
      id,
      version: o.version,
      reference: o.reference,
      requestId: randomUUID(),
      day: o.day,
      card,
      supplier,
      items: [item(product, quantity, 1000)],
      ...fields,
    });
  };
  assert.equal((await get(id)).cashback, 330);
  assert.equal((await get(otherId)).cashback, 10);
  await edit(4, {});
  assert.equal((await get(id)).cashback, 440);
  await edit(4, { cashbackMode: "amount", cashbackValue: 0 });
  await edit(5, {});
  assert.equal((await get(id)).cashback, 0);
  await add("reward", { scope: "default", card, rate: 200 });
  await edit(5, { cashbackMode: null });
  assert.equal((await get(id)).cashback, 100);
  await assert.rejects(
    edit(5, { cashbackMode: "rate", cashbackValue: 11000 }),
    /override/,
  );
});
test("payout bank assignments are scoped, survive bank deletion, and clear on reopening", async () => {
  const customer = await add("purchaser", { name: "Deposit recipient" });
  const bank = await add("finance", {
    kind: "bank",
    name: "Deposits",
    balance: 7000,
  });
  const foreign = await mutate(other, {
    action: "finance",
    kind: "bank",
    name: "Private",
    balance: 200,
  });
  const details = {
    kind: "payout",
    name: "Deposit",
    customer,
    balance: 2400,
    completedOn: "2026-03-20",
  };
  await assert.rejects(add("finance", details), /bank/);
  await assert.rejects(add("finance", { ...details, bankId: foreign }), /bank/);
  const id = await add("finance", { ...details, bankId: bank });
  const fin = async (id) =>
    (await workspace(owner)).finances.find((f) => f.id === id);
  assert.equal((await fin(bank)).balance, 7000);
  await remove("bank", bank);
  assert.equal((await fin(id)).bankName, "Deposits");
  await add("finance", { ...details, id, completedOn: null });
  assert.equal((await fin(id)).bankName, null);
});
test("profile edits require current credentials, retain encrypted data and revoke other sessions", async () => {
  const { readProfile, updateProfile } = await import("../lib/auth.ts");
  const profile = {
    ...account,
    username: "editprofile",
    email: "editprofile@example.test",
  };
  const current = await register(profile),
    ownerId = (await session(current)).id;
  const otherSession = await login({
    identifier: profile.email,
    password: profile.password,
  });
  const p = await readProfile(ownerId);
  await assert.rejects(
    updateProfile(ownerId, current, {
      ...p,
      username: "editor",
      currentPassword: "incorrect",
    }),
    /current password/,
  );
  await assert.rejects(
    updateProfile(ownerId, current, {
      ...p,
      username: account.username,
      currentPassword: profile.password,
    }),
  );
  const changed = await updateProfile(ownerId, current, {
    ...p,
    username: "editor",
    phone: "4155550108",
    newPassword: "different credentials 2026",
    currentPassword: profile.password,
  });
  assert.equal(changed.phone, "4155550108");
  assert.equal(await session(otherSession), null);
  assert.equal((await session(current)).id, ownerId);
  await assert.rejects(
    updateProfile(ownerId, current, { ...p, name: "Stale profile" }),
    /latest version/,
  );
  const [row] =
    await testDb.sql`SELECT profile,password_hash FROM accounts WHERE id=${ownerId}`;
  assert(!row.profile.includes(Buffer.from("editprofile@example.test")));
  assert.match(row.password_hash, /argon2id/);
});

test("undo restores the exact lot once, makes it sellable, and survives retries of the original loss", async () => {
  const { buy, sell, product } = await setup();
  const cheap = await buy(3, 400),
    expensive = await buy(4, 900);
  const fields = {
    product,
    purchase: cheap,
    quantity: 2,
    day: "2026-02-01",
    requestId: randomUUID(),
  };
  const id = await add("loss", fields);
  const otherLoss = await add("loss", {
    ...fields,
    requestId: randomUUID(),
    quantity: 1,
  });
  assert.equal(
    (await workspace(owner)).losses.find((l) => l.id === id).canUndo,
    true,
  );
  await assert.rejects(
    mutate(other, { action: "undo-loss", id }),
    /unavailable/,
  );
  const previousSale = await sell(1);
  assert.deepEqual(
    await Promise.all([add("undo-loss", { id }), add("undo-loss", { id })]),
    [id, id],
  );
  assert.equal(await add("loss", fields), id);
  const w = await workspace(owner);
  assert(!w.losses.some((l) => l.id === id));
  assert(w.losses.some((l) => l.id === otherLoss));
  assert.equal(w.orders.find((o) => o.id === cheap).items[0].remaining, 2);
  assert.equal(w.orders.find((o) => o.id === expensive).items[0].remaining, 3);
  assert.equal(w.orders.find((o) => o.id === previousSale).cost, 900);
  const sale = await sell(2);
  await add("undo-loss", { id });
  const afterSale = await workspace(owner);
  assert.equal(afterSale.orders.find((o) => o.id === sale).cost, 800);
  assert.equal(
    afterSale.orders.find((o) => o.id === cheap).items[0].remaining,
    0,
  );
});

test("a deleted lot cannot be restored through a different order with the same reference", async () => {
  const { buy, product } = await setup();
  const ref = randomUUID(),
    purchase = await buy(2, 900, { reference: ref });
  const id = await add("loss", {
    purchase,
    product,
    quantity: 2,
    day: "2026-02-01",
    requestId: randomUUID(),
  });
  await remove("purchase", purchase);
  const replacement = await buy(1, 800, { reference: ref });
  await assert.rejects(
    add("undo-loss", { id }),
    /original supplier lot was deleted/,
  );
  const w = await workspace(owner);
  assert.equal(w.losses.find((l) => l.id === id).canUndo, false);
  assert.equal(
    w.orders.find((o) => o.id === replacement).items[0].remaining,
    1,
  );
});

test("undone losses no longer constrain a receipt date when a later sale still uses the lot", async () => {
  const { buy, sell, product } = await setup(),
    reference = randomUUID();
  const purchase = await buy(3, 1000, { reference });
  const id = await add("loss", {
    purchase,
    product,
    quantity: 1,
    day: "2026-02-01",
    requestId: randomUUID(),
  });
  await sell(1);
  const edit = { id: purchase, version: 1, reference, day: "2026-02-15" };
  await assert.rejects(buy(3, 1000, edit), /earliest use/);
  await add("undo-loss", { id });
  await buy(3, 1000, edit);
  assert.equal(stock(await workspace(owner))[product], 2);
});

test("partial restores preserve the remaining loss, original lot, and sale costs across retries", async () => {
  const { product, buy, sell } = await setup();
  const purchase = await buy(5, 425);
  const expensive = await buy(4, 1000);
  const loss = await add("loss", {
    product,
    purchase,
    quantity: 5,
    day: "2026-01-02",
    requestId: randomUUID(),
  });
  const firstSale = await sell(1);
  const restore = { id: loss, requestId: randomUUID(), quantity: 2 };
  for (const quantity of [0, -1, 1.5, "2", 6]) {
    await assert.rejects(
      add("undo-loss", { ...restore, quantity }),
      /quantity|remain lost/,
    );
  }
  await assert.rejects(add("undo-loss", { id: loss, quantity: 2 }), /record/);
  await assert.rejects(
    mutate(other, { action: "undo-loss", ...restore }),
    /unavailable/,
  );
  assert.deepEqual(
    await Promise.all([add("undo-loss", restore), add("undo-loss", restore)]),
    [loss, loss],
  );
  await assert.rejects(
    add("undo-loss", { ...restore, quantity: 1 }),
    /different quantity/,
  );
  let w = await workspace(owner);
  const outstanding = w.losses.find((l) => l.id === loss);
  assert.equal(outstanding.product, product);
  assert.equal(outstanding.quantity, 3);
  assert.equal(outstanding.quantity * outstanding.unitCost, 1275);
  assert.equal(w.orders.find((o) => o.id === purchase).items[0].remaining, 2);
  assert.equal(w.orders.find((o) => o.id === expensive).items[0].remaining, 3);
  const sale = await sell(2);
  const competing = await Promise.allSettled(
    [1, 2].map(() =>
      add("undo-loss", { id: loss, quantity: 2, requestId: randomUUID() }),
    ),
  );
  assert.equal(
    competing.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.match(
    competing.find((result) => result.status === "rejected").reason.message,
    /Only 1/,
  );
  await add("undo-loss", { id: loss, quantity: 1, requestId: randomUUID() });
  await add("undo-loss", restore);
  await assert.rejects(
    add("undo-loss", { id: loss, quantity: 1, requestId: randomUUID() }),
    /Only 0/,
  );
  w = await workspace(owner);
  assert(!w.losses.some((l) => l.id === loss));
  assert.equal(w.orders.find((o) => o.id === purchase).items[0].remaining, 3);
  assert.equal(w.orders.find((o) => o.id === firstSale).cost, 1000);
  assert.equal(w.orders.find((o) => o.id === sale).cost, 850);
  assert.equal(
    (
      await testDb.sql`SELECT sum(quantity)::int AS restored FROM inventory_loss_restores WHERE loss=${loss}`
    )[0].restored,
    5,
  );
});

test("remaining units survive deletion of a partially restored lot", async () => {
  const { product, buy } = await setup();
  const purchase = await buy(4, 1550);
  const id = await add("loss", {
    product,
    purchase,
    quantity: 4,
    day: "2026-01-02",
    requestId: randomUUID(),
  });
  const first = { id, quantity: 1, requestId: randomUUID() };
  await add("undo-loss", first);
  await remove("purchase", purchase);
  await add("undo-loss", first);
  await assert.rejects(
    add("undo-loss", { id, quantity: 1, requestId: randomUUID() }),
    /deleted/,
  );
  const loss = (await workspace(owner)).losses.find((l) => l.id === id);
  assert.deepEqual(
    [loss.product, loss.quantity, loss.unitCost, loss.canUndo],
    [product, 3, 1550, false],
  );
});

test("upgrading existing losses preserves active, fully restored, and detached records", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const legacy = await isolatedDatabase(async (sql) => {
    await sql`CREATE TABLE schema_migrations(version integer PRIMARY KEY)`;
    const dir = new URL("../db/", import.meta.url);
    for (const file of (await readdir(dir))
      .filter((f) => /^00[1-9]_/.test(f))
      .sort()) {
      await sql.unsafe(await readFile(new URL(file, dir), "utf8"));
      await sql`INSERT INTO schema_migrations VALUES(${Number(file.slice(0, 3))})`;
    }
  });
  const sql = legacy.sql;
  try {
    const [a] =
      await sql`INSERT INTO accounts(profile,email_key,username_key,password_hash) VALUES('p','e','u','fixture') RETURNING id`;
    const [p] =
      await sql`INSERT INTO products(owner,name,upc,price) VALUES(${a.id},'Legacy','01234567',900) RETURNING id`;
    const [s] =
      await sql`INSERT INTO suppliers(owner,name,website) VALUES(${a.id},'Shop','') RETURNING id`;
    const [o] =
      await sql`INSERT INTO purchases(owner,supplier,reference,day,total,rate,cashback,request_id,status) VALUES(${a.id},${s.id},'A',current_date,6300,0,0,${randomUUID()},'Received') RETURNING id`;
    const [lot] =
      await sql`INSERT INTO lots(owner,product,purchase,quantity,remaining,cost) VALUES(${a.id},${p.id},${o.id},7,4,900) RETURNING id`;
    for (const [reference, originalLot, undone] of [
      ["active", lot.id, false],
      ["closed", lot.id, true],
      ["detached", null, false],
    ]) {
      await sql`INSERT INTO inventory_losses(owner,request_id,lot,product_name,upc,reference,quantity,unit_cost,day,note,undone_at)
        VALUES(${a.id},${randomUUID()},${originalLot},'Legacy','01234567',${reference},3,900,current_date,'',CASE WHEN ${undone} THEN now() END)`;
    }
    await migrate(sql);
    await migrate(sql);
    const balances =
      await sql`SELECT reference,product_id,outstanding FROM inventory_loss_balances ORDER BY reference`;
    assert.deepEqual(
      [...balances],
      [
        { reference: "active", product_id: p.id, outstanding: 3 },
        { reference: "closed", product_id: p.id, outstanding: 0 },
        { reference: "detached", product_id: null, outstanding: 3 },
      ],
    );
    assert.equal(
      (await sql`SELECT remaining FROM lots WHERE id=${lot.id}`)[0].remaining,
      4,
    );
  } finally {
    await legacy.close();
  }
});

test("named charges and payments preserve revenue, inventory cost, cashback and payout amounts", async () => {
  const { buy, sell, card, product } = await setup();
  await add("reward", { scope: "default", card, rate: 200 });
  const adjustments = [
    { kind: "charge", name: "Handling", amount: 500 },
    { kind: "payment", name: "Store credit", amount: 2500 },
  ];
  const purchase = await buy(2, 5000, { adjustments });
  const prior = totals(await workspace(owner));
  const sale = await sell(1, { items: [item(product, 1, 10000)], adjustments });
  const w = await workspace(owner);
  const bought = w.orders.find((o) => o.id === purchase);
  const sold = w.orders.find((o) => o.id === sale);
  assert.deepEqual(bought.adjustments, adjustments);
  assert.deepEqual(sold.adjustments, adjustments);
  assert.deepEqual([bought.total, bought.cashback, sold.total, sold.cost], [8000, 160, 8000, 5000]);
  assert.equal(totals(w).revenue - prior.revenue, 10500);
  assert.equal(totals(w).profit - prior.profit, 5500);
  const args = { kind: "payout", customer: sold.party, balance: 0 };
  const first = await add("finance", { ...args, saleIds: [sale], name: "Ignored" });
  const requestId = randomUUID();
  const [second, retry] = await Promise.all([
    add("finance", { ...args, requestId }), add("finance", { ...args, requestId }),
  ]);
  assert.equal(second, retry);
  const finances = (await workspace(owner)).finances;
  assert.equal(finances.find((f) => f.id === first).balance, 8000);
  assert.equal(finances.find((f) => f.id === first).name, "Customer Pending Payout 1");
  assert.equal(finances.find((f) => f.id === second).name, "Customer Pending Payout 2");
  await testDb.sql`INSERT INTO finances(owner,kind,name,payout_customer,balance)
    VALUES (${owner},'payout','Customer Payout 9',${sold.party},0)`;
  const third = await add("finance", args);
  assert.equal((await workspace(owner)).finances.find((f) => f.id === third).name, "Customer Pending Payout 4");
  await assert.rejects(sell(1, { adjustments: [{ kind: "payment", name: "Deposit", amount: 99999 }] }), /exceed/);
  assert.equal(stock(await workspace(owner))[product], 1);
});

test("date changes, completion, reopening and deletion renumber only the affected payout groups", async () => {
  const customer = await add("purchaser", { name: "Sequence buyer" });
  const recipient = await add("purchaser", { name: "Second buyer" });
  const bankId = await add("finance", {
    kind: "bank",
    name: "Payout bank",
    balance: 1100,
  });
  const save = (fields) =>
    add("finance", { kind: "payout", customer, ...fields });
  const dated = (day) => "2026-04-" + day;
  async function check(pending, completed) {
    const { finances } = await workspace(owner);
    const payouts = finances.filter((f) => f.payoutCustomer === customer);
    assert.equal(payouts.length, pending.length + completed.length);
    for (const [ids, label] of [
      [pending, "Pending Payout"],
      [completed, "Payout"],
    ]) {
      ids.forEach((id, i) => {
        const row = payouts.find((f) => f.id === id);
        assert.equal(row.payoutNumber, i + 1);
        assert.equal(row.name, "Sequence buyer " + label + " " + (i + 1));
        assert.equal(Boolean(row.completedOn), label === "Payout");
      });
    }
  }
  const late = await save({ completedOn: dated("20"), bankId, balance: 2000 });
  const early = await save({ completedOn: dated("01"), bankId, balance: 100 });
  const a = await save({ expectedOn: dated("08"), balance: 800 });
  const b = await save({ expectedOn: dated("05"), balance: 500 });
  const c = await save({ expectedOn: dated("08"), balance: 801 });
  await check([b, a, c], [early, late]);
  await save({ id: a, balance: 802 });
  await check([b, a, c], [early, late]);
  await save({ id: a, completedOn: dated("10"), bankId });
  await check([b, c], [early, a, late]);
  await save({ id: late, completedOn: dated("10") });
  await check([b, c], [early, a, late]);
  await save({ id: a, completedOn: null });
  await check([b, c, a], [early, late]);
  await save({ id: b, expectedOn: dated("08") });
  await check([c, a, b], [early, late]);

  const otherPayout = await save({
    customer: recipient,
    expectedOn: dated("08"),
    balance: 50,
  });
  await save({ id: a, customer: recipient });
  await check([c, b], [early, late]);
  const moved = (await workspace(owner)).finances;
  assert.equal(
    moved.find((f) => f.id === otherPayout).name,
    "Second buyer Pending Payout 1",
  );
  assert.equal(
    moved.find((f) => f.id === a).name,
    "Second buyer Pending Payout 2",
  );
  assert.equal(moved.find((f) => f.id === a).balance, 802);
  assert.equal(moved.find((f) => f.id === a).expectedOn, dated("08"));
  await remove("payout", c);
  await remove("payout", early);
  await check([b], [late]);
  const simultaneous = await Promise.all(
    [901, 902].map((balance) => save({ expectedOn: dated("08"), balance })),
  );
  const rows = (await workspace(owner)).finances.filter((f) =>
    simultaneous.includes(f.id),
  );
  const tied = rows
    .sort((x, y) => x.payoutNumber - y.payoutNumber)
    .map((f) => f.id);
  await check([b, ...tied], [late]);
  await assert.rejects(save({ id: b, expectedOn: "2026-02-31" }));
  await assert.rejects(save({ id: b, completedOn: dated("15") }), /bank/);
  await check([b, ...tied], [late]);
});

test("payout migration uses the latest linked order, preserves same-day order and flags undated manual payouts", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const legacy = await isolatedDatabase(async (sql) => {
    const dir = new URL("../db/", import.meta.url);
    await sql`CREATE TABLE schema_migrations(version integer PRIMARY KEY)`;
    for (const file of (await readdir(dir))
      .filter((f) => Number(f.slice(0, 3)) <= 11)
      .sort()) {
      await sql.unsafe(await readFile(new URL(file, dir), "utf8"));
      await sql`INSERT INTO schema_migrations VALUES (${Number(file.slice(0, 3))})`;
    }
  });
  try {
    const { sql } = legacy;
    const [a] =
      await sql`INSERT INTO accounts(profile,email_key,username_key,password_hash) VALUES('p','e','u','fixture') RETURNING id`;
    const [c] =
      await sql`INSERT INTO customers(owner,name,website) VALUES(${a.id},'Historical','') RETURNING id`;
    const ids = [];
    for (const [number, completed] of [
      [11, "2026-01-05"],
      [4, "2026-01-05"],
      [1, null],
      [7, null],
    ]) {
      const [f] =
        await sql`INSERT INTO finances(owner,kind,name,balance,payout_customer,completed_on)
        VALUES(${a.id},'payout',${"Historical Payout " + number},${number * 100},${c.id},${completed}) RETURNING id`;
      ids.push(f.id);
    }
    for (const day of ["2026-01-10", "2026-01-03"]) {
      const [sale] =
        await sql`INSERT INTO sales(owner,customer,day,payment,total,cost,request_id)
        VALUES(${a.id},${c.id},${day},'Pending',100,0,${randomUUID()}) RETURNING id`;
      await sql`INSERT INTO payout_orders(owner,payout,customer,sale) VALUES(${a.id},${ids[2]},${c.id},${sale.id})`;
    }
    await migrate(sql);
    await migrate(sql);
    const read = () =>
      sql`SELECT id,name,payout_expected_on::text AS expected,payout_number::int AS number,balance::int FROM finances`;
    const rows = await read();
    assert.deepEqual(
      ids.map((id) => rows.find((r) => r.id === id).name),
      [
        "Historical Payout 2",
        "Historical Payout 1",
        "Historical Pending Payout 1",
        "Historical Pending Payout",
      ],
    );
    assert.deepEqual(
      ids.map((id) => rows.find((r) => r.id === id).balance),
      [1100, 400, 100, 700],
    );
    assert.equal(rows.find((r) => r.id === ids[2]).expected, "2026-01-10");
    assert.equal(rows.find((r) => r.id === ids[3]).number, null);
    assert.equal(rows.find((r) => r.id === ids[3]).expected, null);
    assert.equal((await sql`SELECT * FROM payout_orders`).length, 2);
    await sql`UPDATE finances SET payout_expected_on='2026-01-01' WHERE id=${ids[3]}`;
    const fixed = await read();
    assert.equal(
      fixed.find((r) => r.id === ids[3]).name,
      "Historical Pending Payout 1",
    );
    assert.equal(
      fixed.find((r) => r.id === ids[2]).name,
      "Historical Pending Payout 2",
    );
    await sql`UPDATE finances SET completed_on=NULL WHERE id=${ids[0]}`;
    const reopened = (await read()).find((r) => r.id === ids[0]);
    assert.equal(reopened.expected, "2026-01-05");
    assert.equal(reopened.name, "Historical Pending Payout 2");
  } finally {
    await legacy.close();
  }
});
