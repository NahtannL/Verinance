"use client";
import { useState } from "react";
import {
  Landmark,
  CreditCard,
  Hourglass,
  Plus,
  Search,
  SlidersHorizontal,
  ListOrdered,
} from "lucide-react";
import {
  currency,
  grossOrderTotal,
  rewardFor,
  number,
  stock,
  shortDate,
  pacificZone,
  type Workspace,
  type Order,
  type Finance,
} from "../lib/model";
import OrderAmounts from "./OrderAmounts";
import LostInventory from "./LostInventory";
import type { Section } from "../lib/sections";
import type { FormMode } from "./Forms";
import {
  OrderGroups,
  ProductTable,
  StockDetail,
  OrderLink,
  PriceHistoryChart,
  OrderRows,
} from "./OperationsViews";
import { partyName, Status } from "./Common";
export type Detail = {
  type: "product" | "supplier" | "purchaser" | "order" | "card" | "stock";
  id: string;
};
type Actions = {
  edit: (mode: FormMode) => void;
  open: (record: Detail) => void;
};
function PayoutGroups({
  payouts,
  data,
  edit,
}: {
  payouts: Finance[];
  data: Workspace;
  edit: Actions["edit"];
}) {
  const customers = new Map(data.customers.map((c) => [c.id, c.name]));
  const groups = new Map<string, { name: string; payouts: Finance[] }>();
  for (const f of payouts) {
    const name =
      customers.get(f.payoutCustomer ?? "") ||
      f.purchaserSnapshot ||
      "Unassigned";
    const key = f.payoutCustomer ?? "historical:" + name;
    const group = groups.get(key) ?? { name, payouts: [] };
    group.payouts.push(f);
    groups.set(key, group);
  }
  return [...groups]
    .sort(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([key, group]) => (
      <details className="payout-group" key={key}>
        <summary>
          {group.name} <small>({group.payouts.length})</small>
          {group.payouts.some((f) => !f.completedOn && !f.expectedOn) && (
            <small> · Expected date needed</small>
          )}
        </summary>
        {group.payouts
          .sort(
            (a, b) =>
              (a.payoutNumber ?? Infinity) - (b.payoutNumber ?? Infinity) ||
              a.name.localeCompare(b.name, undefined, { numeric: true }),
          )
          .map((f) => (
            <button
              className="finance-row"
              key={f.id}
              onClick={() =>
                edit({ type: "finance", id: f.id, kind: "payout" })
              }
            >
              <span>
                {f.name}
                <small className="payout-info">
                  {[
                    f.completedOn
                      ? "Completed · " + shortDate(f.completedOn)
                      : f.expectedOn
                        ? "Expected · " + shortDate(f.expectedOn)
                        : "Expected date needed",
                    f.bankName,
                    f.saleIds?.length
                      ? f.saleIds.length +
                        (f.saleIds.length === 1
                          ? " linked order"
                          : " linked orders")
                      : "Manual amount",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              <strong>{currency(f.balance)}</strong>
            </button>
          ))}
      </details>
    ));
}

export function Records({
  data,
  section,
  refresh,
  onStatus,
  edit,
  open,
}: {
  data: Workspace;
  section: Section;
  refresh: () => Promise<void>;
  onStatus: (o: Order, status: string) => Promise<void>;
} & Actions) {
  const [query, setQuery] = useState("");
  const [inventoryView, setInventoryView] = useState("Available");
  if (section === "financials" || section === "payouts")
    return (
      <div className="finance-grid">
        {(
          [
            { kind: "bank", title: "Bank balances", Icon: Landmark },
            { kind: "payout", title: "Pending payouts", Icon: Hourglass },
            { kind: "payout", title: "Completed payouts", Icon: Landmark },
            { kind: "card", title: "Credit cards", Icon: CreditCard },
          ] as const
        )
          .filter((c) => (c.kind === "payout") === (section === "payouts"))
          .map(({ kind, title, Icon }) => {
            const list = data.finances.filter(
              (f) =>
                f.kind === kind &&
                (kind !== "payout" ||
                  !!f.completedOn === (title === "Completed payouts")),
            );
            return (
              <section
                className={"panel finance-panel finance-" + kind}
                key={title}
              >
                <div className="panel-heading">
                  <span className="tile-icon">
                    <Icon size={20} />
                  </span>
                  {title !== "Completed payouts" && (
                    <button
                      aria-label={
                        kind === "payout"
                          ? "Add payouts"
                          : "Add " + title.toLowerCase()
                      }
                      className="icon-btn"
                      onClick={() => edit({ type: "finance", kind })}
                    >
                      <Plus size={18} />
                    </button>
                  )}
                </div>
                <h2>{title}</h2>
                <strong className="balance">
                  {currency(list.reduce((sum, x) => sum + x.balance, 0))}
                </strong>
                <div className={kind === "card" ? "credit-list" : undefined}>
                  {kind === "payout" ? (
                    <PayoutGroups payouts={list} data={data} edit={edit} />
                  ) : (
                    list.map((f) => {
                      const orderCount =
                        kind === "card"
                          ? data.orders.filter(
                              (o) => o.kind === "purchase" && o.card === f.id,
                            ).length
                          : 0;
                      return (
                        <div
                          key={f.id}
                          className={
                            kind === "card" ? "credit-account" : undefined
                          }
                        >
                          <button
                            className="finance-row"
                            onClick={() =>
                              edit({ type: "finance", id: f.id, kind })
                            }
                          >
                            <span>{f.name}</span>
                            <strong>{currency(f.balance)}</strong>
                          </button>
                          {kind === "card" && (
                            <div className="credit-actions">
                              <button
                                className="secondary"
                                aria-label={"View orders for " + f.name}
                                onClick={() => open({ type: "card", id: f.id })}
                              >
                                <ListOrdered size={15} />
                                {orderCount}{" "}
                                {orderCount === 1 ? "order" : "orders"}
                              </button>
                              <button
                                className="secondary"
                                aria-label={"Edit rewards for " + f.name}
                                onClick={() =>
                                  edit({ type: "reward", cardId: f.id })
                                }
                              >
                                <SlidersHorizontal size={15} />
                                Edit rewards
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {!list.length && <p className="empty">No records yet.</p>}
                </div>
              </section>
            );
          })}
      </div>
    );
  const filter = query.trim().toLowerCase();
  const grouped = section === "suppliers" || section === "purchasers";
  const catalog = section === "products" || section === "inventory";
  const search = (
    <div className="record-tools">
      <label className="search">
        <Search size={17} />
        <input
          aria-label="Search records"
          placeholder={
            "Search " +
            (catalog ? "products or UPC" : grouped ? "orders" : section)
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
    </div>
  );
  if (grouped)
    return (
      <>
        {search}
        <OrderGroups
          data={data}
          purchase={section === "suppliers"}
          onProfile={(id) =>
            open({
              type: section === "suppliers" ? "supplier" : "purchaser",
              id,
            })
          }
          onStatus={onStatus}
          query={filter}
          onOpen={(o) => open({ type: "order", id: o.id })}
        />
      </>
    );
  return (
    <section className="panel records">
      {section === "inventory" && (
        <div className="inventory-switch" aria-label="Inventory views">
          {["Available", "Lost"].map((v) => (
            <button
              key={v}
              className="secondary"
              aria-pressed={inventoryView === v}
              onClick={() => setInventoryView(v)}
            >
              {v}
            </button>
          ))}
        </div>
      )}
      {search}
      {section === "inventory" && inventoryView === "Lost" ? (
        <LostInventory data={data} query={filter} refresh={refresh} />
      ) : (
        <ProductTable
          data={data}
          inventory={section === "inventory"}
          query={filter}
          onOpen={(id) =>
            open({ type: section === "inventory" ? "stock" : "product", id })
          }
        />
      )}
    </section>
  );
}
function OrderDetails({
  o,
  data,
  edit,
}: {
  o: Order;
  data: Workspace;
  edit: Actions["edit"];
}) {
  const purchase = o.kind === "purchase";
  const customer = data.customers.find((c) => c.id === o.party);
  return (
    <>
      <div className="detail-summary">
        <div>
          <small>{purchase ? "Supplier" : "Customer"}</small>
          <strong>{partyName(data, o)}</strong>
          {!purchase && customer?.website && (
            <a href={customer.website}>{customer.website}</a>
          )}
        </div>
        <div>
          <small>Order date</small>
          <strong>{shortDate(o.day)}</strong>
        </div>
        <div>
          <small>Status</small>
          <Status text={o.payment} />
        </div>
      </div>
      <h3>Order items</h3>
      {o.items.map((i) => (
        <div className="detail-row" key={i.product}>
          <div>
            <b>{data.products.find((p) => p.id === i.product)?.name}</b>
            <small>
              {number(i.quantity)} × {currency(i.price)}
            </small>
            {purchase && o.payment === "Received" && (
              <small>{number(i.remaining ?? 0)} units remaining</small>
            )}
            {i.allocations?.map((a, index) => (
              <small key={index}>
                {a.reference} · {a.quantity} at {currency(a.price)} cost
              </small>
            ))}
          </div>
          <strong>{currency(i.quantity * i.price)}</strong>
        </div>
      ))}
      <div className="order-sum">
        <OrderAmounts
          adjustments={o.adjustments ?? []}
          tax={o.tax}
          giftCard={o.giftCard}
          gross={grossOrderTotal(o)}
          total={o.total}
          paid={o.payment === "Paid"}
        />
        {purchase ? (
          <>
            <div>
              Credit card{" "}
              <span>
                {data.finances.find((f) => f.id === o.card)?.name ||
                  "Missing card · " + o.formerCardName}
              </span>
            </div>
            <div>
              {o.cashbackMode === "amount"
                ? "Cashback (exact amount)"
                : "Cashback (" + o.rate / 100 + "%)"}{" "}
              <span>{currency(o.cashback)}</span>
            </div>
          </>
        ) : (
          <>
            <div>
              Cost of goods sold <span>{currency(o.cost)}</span>
            </div>
            <div>
              Gross profit{" "}
              <strong>{currency(grossOrderTotal(o) - o.cost)}</strong>
            </div>
          </>
        )}
      </div>
      {o.invoice && (
        <a className="secondary" href={"/api/invoices/" + o.id}>
          Download {o.invoice}
        </a>
      )}
      <div className="detail-actions">
        <button
          className="primary"
          onClick={() => edit({ type: o.kind, id: o.id })}
        >
          Edit order
        </button>
      </div>
    </>
  );
}
export function RecordDetail({
  detail,
  data,
  edit,
}: {
  detail: Detail;
  data: Workspace;
  edit: Actions["edit"];
}) {
  if (detail.type === "order")
    return (
      <OrderDetails
        o={data.orders.find((o) => o.id === detail.id)!}
        data={data}
        edit={edit}
      />
    );
  if (detail.type === "stock")
    return (
      <>
        <StockDetail data={data} id={detail.id} />
        {(stock(data)[detail.id] ?? 0) > 0 && (
          <button
            className="secondary"
            onClick={() => edit({ type: "loss", id: detail.id })}
          >
            Mark as lost
          </button>
        )}
      </>
    );
  if (detail.type === "card") {
    const orders = data.orders.filter(
      (o) => o.kind === "purchase" && o.card === detail.id,
    );
    return (
      <>
        <div className="detail-summary">
          <div>
            <small>Supplier orders</small>
            <strong>{number(orders.length)}</strong>
          </div>
          <div>
            <small>Order total</small>
            <strong>
              {currency(orders.reduce((sum, o) => sum + grossOrderTotal(o), 0))}
            </strong>
          </div>
          <div>
            <small>Cashback earned</small>
            <strong>
              {currency(orders.reduce((sum, o) => sum + o.cashback, 0))}
            </strong>
          </div>
        </div>
        <h3>Supplier orders</h3>
        <OrderRows data={data} orders={orders} />
      </>
    );
  }
  if (detail.type === "purchaser") {
    const p = data.customers.find((c) => c.id === detail.id)!;
    const orders = data.orders.filter(
      (o) => o.kind === "sale" && o.party === p.id,
    );
    return (
      <>
        {p.website && (
          <p>
            <a href={p.website}>{p.website}</a>
          </p>
        )}
        <div className="detail-summary">
          <div>
            <small>Orders</small>
            <strong>{number(orders.length)}</strong>
          </div>
          <div>
            <small>Revenue</small>
            <strong>
              {currency(orders.reduce((sum, o) => sum + grossOrderTotal(o), 0))}
            </strong>
          </div>
        </div>
        <div className="panel-heading">
          <h3>Purchaser orders</h3>
          <button
            className="secondary"
            onClick={() => edit({ type: "purchaser", id: p.id })}
          >
            Edit purchaser
          </button>
        </div>
        <OrderRows data={data} orders={orders} />
      </>
    );
  }
  if (detail.type === "product") {
    const p = data.products.find((p) => p.id === detail.id)!;
    const related = data.orders.flatMap((order) =>
      order.items
        .filter((item) => item.product === p.id)
        .map((item) => ({ order, item })),
    );
    return (
      <>
        <div className="detail-summary">
          <div>
            <small>UPC</small>
            <strong>{p.upc}</strong>
          </div>
          <div>
            <small>Available units</small>
            <strong>{number(stock(data)[p.id] || 0)}</strong>
          </div>
          <div>
            <small>Current price</small>
            <strong>{currency(p.price)}</strong>
          </div>
        </div>
        <div className="panel-heading">
          <h3>Price history</h3>
          <button
            className="secondary"
            onClick={() => edit({ type: "product", id: p.id })}
          >
            Edit product
          </button>
          <button
            className="secondary"
            onClick={() => edit({ type: "price", id: p.id })}
          >
            Update price
          </button>
        </div>
        <PriceHistoryChart
          history={data.prices.filter((v) => v.product === p.id)}
        />
        {data.prices
          .filter((v) => v.product === p.id)
          .map((v, i) => (
            <div key={i} className="detail-row">
              <span>
                {new Date(v.recorded).toLocaleString("en-US", {
                  timeZone: pacificZone,
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </span>
              <strong>{currency(v.price)}</strong>
            </div>
          ))}
        {(["purchase", "sale"] as const).map((kind) => {
          const matches = related.filter((r) => r.order.kind === kind);
          return (
            <section key={kind}>
              <h3>
                {kind === "purchase" ? "Supplier orders" : "Purchaser orders"}
              </h3>
              {matches.length ? (
                matches.map(({ order, item }) => (
                  <div className="detail-row" key={order.id}>
                    <div>
                      <OrderLink order={order} />
                      <small>
                        {partyName(data, order)} · {shortDate(order.day)}
                      </small>
                    </div>
                    <strong>
                      {number(item.quantity)} × {currency(item.price)}
                    </strong>
                  </div>
                ))
              ) : (
                <p className="empty">
                  No {kind === "purchase" ? "supplier" : "purchaser"} orders for
                  this product.
                </p>
              )}
            </section>
          );
        })}
      </>
    );
  }
  const s = data.suppliers.find((s) => s.id === detail.id)!;
  return (
    <>
      <button
        className="secondary"
        onClick={() => edit({ type: "supplier", id: s.id })}
      >
        Edit supplier
      </button>
      {s.website && (
        <p>
          <a href={s.website}>{s.website}</a>
        </p>
      )}
      <div className="panel-heading">
        <h3>Cashback by card</h3>
        <button
          className="secondary"
          onClick={() => edit({ type: "reward", id: s.id })}
        >
          Set rate
        </button>
      </div>
      {data.finances
        .filter((f) => f.kind === "card")
        .map((f) => {
          const terms = rewardFor(data, s.id, f.id);
          const earned = data.orders
            .filter(
              (o) =>
                o.kind === "purchase" && o.party === s.id && o.card === f.id,
            )
            .reduce((sum, o) => sum + o.cashback, 0);
          return (
            <div className="detail-row" key={f.id}>
              <div>
                <b>{f.name}</b>
                <small>
                  {terms.source} · {currency(earned)} earned
                </small>
                {f.thresholdCents != null && (
                  <small>
                    {f.thresholdRate! / 100}% on orders over{" "}
                    {currency(f.thresholdCents)}
                  </small>
                )}
              </div>
              <strong>{terms.rate / 100}%</strong>
            </div>
          );
        })}
    </>
  );
}
