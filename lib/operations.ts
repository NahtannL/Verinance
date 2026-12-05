import { savePayout } from "./payouts.ts";
import { cardRate } from "./card-rate.ts";
import { deleteRecord, repair } from "./recovery.ts";
import {
  cashbackCents,
  orderAmounts,
  today,
  type OrderAdjustment,
} from "./model.ts";
import { db, type Tx } from "./db.ts";
import {
  date,
  fail,
  integer,
  oneOf,
  record,
  uuid,
  value,
  website,
} from "./validate.ts";

type Input = Record<string, unknown>;
const maxPrice = 100_000_000;
function lines(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100)
    fail("Add between 1 and 100 order items.");
  const items = raw.map((rawItem) => {
    const item = record(rawItem);
    return {
      product: uuid(item.product),
      quantity: integer(item.quantity, 1, 100000, "quantity"),
      price: integer(item.price, 0, maxPrice, "unit price"),
    };
  });
  if (new Set(items.map((i) => i.product)).size !== items.length)
    fail("Combine quantities for the same product.");
  return items;
}
function orderAdjustments(raw: unknown): OrderAdjustment[] {
  if (!Array.isArray(raw) || raw.length > 100)
    fail("Enter up to 100 order adjustments.");
  return raw.map((entry) => {
    const adjustment = record(entry);
    return {
      name: value(adjustment.name, "adjustment name"),
      kind: oneOf(adjustment.kind, ["charge", "payment"] as const),
      amount: integer(adjustment.amount, 1, maxPrice, "adjustment amount"),
    };
  });
}
function invoice(raw: unknown) {
  if (!raw) return null;
  const f = record(raw);
  const name = value(f.name, "invoice filename", 180);
  const data = value(f.data, "invoice file", 7_000_000);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) fail("Invalid invoice.");
  const content = Buffer.from(data, "base64");
  if (!content.length || content.length > 5 * 1024 * 1024)
    fail("Invoices must be 5 MB or smaller.");
  const mime =
    content.subarray(0, 5).toString() === "%PDF-"
      ? "application/pdf"
      : content.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : content.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : fail("Choose a PDF, PNG, or JPEG invoice.");
  return { name, content, mime };
}
async function ensureCard(tx: Tx, owner: string, id: string) {
  if (
    !(
      await tx`SELECT id FROM finances WHERE owner=${owner} AND id=${id} AND kind='card'`
    ).length
  )
    fail("Choose a credit card in this workspace.");
}
async function saveOrder(
  tx: Tx,
  owner: string,
  input: Input,
  purchase: boolean,
) {
  const request = uuid(input.requestId);
  const table = tx(purchase ? "purchases" : "sales");
  const id = input.id ? uuid(input.id) : null;
  const [previous] = id
    ? await tx`SELECT *,day::text AS order_day FROM ${table} WHERE owner=${owner} AND id=${id}`
    : [];
  if (id) {
    if (!previous) fail("Order unavailable.", 404);
    if (previous.last_edit === request) return id;
    if (input.version !== previous.version)
      fail(
        "This order has changed. Reopen it to edit the latest version.",
        409,
      );
  } else {
    const [prior] =
      await tx`SELECT id FROM ${table} WHERE owner=${owner} AND request_id=${request}`;
    if (prior) return prior.id as string;
  }
  const day = date(input.day);
  const items = lines(input.items);
  const found =
    await tx`SELECT id FROM products WHERE owner=${owner} AND id IN ${tx(items.map((i) => i.product))}`;
  if (items.length !== found.length)
    fail("Choose products from this workspace.");
  const subtotal = items.reduce((sum, i) => sum + i.quantity * i.price, 0);
  const adjustments = orderAdjustments(
    input.adjustments === undefined
      ? (previous?.adjustments ?? [])
      : input.adjustments,
  );
  const { total, giftCard, unapplied } = orderAmounts(
    subtotal,
    adjustments,
    Number(previous?.tax ?? 0),
    Number(previous?.gift_card ?? 0),
  );
  if (unapplied) fail("Payments cannot exceed the order total.");
  if (purchase) {
    const supplier = uuid(input.supplier),
      card = uuid(input.card);
    const reference = value(input.reference, "supplier order number", 80);
    await ensureCard(tx, owner, card);
    const status = oneOf(input.status ?? previous?.status ?? "Ordered", [
      "Ordered",
      "Received",
    ]);
    const mode =
      input.cashbackMode === undefined
        ? (previous?.cashback_mode ?? null)
        : input.cashbackMode === null
          ? null
          : oneOf(input.cashbackMode, ["rate", "amount"]);
    const override =
      mode === null
        ? null
        : integer(
            input.cashbackValue === undefined &&
              previous?.cashback_mode === mode
              ? Number(previous.cashback_value)
              : input.cashbackValue,
            0,
            mode === "rate" ? 10000 : 1e15,
            "cashback override",
          );
    const retainReward =
      !mode &&
      !previous?.cashback_mode &&
      previous &&
      previous.card === card &&
      previous.supplier === supplier &&
      Number(previous.total) === total;
    const rate =
      mode === "rate"
        ? override
        : retainReward
          ? previous.rate
          : await cardRate(tx, owner, supplier, card, total);
    const cashback =
      mode === "amount"
        ? override
        : retainReward
          ? previous.cashback
          : cashbackCents(total, rate);
    const file = invoice(input.invoice);
    const [order] = previous
      ? await tx`UPDATE purchases SET supplier=${supplier},card=${card},former_card=NULL,former_card_name=NULL,reference=${reference},day=${day},
          adjustments=${tx.json(adjustments)},cashback_mode=${mode},cashback_value=${override},total=${total},gift_card=${giftCard},rate=${rate},cashback=${cashback},status=${status},version=version+1,last_edit=${request}
          WHERE owner=${owner} AND id=${previous.id} RETURNING id`
      : await tx`INSERT INTO purchases(owner,supplier,card,reference,day,total,rate,cashback,request_id,status,cashback_mode,cashback_value,adjustments)
          VALUES (${owner},${supplier},${card},${reference},${day},${total},${rate},${cashback},${request},${status},${mode},${override},${tx.json(adjustments)}) RETURNING id`;
    const oldLots = previous
      ? await tx`SELECT l.*, least((select min(day)::text from inventory_losses where lot=l.id and undone_at is null),(
      SELECT min(s.day)::text FROM allocations a JOIN sale_lines sl ON sl.id=a.line JOIN sales s ON s.id=sl.sale WHERE a.lot=l.id
      )) AS first_sale FROM lots l WHERE l.owner=${owner} AND l.purchase=${order.id}`
      : [];
    for (const lot of oldLots) {
      const item = items.find((i) => i.product === lot.product);
      const sold =
        previous.status === "Received" ? lot.quantity - lot.remaining : 0;
      if (
        sold &&
        (status !== "Received" ||
          !item ||
          item.quantity < sold ||
          day > lot.first_sale)
      )
        fail(
          "This lot supplies existing purchaser orders or recorded losses. Keep those units received by their earliest use.",
          409,
        );
      if (!item) {
        await tx`DELETE FROM lots WHERE id=${lot.id}`;
        continue;
      }
      await tx`UPDATE lots SET quantity=${item.quantity},remaining=${status === "Received" ? item.quantity - sold : 0},
        cost=${item.price} WHERE id=${lot.id}`;
      if (sold && Number(lot.cost) !== item.price) {
        // A corrected invoice cost follows its allocated units into historical gross profit.
        await tx`UPDATE allocations SET unit_cost=${item.price} WHERE lot=${lot.id}`;
        await tx`UPDATE sale_lines sl SET cost=(SELECT sum(a.quantity*a.unit_cost) FROM allocations a WHERE a.line=sl.id)
          WHERE sl.id IN (SELECT line FROM allocations WHERE lot=${lot.id})`;
        await tx`UPDATE sales s SET cost=(SELECT sum(sl.cost) FROM sale_lines sl WHERE sl.sale=s.id)
          WHERE s.id IN (SELECT sl.sale FROM sale_lines sl JOIN allocations a ON a.line=sl.id WHERE a.lot=${lot.id})`;
      }
    }
    for (const i of items.filter(
      (i) => !oldLots.some((lot) => lot.product === i.product),
    ))
      await tx`INSERT INTO lots(owner,product,purchase,quantity,remaining,cost) VALUES (${owner},${i.product},${order.id},${i.quantity},${status === "Received" ? i.quantity : 0},${i.price})`;
    if (file)
      await tx`INSERT INTO invoices VALUES (${owner},${order.id},${file.name},${file.mime},${file.content})
        ON CONFLICT(purchase) DO UPDATE SET filename=excluded.filename,mime=excluded.mime,content=excluded.content`;
    return order.id as string;
  }
  let customer: string;
  if (input.customer) {
    customer = uuid(input.customer);
    if (
      !(
        await tx`SELECT id FROM customers WHERE owner=${owner} AND id=${customer}`
      ).length
    )
      fail("Choose a customer in this workspace.");
  } else {
    const [created] =
      await tx`INSERT INTO customers(owner,name,website) VALUES (${owner},${value(input.customerName, "customer name")},${website(input.customerWebsite)}) RETURNING id`;
    customer = created.id;
  }
  const payment = previous?.payment ?? "Pending";
  if (input.payment !== undefined && input.payment !== payment)
    fail("Purchaser payments are set by completing a payout.");
  if (
    previous &&
    customer !== previous.customer &&
    (
      await tx`SELECT 1 FROM payout_orders WHERE owner=${owner} AND sale=${previous.id}`
    ).length
  )
    fail("Remove this order from its payout before changing the purchaser.");
  const [sale] = previous
    ? await tx`UPDATE sales SET customer=${customer},day=${day},payment=${payment},total=${total},adjustments=${tx.json(adjustments)},
        version=version+1,last_edit=${request} WHERE owner=${owner} AND id=${previous.id} RETURNING id`
    : await tx`INSERT INTO sales(owner,customer,day,payment,total,cost,request_id,adjustments)
        VALUES (${owner},${customer},${day},${payment},${total},0,${request},${tx.json(adjustments)}) RETURNING id`;
  const retained = new Set<string>();
  let orderCost = 0;
  if (previous) {
    const oldLines =
      await tx`SELECT * FROM sale_lines WHERE owner=${owner} AND sale=${sale.id}`;
    for (const line of oldLines) {
      const item = items.find((i) => i.product === line.product);
      if (
        item &&
        item.quantity === line.quantity &&
        day === previous.order_day
      ) {
        await tx`UPDATE sale_lines SET price=${item.price} WHERE id=${line.id}`;
        retained.add(item.product);
        orderCost += Number(line.cost);
      } else {
        await tx`UPDATE lots l SET remaining=l.remaining+a.quantity FROM allocations a WHERE a.line=${line.id} AND a.lot=l.id`;
        await tx`DELETE FROM allocations WHERE line=${line.id}`;
        await tx`DELETE FROM sale_lines WHERE id=${line.id}`;
      }
    }
  }
  for (const item of items.filter((i) => !retained.has(i.product))) {
    const lots =
      await tx`SELECT l.id,l.remaining,l.cost FROM lots l JOIN purchases p ON p.id=l.purchase
      WHERE l.owner=${owner} AND l.product=${item.product} AND l.remaining>0 AND p.status='Received' AND p.day<=${day}
      ORDER BY l.cost,p.day,p.created,l.id FOR UPDATE OF l`;
    const available = lots.reduce((n, l) => n + l.remaining, 0);
    if (available < item.quantity)
      fail(
        "Inventory changed or is insufficient. Available on this date: " +
          available +
          ". Review the quantity and try again.",
        409,
      );
    const [line] =
      await tx`INSERT INTO sale_lines(owner,sale,product,quantity,price,cost)
      VALUES (${owner},${sale.id},${item.product},${item.quantity},${item.price},0) RETURNING id`;
    let needed = item.quantity,
      cost = 0;
    for (const lot of lots) {
      const take = Math.min(needed, lot.remaining);
      await tx`UPDATE lots SET remaining=remaining-${take} WHERE id=${lot.id} AND owner=${owner}`;
      await tx`INSERT INTO allocations VALUES (${owner},${line.id},${lot.id},${take},${lot.cost})`;
      cost += take * Number(lot.cost);
      needed -= take;
      if (!needed) break;
    }
    await tx`UPDATE sale_lines SET cost=${cost} WHERE id=${line.id} AND owner=${owner}`;
    orderCost += cost;
  }
  await tx`UPDATE sales SET cost=${orderCost} WHERE id=${sale.id} AND owner=${owner}`;
  return sale.id as string;
}
export async function mutate(owner: string, input: Input) {
  return db().begin(async (tx) => {
    // Serialize a workspace's writes. Concurrent requests then see committed stock and retry keys.
    await tx`SELECT id FROM accounts WHERE id=${owner} FOR UPDATE`;
    switch (input.action) {
      case "purchase":
      case "sale":
        return saveOrder(tx, owner, input, input.action === "purchase");
      case "product": {
        const upc = value(input.upc, "UPC", 14);
        if (!/^\d{8,14}$/.test(upc)) fail("Enter an 8–14 digit product code.");
        const price = integer(input.price, 0, maxPrice, "price");
        if (input.id) {
          const id = uuid(input.id);
          const [old] =
            await tx`SELECT price FROM products WHERE owner=${owner} AND id=${id}`;
          if (!old) fail("Product unavailable.", 404);
          await tx`UPDATE products SET name=${value(input.name, "product name")},upc=${upc},price=${price} WHERE id=${id}`;
          if (Number(old.price) !== price)
            await tx`INSERT INTO prices(owner,product,price) VALUES(${owner},${id},${price})`;
          return id;
        }
        const [p] =
          await tx`INSERT INTO products(owner,name,upc,price) VALUES (${owner},${value(input.name, "product name")},${upc},${price}) RETURNING id`;
        await tx`INSERT INTO prices(owner,product,price) VALUES (${owner},${p.id},${price})`;
        return p.id as string;
      }
      case "price": {
        const id = uuid(input.id),
          price = integer(input.price, 0, maxPrice, "price");
        const [p] =
          await tx`SELECT price FROM products WHERE owner=${owner} AND id=${id}`;
        if (!p) fail("Product unavailable.", 404);
        if (Number(p.price) !== price) {
          await tx`UPDATE products SET price=${price} WHERE owner=${owner} AND id=${id}`;
          await tx`INSERT INTO prices(owner,product,price) VALUES (${owner},${id},${price})`;
        }
        return id;
      }
      case "finance": {
        const kind = oneOf(input.kind, ["bank", "card", "payout"]);
        if (kind === "payout") return savePayout(tx, owner, input);
        const name = value(input.name, "account name");
        const balance = integer(input.balance, -1e13, 1e13, "balance");
        if (input.id) {
          const [f] =
            await tx`UPDATE finances SET name=${name},balance=${balance} WHERE owner=${owner} AND id=${uuid(input.id)} AND kind=${kind} RETURNING id`;
          return (
            (f?.id as string) || fail("Financial record unavailable.", 404)
          );
        }
        const [f] =
          await tx`INSERT INTO finances(owner,kind,name,balance) VALUES (${owner},${kind},${name},${balance}) RETURNING id`;
        return f.id as string;
      }
      case "purchaser": {
        const name = value(input.name, "purchaser name");
        const url = website(input.website);
        const [customer] = input.id
          ? await tx`UPDATE customers SET name=${name},website=${url} WHERE owner=${owner} AND id=${uuid(input.id)} RETURNING id`
          : await tx`INSERT INTO customers(owner,name,website) VALUES (${owner},${name},${url}) RETURNING id`;
        if (!customer) fail("Purchaser unavailable.", 404);
        if (input.id) await tx`SELECT renumber_payouts(${owner},${customer.id},NULL)`;
        return customer.id as string;
      }
      case "supplier": {
        if (input.id) {
          const [s] =
            await tx`UPDATE suppliers SET name=${value(input.name, "supplier name")},website=${website(input.website)} WHERE owner=${owner} AND id=${uuid(input.id)} RETURNING id`;
          return (s?.id as string) || fail("Supplier unavailable.", 404);
        }
        const [s] =
          await tx`INSERT INTO suppliers(owner,name,website) VALUES (${owner},${value(input.name, "supplier name")},${website(input.website)}) RETURNING id`;
        return s.id as string;
      }
      case "reward": {
        const card = uuid(input.card);
        const scope = oneOf(input.scope ?? "supplier", [
          "default",
          "threshold",
          "remove-threshold",
          "supplier",
          "inherit",
        ]);
        await ensureCard(tx, owner, card);
        const removing = ["inherit", "remove-threshold"].includes(scope);
        const rate = removing
          ? 0
          : integer(input.rate, 0, 10000, "cashback rate");
        if (scope === "default") {
          await tx`UPDATE finances SET default_rate=${rate} WHERE owner=${owner} AND id=${card}`;
          return card;
        }
        if (scope === "threshold" || scope === "remove-threshold") {
          const threshold = removing
            ? null
            : integer(input.thresholdCents, 0, 1e15, "purchase threshold");
          await tx`UPDATE finances SET threshold_cents=${threshold}, threshold_rate=${removing ? null : rate}
            WHERE owner=${owner} AND id=${card}`;
          return card;
        }
        const supplier = uuid(input.supplier);
        const [merchant] =
          await tx`SELECT id FROM suppliers WHERE owner=${owner} AND id=${supplier}`;
        if (!merchant) fail("Supplier unavailable.", 404);
        if (scope === "inherit") {
          await tx`DELETE FROM rewards WHERE owner=${owner} AND supplier=${supplier} AND card=${card}`;
          return supplier;
        }
        await tx`INSERT INTO rewards VALUES (${owner},${supplier},${card},${rate}) ON CONFLICT(owner,supplier,card) DO UPDATE SET rate=excluded.rate`;
        return supplier;
      }
      case "loss": {
        const requestId = uuid(input.requestId);
        const [prior] =
          await tx`SELECT id FROM inventory_losses WHERE owner=${owner} AND request_id=${requestId}`;
        if (prior) return prior.id;
        const day = date(input.day);
        const quantity = integer(input.quantity, 1, 100000, "lost quantity");
        const note = input.note ? value(input.note, "loss note", 500) : "";
        const [lot] =
          await tx`SELECT l.id,l.product,l.remaining,l.cost,p.name,p.upc,b.reference,b.day::text AS received
          FROM lots l JOIN products p ON p.id=l.product JOIN purchases b ON b.id=l.purchase
          WHERE l.owner=${owner} AND l.product=${uuid(input.product)} AND l.purchase=${uuid(input.purchase)} AND b.status='Received' FOR UPDATE OF l`;
        if (!lot || quantity > lot.remaining)
          fail("There are not enough remaining units in this lot.", 409);
        if (day < lot.received || day > today())
          fail("Choose a loss date between receipt and today.");
        await tx`UPDATE lots SET remaining=remaining-${quantity} WHERE id=${lot.id}`;
        const [loss] =
          await tx`INSERT INTO inventory_losses(owner,request_id,lot,product_id,product_name,upc,reference,quantity,unit_cost,day,note)
          VALUES(${owner},${requestId},${lot.id},${lot.product},${lot.name},${lot.upc},${lot.reference},${quantity},${lot.cost},${day},${note}) RETURNING id`;
        return loss.id;
      }
      case "undo-loss": {
        const id = uuid(input.id);
        const [loss] =
          await tx`SELECT lot,outstanding FROM inventory_loss_balances WHERE owner=${owner} AND id=${id}`;
        if (!loss) fail("Inventory loss unavailable.", 404);
        // A previously opened client can still submit its original full-restore action.
        const fullRestore =
          input.quantity === undefined && input.requestId === undefined;
        const quantity = fullRestore
          ? loss.outstanding
          : integer(input.quantity, 1, 100000, "restore quantity");
        const requestId = fullRestore ? null : uuid(input.requestId);
        if (requestId) {
          const [prior] =
            await tx`SELECT quantity FROM inventory_loss_restores WHERE loss=${id} AND request_id=${requestId}`;
          if (prior) {
            if (prior.quantity !== quantity)
              fail(
                "This restore was already submitted with a different quantity.",
                409,
              );
            return id;
          }
        }
        if (fullRestore && quantity === 0) return id;
        if (quantity > loss.outstanding)
          fail(
            `Only ${loss.outstanding} units remain lost. Review the quantity and try again.`,
            409,
          );
        if (loss.lot === null)
          fail("The original supplier lot was deleted.", 409);
        const restored =
          await tx`UPDATE lots l SET remaining=l.remaining+${quantity}
          FROM purchases p WHERE l.owner=${owner} AND l.id=${loss.lot} AND p.id=l.purchase
          AND p.owner=l.owner AND p.status='Received' AND l.quantity-l.remaining>=${quantity}
          RETURNING l.id`;
        if (!restored.length)
          fail("The original lot cannot accept these units.", 409);
        await tx`INSERT INTO inventory_loss_restores(loss,request_id,quantity)
          VALUES(${id},COALESCE(${requestId}::uuid,gen_random_uuid()),${quantity})`;
        if (quantity === loss.outstanding)
          await tx`UPDATE inventory_losses SET undone_at=now() WHERE owner=${owner} AND id=${id}`;
        return id;
      }
      case "status": {
        const id = uuid(input.id);
        const status = oneOf(input.status, ["Ordered", "Received"]);
        const [p] =
          await tx`SELECT status,version FROM purchases WHERE owner=${owner} AND id=${id}`;
        if (!p) fail("Order unavailable.", 404);
        if (p.status === status) return id;
        if (input.version !== p.version)
          fail("Order changed. Refresh and try again.", 409);
        if (
          status === "Ordered" &&
          (
            await tx`SELECT 1 FROM lots WHERE purchase=${id} AND remaining<quantity`
          ).length
        )
          fail(
            "This lot supplies existing purchaser orders or recorded losses.",
            409,
          );
        await tx`UPDATE lots SET remaining=CASE WHEN ${status}='Received' THEN quantity ELSE 0 END WHERE purchase=${id}`;
        await tx`UPDATE purchases SET status=${status},version=version+1,last_edit=NULL WHERE id=${id}`;
        return id;
      }
      case "delete-preview":
      case "delete":
        return deleteRecord(tx, owner, input);
      case "repair-card":
      case "repair-payout":
      case "repair-payment":
      case "repair-duplicate":
        return repair(tx, owner, input);
      default:
        return fail("Unknown action.");
    }
  });
}
