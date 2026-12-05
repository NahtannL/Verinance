import type { Tx } from "./db.ts";
import { date, fail, integer, uuid, value } from "./validate.ts";

export async function syncPayments(tx: Tx, owner: string, sales: string[]) {
  if (!sales.length) return;
  await tx`WITH payments AS (
    SELECT s.id, CASE WHEN EXISTS(SELECT 1 FROM payout_orders po JOIN finances f ON f.id=po.payout
      WHERE po.sale=s.id AND f.completed_on IS NOT NULL) THEN 'Paid' ELSE 'Pending' END AS status
    FROM sales s WHERE s.owner=${owner} AND s.id IN ${tx(sales)})
    UPDATE sales s SET payment=p.status,legacy_payment=CASE WHEN p.status='Paid' THEN NULL ELSE legacy_payment END,
      version=version+1,last_edit=NULL FROM payments p WHERE s.id=p.id AND (s.payment<>p.status OR (p.status='Paid' AND legacy_payment IS NOT NULL))`;
}
export async function savePayout(
  tx: Tx,
  owner: string,
  input: Record<string, unknown>,
) {
  const id = input.id ? uuid(input.id) : null;
  const request = !id && input.requestId ? uuid(input.requestId) : null;
  if (request) {
    const [prior] =
      await tx`SELECT id FROM finances WHERE owner=${owner} AND payout_request=${request}`;
    if (prior) return prior.id as string;
  }
  const [old] = id
    ? await tx`SELECT *,completed_on::text AS completed FROM finances WHERE owner=${owner} AND id=${id} AND kind='payout'`
    : [];
  if (id && !old) fail("Payout unavailable.", 404);
  if (
    id &&
    (await tx`SELECT 1 FROM payout_adjustments WHERE payout=${id}`).length
  )
    fail("Review the adjustments in Errors before editing this payout.", 409);
  const oldLinks = id
    ? (await tx`SELECT sale FROM payout_orders WHERE payout=${id}`).map((r) =>
        String(r.sale),
      )
    : [];
  const raw = input.saleIds ?? oldLinks;
  if (!Array.isArray(raw)) fail("Choose valid purchaser orders.");
  const sales = raw.map(uuid);
  if (new Set(sales).size !== sales.length)
    fail("An order can only appear once in a payout.");
  let customer = old?.payout_customer ?? null;
  let snapshot = old?.purchaser_snapshot ?? null;
  if (input.customer) customer = uuid(input.customer);
  else if (input.customerName !== undefined) {
    const [created] =
      await tx`INSERT INTO customers(owner,name,website) VALUES(${owner},${value(input.customerName, "purchaser name")},'') RETURNING id`;
    customer = created.id;
  }
  if (customer) {
    const [c] =
      await tx`SELECT name FROM customers WHERE owner=${owner} AND id=${customer}`;
    if (!c) fail("Choose a purchaser in this workspace.");
    snapshot = c.name;
  } else if (!snapshot && (!id || input.saleIds !== undefined))
    fail("Choose a purchaser or enter their name.");
  if (sales.length) {
    const found =
      await tx`SELECT id FROM sales WHERE owner=${owner} AND customer=${customer} AND id IN ${tx(sales)}`;
    if (found.length !== sales.length)
      fail("Choose orders belonging to this purchaser.");
    if (
      (
        await tx`SELECT 1 FROM payout_orders WHERE sale IN ${tx(sales)} AND payout IS DISTINCT FROM ${id}::uuid`
      ).length
    )
      fail("An order already belongs to another payout.", 409);
  }
  const manual =
    input.balance !== undefined
      ? integer(input.balance, -1e15, 1e15, "manual amount")
      : Number(old?.balance ?? 0);
  if (!sales.length && !old && input.balance === undefined)
    fail("Enter a manual amount.");
  const override = !sales.length
    ? null
    : input.override === undefined
      ? (old?.payout_override ?? null)
      : input.override === null
        ? null
        : integer(input.override, -1e15, 1e15, "payout override");
  const completed =
    input.completedOn === undefined
      ? (old?.completed ?? null)
      : input.completedOn === null
        ? null
        : date(input.completedOn);
  let bank = completed ? (old?.payout_bank ?? null) : null;
  let bankName = completed ? (old?.payout_bank_name ?? null) : null;
  if (completed && input.bankId) {
    const [selected] =
      await tx`SELECT id,name FROM finances WHERE id=${uuid(input.bankId)} AND owner=${owner} AND kind='bank'`;
    if (!selected) fail("Choose a bank in this workspace.");
    bank = selected.id;
    bankName = selected.name;
  }
  if (completed && !old?.completed && !bank)
    fail("Choose the bank that received this payout.");
  let name = old?.name;
  if (!old || customer !== old.payout_customer) {
    // Older installations sharing this database may still create manually named payouts.
    const [counter] =
      await tx`UPDATE customers SET last_payout_number=greatest(last_payout_number, (
        SELECT max(substring(lower(name) FROM 'payout[[:space:]]*#?[[:space:]]*([0-9]+)[[:space:]]*$')::numeric)
        FROM finances WHERE owner=${owner} AND payout_customer=${customer}
      ))+1 WHERE owner=${owner} AND id=${customer} RETURNING last_payout_number::text AS number`;
    name = `${snapshot} Payout ${counter.number}`;
  }
  if (id) await tx`DELETE FROM payout_orders WHERE payout=${id}`;
  const [f] = id
    ? await tx`UPDATE finances SET payout_bank=${bank},payout_bank_name=${bankName},name=${name},balance=${manual},payout_customer=${customer},purchaser_snapshot=${snapshot},payout_override=${override},completed_on=${completed} WHERE id=${id} RETURNING id`
    : await tx`INSERT INTO finances(owner,kind,name,balance,payout_customer,purchaser_snapshot,payout_override,completed_on,payout_bank,payout_bank_name,payout_request) VALUES(${owner},'payout',${name},${manual},${customer},${snapshot},${override},${completed},${bank},${bankName},${request}) RETURNING id`;
  if (sales.length)
    await tx`INSERT INTO payout_orders ${tx(sales.map((sale) => ({ owner, payout: f.id, customer, sale })))}`;
  await syncPayments(tx, owner, [...new Set([...oldLinks, ...sales])]);
  return f.id as string;
}
