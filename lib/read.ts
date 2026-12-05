import { db } from "./db.ts";
import type {
  Workspace,
  Order,
  Item,
  Product,
  Supplier,
  Customer,
  Finance,
} from "./model.ts";

export async function workspace(owner: string): Promise<Workspace> {
  return db().begin("isolation level repeatable read read only", async (tx) => {
    const products = await tx<
      Product[]
    >`SELECT id,name,upc,price::float8 FROM products WHERE owner=${owner} ORDER BY name,id`;
    const suppliers = await tx<
      Supplier[]
    >`SELECT id,name,website FROM suppliers WHERE owner=${owner} ORDER BY name,id`;
    const customers = await tx<
      Customer[]
    >`SELECT id,name,website FROM customers WHERE owner=${owner} ORDER BY name,id`;
    const finances = await tx<
      Finance[]
    >`SELECT f.id,f.name,f.kind,coalesce(f.payout_override,linked.total,f.balance)::float8 AS balance,
      f.payout_override::float8 AS override, f.payout_bank AS "bankId", coalesce((SELECT b.name FROM finances b WHERE b.id=f.payout_bank), f.payout_bank_name) AS "bankName", f.completed_on::text AS "completedOn", f.payout_expected_on::text AS "expectedOn", f.payout_number::float8 AS "payoutNumber", f.purchaser_snapshot AS "purchaserSnapshot", f.balance::float8 AS "manualBalance", f.payout_customer AS "payoutCustomer",
      coalesce(linked.ids,ARRAY[]::uuid[]) AS "saleIds",default_rate AS "defaultRate",
      threshold_cents::float8 AS "thresholdCents", threshold_rate AS "thresholdRate"
      FROM finances f LEFT JOIN LATERAL (
        SELECT sum(s.total) AS total, array_agg(s.id ORDER BY s.day,s.id) AS ids
        FROM payout_orders po JOIN sales s ON s.id=po.sale AND s.owner=po.owner
        WHERE po.payout=f.id AND po.owner=f.owner
      ) linked ON true WHERE f.owner=${owner} ORDER BY f.name,f.id`;
    const prices = await tx<
      Workspace["prices"]
    >`SELECT product,price::float8,to_char(recorded AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS recorded FROM prices WHERE owner=${owner} ORDER BY id DESC`;
    const rewards = await tx<
      Workspace["rewards"]
    >`SELECT supplier,card,rate FROM rewards WHERE owner=${owner}`;
    const heads =
      await tx`SELECT p.id,'purchase' AS kind,p.reference,p.supplier AS party,p.day::text,p.total::float8,0::float8 AS cost,p.status AS payment,
      coalesce(p.card::text,'') AS card,p.former_card,p.former_card_name,'' AS legacy_payment,p.rate,p.cashback::float8,p.tax::float8,p.gift_card::float8,p.cashback_mode,p.cashback_value::float8,coalesce(i.filename,'') AS invoice,p.version,p.created,p.adjustments FROM purchases p LEFT JOIN invoices i ON i.purchase=p.id WHERE p.owner=${owner}
      UNION ALL SELECT id,'sale','SO-'||lpad(sequence::text,greatest(5,length(sequence::text)), '0'),customer,day::text,total::float8,cost::float8,payment,'',null,null,legacy_payment,0,0,0,0,null,null,'',version,created,adjustments FROM sales WHERE owner=${owner}
      ORDER BY day DESC,created DESC,id`;
    const orders: Order[] = heads.map((h) => ({
      id: h.id,
      kind: h.kind,
      version: h.version,
      reference: h.reference,
      party: h.party,
      day: h.day,
      total: h.total,
      cost: h.cost,
      payment: h.payment,
      card: h.card,
      formerCard: h.former_card,
      formerCardName: h.former_card_name,
      legacyPayment: h.legacy_payment,
      rate: h.rate,
      cashback: h.cashback,
      cashbackMode: h.cashback_mode,
      cashbackValue: h.cashback_value,
      tax: h.tax,
      giftCard: h.gift_card,
      adjustments: h.adjustments,
      invoice: h.invoice,
      items: [],
    }));
    const byId = new Map(orders.map((o) => [o.id, o]));
    const lots =
      await tx`SELECT product,purchase,quantity,remaining,cost::float8 FROM lots WHERE owner=${owner} ORDER BY id`;
    for (const l of lots)
      byId.get(l.purchase)!.items.push({
        product: l.product,
        quantity: l.quantity,
        remaining: l.remaining,
        price: l.cost,
        cost: l.quantity * l.cost,
      });
    const lines =
      await tx`SELECT id,sale,product,quantity,price::float8,cost::float8 FROM sale_lines WHERE owner=${owner} ORDER BY id`;
    const byLine = new Map<string, Item>();
    for (const l of lines) {
      const item: Item = {
        product: l.product,
        quantity: l.quantity,
        price: l.price,
        cost: l.cost,
        allocations: [],
      };
      byId.get(l.sale)!.items.push(item);
      byLine.set(l.id, item);
    }
    const allocations =
      await tx`SELECT a.line,a.quantity,a.unit_cost::float8 AS price,p.reference,p.day::text FROM allocations a
      JOIN lots l ON a.lot=l.id JOIN purchases p ON p.id=l.purchase WHERE a.owner=${owner} ORDER BY a.unit_cost,p.day,p.created,l.id`;
    for (const a of allocations)
      byLine.get(a.line)!.allocations!.push({
        reference: a.reference,
        day: a.day,
        quantity: a.quantity,
        price: a.price,
      });
    const adjustments = await tx<
      NonNullable<Workspace["adjustments"]>
    >`SELECT id,payout,reference,deduction::float8 FROM payout_adjustments WHERE owner=${owner} ORDER BY reference,id`;
    const losses = await tx<
      NonNullable<Workspace["losses"]>
    >`SELECT i.id,i.product_id AS product,COALESCE(p.name,i.product_name) AS name,COALESCE(p.upc,i.upc) AS upc,
      i.reference,i.outstanding AS quantity,i.unit_cost::float8 AS "unitCost",i.day::text,i.note,
      i.lot IS NOT NULL AS "canUndo" FROM inventory_loss_balances i
      LEFT JOIN products p ON p.id=i.product_id AND p.owner=i.owner
      WHERE i.owner=${owner} AND i.undone_at IS NULL ORDER BY i.day DESC,i.id`;
    return {
      losses,
      adjustments,
      products,
      suppliers,
      customers,
      finances,
      prices,
      rewards,
      orders,
    };
  });
}
