import { createHash } from "node:crypto";
import type { Tx } from "./db.ts";
import {
  cashbackCents,
  currency,
  orderAmounts,
  type DeletePreview,
} from "./model.ts";
import { cardRate } from "./card-rate.ts";
import { syncPayments } from "./payouts.ts";
import { fail, integer, oneOf, uuid } from "./validate.ts";

type Input = Record<string, unknown>;
type Impact = { changes: string[]; shortages: string[] };
const tables = {
  bank: "finances",
  card: "finances",
  payout: "finances",
  product: "products",
  supplier: "suppliers",
  purchaser: "customers",
  purchase: "purchases",
  sale: "sales",
} as const;
const saleRef = (sequence: string) => "SO-" + String(sequence).padStart(5, "0");

// Freeze each affected payout at its displayed balance before changing the linked sale.
async function flagPayouts(
  tx: Tx,
  owner: string,
  sale: string,
  ref: string,
  deduction: number,
  impact: Impact,
) {
  const payouts =
    await tx`SELECT f.id,f.name,coalesce(f.payout_override,(SELECT sum(s.total) FROM payout_orders po JOIN sales s ON s.id=po.sale WHERE po.payout=f.id),f.balance)::float8 AS current
    FROM finances f JOIN payout_orders link ON link.payout=f.id WHERE link.sale=${sale} ORDER BY f.id`;
  for (const p of payouts) {
    await tx`UPDATE finances SET payout_override=${p.current} WHERE id=${p.id}`;
    await tx`INSERT INTO payout_adjustments(owner,payout,reference,deduction) VALUES(${owner},${p.id},${ref},${deduction})`;
    impact.changes.push(
      `Review ${p.name} for ${ref}: current ${currency(p.current)}, deduction ${currency(deduction)}.`,
    );
  }
}
async function reconcileSale(
  tx: Tx,
  owner: string,
  id: string,
  impact: Impact,
) {
  const [s] =
    await tx`SELECT sequence,total::float8,cost::float8,adjustments FROM sales WHERE id=${id} AND owner=${owner}`;
  const [sum] =
    await tx`SELECT count(*)::int AS n,coalesce(sum(quantity*price),0)::float8 AS total,coalesce(sum(cost),0)::float8 AS cost FROM sale_lines WHERE sale=${id}`;
  const ref = saleRef(s.sequence);
  const total = sum.n ? orderAmounts(sum.total, s.adjustments).total : 0;
  if (!sum.n || total !== s.total)
    await flagPayouts(tx, owner, id, ref, s.total - total, impact);
  if (!sum.n) {
    await tx`DELETE FROM payout_orders WHERE sale=${id}`;
    await tx`DELETE FROM sales WHERE id=${id}`;
    impact.changes.push(`Delete ${ref} (${currency(s.total)}).`);
  } else {
    await tx`UPDATE sales SET total=${total},cost=${sum.cost},version=version+1,last_edit=NULL WHERE id=${id}`;
    impact.changes.push(
      `${ref}: total ${currency(total)}, cost of goods sold ${currency(sum.cost)}.`,
    );
  }
}
async function removeSaleLines(
  tx: Tx,
  owner: string,
  id: string,
  product: string | null,
  impact: Impact,
) {
  const lines =
    await tx`SELECT sl.id,p.name,sl.quantity FROM sale_lines sl JOIN products p ON p.id=sl.product WHERE sl.sale=${id} AND (${product}::uuid IS NULL OR sl.product=${product}) ORDER BY sl.id`;
  for (const line of lines) {
    await tx`UPDATE lots l SET remaining=l.remaining+a.quantity FROM allocations a WHERE a.line=${line.id} AND a.lot=l.id`;
    await tx`DELETE FROM allocations WHERE line=${line.id}`;
    await tx`DELETE FROM sale_lines WHERE id=${line.id}`;
    impact.changes.push(
      `Release ${line.quantity} units of ${line.name} from the purchaser order.`,
    );
  }
  await reconcileSale(tx, owner, id, impact);
}
async function removePurchases(
  tx: Tx,
  owner: string,
  ids: string[],
  product: string | null,
  impact: Impact,
) {
  if (!ids.length) return;
  const lots =
    await tx`SELECT l.*,p.name,b.reference FROM lots l JOIN products p ON p.id=l.product JOIN purchases b ON b.id=l.purchase
    WHERE l.purchase IN ${tx(ids)} AND (${product}::uuid IS NULL OR l.product=${product}) ORDER BY l.id`;
  const removed = lots.map((l) => l.id);
  for (const l of lots)
    impact.changes.push(
      `${l.reference}: remove ${l.name} (${l.quantity} ordered, ${l.remaining} in stock).`,
    );
  if (removed.length) {
    const affected =
      await tx`SELECT sl.id,sl.sale,sl.product,s.day::text,s.sequence,p.name,sum(a.quantity)::int AS needed
      FROM allocations a JOIN sale_lines sl ON sl.id=a.line JOIN sales s ON s.id=sl.sale JOIN products p ON p.id=sl.product
      WHERE a.lot IN ${tx(removed)} GROUP BY sl.id,s.id,p.id ORDER BY s.day,s.created,s.id,sl.id`;
    await tx`DELETE FROM allocations WHERE lot IN ${tx(removed)}`;
    await tx`DELETE FROM lots WHERE id IN ${tx(removed)}`;
    const changed = new Set<string>();
    for (const line of affected) {
      let needed = line.needed;
      const replacements =
        await tx`SELECT l.id,l.cost,l.remaining,p.reference FROM lots l JOIN purchases p ON p.id=l.purchase
        WHERE l.owner=${owner} AND l.product=${line.product} AND l.remaining>0 AND p.status='Received' AND p.day<=${line.day}
        ORDER BY l.cost,p.day,p.created,l.id`;
      for (const lot of replacements) {
        const n = Math.min(needed, lot.remaining);
        await tx`UPDATE lots SET remaining=remaining-${n} WHERE id=${lot.id}`;
        await tx`INSERT INTO allocations VALUES(${owner},${line.id},${lot.id},${n},${lot.cost})
          ON CONFLICT(line,lot) DO UPDATE SET quantity=allocations.quantity+excluded.quantity`;
        impact.changes.push(
          `${saleRef(line.sequence)}: use ${n} units of ${line.name} from ${lot.reference} at ${currency(Number(lot.cost))} each.`,
        );
        needed -= n;
        if (!needed) break;
      }
      if (needed)
        impact.shortages.push(
          `${saleRef(line.sequence)}: remove ${needed} units of ${line.name} without eligible replacement stock.`,
        );
      const [sum] =
        await tx`SELECT sum(quantity)::int AS qty,sum(quantity*unit_cost)::bigint AS cost FROM allocations WHERE line=${line.id}`;
      if (sum.qty)
        await tx`UPDATE sale_lines SET quantity=${sum.qty},cost=${sum.cost} WHERE id=${line.id}`;
      else await tx`DELETE FROM sale_lines WHERE id=${line.id}`;
      changed.add(line.sale);
    }
    for (const id of changed) await reconcileSale(tx, owner, id, impact);
  }
  for (const id of ids) {
    const [p] = await tx`SELECT * FROM purchases WHERE id=${id}`;
    const [items] =
      await tx`SELECT count(*)::int AS n,sum(quantity*cost)::float8 AS total FROM lots WHERE purchase=${id}`;
    if (!items.n) {
      await tx`DELETE FROM invoices WHERE purchase=${id}`;
      await tx`DELETE FROM purchases WHERE id=${id}`;
      impact.changes.push(
        `Delete ${p.reference} (${currency(Number(p.total))}, cashback ${currency(Number(p.cashback))}).`,
      );
    } else {
      const { total, giftCard } = orderAmounts(
        items.total,
        p.adjustments,
        Number(p.tax),
        Number(p.gift_card),
      );
      const retainReward = total === Number(p.total);
      const rate =
        p.cashback_mode === "rate"
          ? Number(p.cashback_value)
          : p.card && !retainReward
            ? await cardRate(tx, owner, p.supplier, p.card, total)
            : p.rate;
      const cashback =
        p.cashback_mode === "amount"
          ? Number(p.cashback_value)
          : retainReward
            ? Number(p.cashback)
            : cashbackCents(total, rate);
      await tx`UPDATE purchases SET total=${total},gift_card=${giftCard},rate=${rate},cashback=${cashback},version=version+1,last_edit=NULL WHERE id=${id}`;
      impact.changes.push(
        `${p.reference}: total ${currency(total)}, cashback ${currency(cashback)}.`,
      );
    }
  }
}
async function applyDeletion(
  tx: Tx,
  owner: string,
  input: Input,
): Promise<DeletePreview> {
  const id = uuid(input.id),
    kind = oneOf(input.kind, Object.keys(tables) as (keyof typeof tables)[]);
  const table = tables[kind];
  const [r] =
    await tx`SELECT * FROM ${tx(table)} WHERE owner=${owner} AND id=${id}`;
  if (!r || (table === "finances" && r.kind !== kind))
    fail("Record unavailable.", 404);
  const impact: Impact = {
    changes: [`Delete ${r.name ?? r.reference ?? saleRef(r.sequence)}.`],
    shortages: [],
  };
  if (kind === "bank") {
    await tx`UPDATE finances SET payout_bank_name=${r.name} WHERE payout_bank=${id}`;
  } else if (kind === "card") {
    const orders =
      await tx`UPDATE purchases SET card=NULL,former_card=${id},former_card_name=${r.name},version=version+1,last_edit=NULL WHERE card=${id} RETURNING reference,cashback`;
    for (const o of orders)
      impact.changes.push(
        `${o.reference}: choose a replacement card in Errors. Recorded cashback ${currency(Number(o.cashback))}.`,
      );
    await tx`DELETE FROM rewards WHERE card=${id}`;
    await tx`DELETE FROM category_rewards WHERE card=${id}`;
  } else if (kind === "payout") {
    const links =
      await tx`DELETE FROM payout_orders WHERE payout=${id} RETURNING sale`;
    const ids = links.map((l) => String(l.sale));
    await syncPayments(tx, owner, ids);
    if (ids.length)
      for (const s of await tx`SELECT sequence,payment FROM sales WHERE id IN ${tx(ids)}`)
        impact.changes.push(`${saleRef(s.sequence)}: ${s.payment}.`);
  } else if (kind === "product" || kind === "purchaser" || kind === "sale") {
    const sales =
      kind === "product"
        ? await tx`SELECT DISTINCT sale AS id FROM sale_lines WHERE product=${id} ORDER BY id`
        : kind === "purchaser"
          ? await tx`SELECT id FROM sales WHERE customer=${id} ORDER BY id`
          : [{ id }];
    for (const sale of sales)
      await removeSaleLines(
        tx,
        owner,
        sale.id,
        kind === "product" ? id : null,
        impact,
      );
    if (kind === "product") {
      const purchases =
        await tx`SELECT DISTINCT purchase FROM lots WHERE product=${id} ORDER BY purchase`;
      await removePurchases(
        tx,
        owner,
        purchases.map((p) => p.purchase),
        id,
        impact,
      );
      await tx`DELETE FROM prices WHERE product=${id}`;
    }
    if (kind === "purchaser") {
      const payouts =
        await tx`UPDATE finances SET purchaser_snapshot=${r.name},payout_customer=NULL WHERE payout_customer=${id} RETURNING name`;
      for (const f of payouts)
        impact.changes.push(
          `Keep payout ${f.name} under the historical purchaser name.`,
        );
    }
  } else if (kind === "supplier" || kind === "purchase") {
    const purchases =
      kind === "purchase"
        ? [{ id }]
        : await tx`SELECT id FROM purchases WHERE supplier=${id} ORDER BY id`;
    await removePurchases(
      tx,
      owner,
      purchases.map((p) => p.id),
      null,
      impact,
    );
    if (kind === "supplier") await tx`DELETE FROM rewards WHERE supplier=${id}`;
  }
  if (kind !== "purchase" && kind !== "sale")
    await tx`DELETE FROM ${tx(table)} WHERE owner=${owner} AND id=${id}`;
  impact.changes.sort();
  impact.shortages.sort();
  const token = createHash("sha256")
    .update(JSON.stringify([owner, kind, id, impact]))
    .digest("hex");
  return { ...impact, token };
}
class PreviewReady extends Error {
  result: DeletePreview;
  constructor(result: DeletePreview) {
    super("Preview ready");
    this.result = result;
  }
}
export async function deleteRecord(tx: Tx, owner: string, input: Input) {
  if (input.action === "delete-preview") {
    try {
      await tx.savepoint(async (nested) => {
        throw new PreviewReady(await applyDeletion(nested, owner, input));
      });
    } catch (e) {
      if (e instanceof PreviewReady) return e.result;
      throw e;
    }
    fail("Preview unavailable.");
  }
  const preview = await applyDeletion(tx, owner, input);
  if (input.token !== preview.token)
    fail("The affected records changed. Review the deletion again.", 409);
  if (preview.shortages.length && input.acceptShortages !== true)
    fail("Confirm the listed sale reductions before deleting.", 409);
  return uuid(input.id);
}
export async function repair(tx: Tx, owner: string, input: Input) {
  if (input.action === "repair-card") {
    const card = uuid(input.card);
    if (!Array.isArray(input.orders) || !input.orders.length)
      fail("Select at least one order.");
    const ids = input.orders.map(uuid);
    const orders =
      await tx`SELECT id,supplier,total,cashback_mode,cashback_value FROM purchases WHERE owner=${owner} AND card IS NULL AND former_card=${uuid(input.formerCard)} AND id IN ${tx(ids)}`;
    if (orders.length !== ids.length)
      fail("The selected orders changed. Refresh and try again.", 409);
    for (const o of orders) {
      const total = Number(o.total),
        rate =
          o.cashback_mode === "rate"
            ? Number(o.cashback_value)
            : await cardRate(tx, owner, o.supplier, card, total);
      await tx`UPDATE purchases SET card=${card},rate=${rate},cashback=${o.cashback_mode === "amount" ? Number(o.cashback_value) : cashbackCents(total, rate)},former_card=NULL,former_card_name=NULL,version=version+1,last_edit=NULL WHERE id=${o.id}`;
    }
    return card;
  }
  const id = uuid(input.id);
  if (input.action === "repair-payout") {
    const [issue] =
      await tx`SELECT a.*,f.payout_override::float8 AS current FROM payout_adjustments a JOIN finances f ON f.id=a.payout WHERE a.owner=${owner} AND a.id=${id}`;
    if (!issue || issue.current !== input.previous)
      fail("The payout changed. Review its latest amount.", 409);
    const total = integer(input.total, -1e15, 1e15, "approved payout total");
    await tx`DELETE FROM payout_adjustments WHERE id=${id}`;
    const [state] =
      await tx`SELECT (SELECT sum(s.total) FROM payout_orders po JOIN sales s ON s.id=po.sale WHERE po.payout=${issue.payout})::float8 AS subtotal, EXISTS(SELECT 1 FROM payout_adjustments WHERE payout=${issue.payout}) AS pending`;
    await tx`UPDATE finances SET payout_override=${state.pending || (state.subtotal != null && total !== state.subtotal) ? total : null}, balance=CASE WHEN ${state.subtotal == null} THEN ${total} ELSE balance END WHERE id=${issue.payout}`;
    return id;
  }
  if (input.action === "repair-payment") {
    const [s] =
      await tx`UPDATE sales SET legacy_payment=NULL WHERE owner=${owner} AND id=${id} AND legacy_payment IS NOT NULL RETURNING id`;
    return s?.id || fail("Payment review unavailable.", 404);
  }
  const payout = uuid(input.payout);
  const links =
    await tx`SELECT payout FROM payout_orders WHERE owner=${owner} AND sale=${id}`;
  if (links.length < 2 || !links.some((l) => l.payout === payout))
    fail("Review the current links.", 409);
  const [s] = await tx`SELECT sequence,total::float8 FROM sales WHERE id=${id}`;
  for (const link of links.filter((l) => l.payout !== payout)) {
    const [f] =
      await tx`SELECT coalesce(f.payout_override,sum(s.total),f.balance)::float8 AS current FROM finances f JOIN payout_orders po ON po.payout=f.id JOIN sales s ON s.id=po.sale WHERE f.id=${link.payout} GROUP BY f.id`;
    await tx`UPDATE finances SET payout_override=${f.current} WHERE id=${link.payout}`;
    await tx`INSERT INTO payout_adjustments(owner,payout,reference,deduction) VALUES(${owner},${link.payout},${saleRef(s.sequence)},${s.total})`;
    await tx`DELETE FROM payout_orders WHERE sale=${id} AND payout=${link.payout}`;
  }
  await syncPayments(tx, owner, [id]);
  return id;
}
