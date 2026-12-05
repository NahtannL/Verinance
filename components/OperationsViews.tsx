"use client";
import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Store,
  Users,
} from "lucide-react";
import {
  currency,
  grossOrderTotal,
  shortDate,
  pacificZone,
  number,
  type Order,
  type Workspace,
} from "../lib/model";
import { partyName, Status } from "./Common";
import Dropdown, { choices } from "./Dropdown";

const compare = new Intl.Collator("en", { numeric: true, sensitivity: "base" })
  .compare;
export function OrderLink({ order }: { order: Order }) {
  return (
    <Link
      className="record-link"
      href={
        "/" +
        (order.kind === "purchase" ? "suppliers" : "purchasers") +
        "?order=" +
        encodeURIComponent(order.id)
      }
    >
      {order.reference}
    </Link>
  );
}

export function OrderRows({
  orders,
  data,
}: {
  orders: Order[];
  data: Workspace;
}) {
  return orders.length ? (
    orders.map((o) => (
      <div className="detail-row" key={o.id}>
        <div>
          <OrderLink order={o} />
          <small>
            {partyName(data, o)} · {shortDate(o.day)}
          </small>
        </div>
        <div className="right">
          <strong>{currency(grossOrderTotal(o))}</strong>
          <small>{o.payment}</small>
          {o.kind === "purchase" && (
            <small>Cashback {currency(o.cashback)}</small>
          )}
        </div>
      </div>
    ))
  ) : (
    <p className="empty">No orders yet.</p>
  );
}

function OrderGroup({
  name,
  orders,
  purchase,
  onOpen,
  onProfile,
  onStatus,
  summary,
}: {
  summary: string;
  onProfile: () => void;
  onStatus: (o: Order, status: string) => Promise<void>;
  name: string;
  orders: Order[];
  purchase: boolean;
  onOpen: (o: Order) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [key, setKey] = useState("Date");
  const [descending, setDescending] = useState(true);
  const field = (o: Order) =>
    key === "Date" ? o.day : key === "Order" ? o.reference : o.payment;
  const sorted = orders.toSorted(
    (a, b) =>
      compare(field(a), field(b)) * (descending ? -1 : 1) ||
      b.day.localeCompare(a.day) ||
      compare(a.reference, b.reference),
  );
  const Icon = purchase ? Store : Users;
  return (
    <section className="panel order-group" aria-label={name}>
      <div className="panel-heading group-heading">
        <div className="heading-icon">
          <span className="tile-icon">
            <Icon size={19} />
          </span>
          <div>
            <h2>
              <button className="profile-name" onClick={onProfile}>
                {name}
              </button>
            </h2>
            <small>
              {number(orders.length)} {orders.length === 1 ? "order" : "orders"}{" "}
              · {summary}
            </small>
          </div>
        </div>
        <button
          className="icon-btn"
          aria-label={(expanded ? "Collapse " : "Expand ") + name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
        </button>
      </div>
      {expanded &&
        (sorted.length ? (
          <div className="table-wrap group-table">
            <table>
              <thead>
                <tr>
                  {["Order", "Date", "Status"].map((col) => {
                    const active = col === key;
                    const Icon = active
                      ? descending
                        ? ArrowDown
                        : ArrowUp
                      : ArrowUpDown;
                    return (
                      <th
                        key={col}
                        scope="col"
                        aria-sort={
                          active
                            ? descending
                              ? "descending"
                              : "ascending"
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          className="sort-heading"
                          onClick={() => {
                            setDescending(
                              active ? !descending : col === "Date",
                            );
                            setKey(col);
                          }}
                        >
                          {col}
                          <Icon size={13} aria-hidden="true" />
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="right">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <button className="record-link" onClick={() => onOpen(o)}>
                        {o.reference}
                      </button>
                    </td>
                    <td>{shortDate(o.day)}</td>
                    <td>
                      {purchase ? (
                        <Dropdown
                          label={"Status for " + o.reference}
                          value={o.payment}
                          choices={choices(["Ordered", "Received"])}
                          searchable={false}
                          onChange={(v) => void onStatus(o, v)}
                        />
                      ) : (
                        <Status text={o.payment} />
                      )}
                    </td>
                    <td className="right amount">{currency(grossOrderTotal(o))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">No orders yet.</p>
        ))}
    </section>
  );
}
export function OrderGroups({
  data,
  purchase,
  query,
  onOpen,
  onProfile,
  onStatus,
}: {
  onProfile: (id: string) => void;
  onStatus: (o: Order, status: string) => Promise<void>;
  data: Workspace;
  purchase: boolean;
  query: string;
  onOpen: (o: Order) => void;
}) {
  const parties = purchase ? data.suppliers : data.customers;
  const matching = parties
    .map((p) => ({
      party: p,
      all: data.orders.filter(
        (o) => o.kind === (purchase ? "purchase" : "sale") && o.party === p.id,
      ),
      orders: data.orders.filter(
        (o) =>
          o.kind === (purchase ? "purchase" : "sale") &&
          o.party === p.id &&
          [p.name, p.website, o.reference, o.payment].some((v) =>
            v.toLowerCase().includes(query),
          ),
      ),
    }))
    .filter(
      (g) =>
        g.orders.length ||
        [g.party.name, g.party.website].some((v) =>
          v.toLowerCase().includes(query),
        ),
    );
  return (
    <div className="order-groups">
      {matching.length ? (
        matching.map(({ party, orders, all }) => (
          <OrderGroup
            key={party.id}
            name={party.name}
            onProfile={() => onProfile(party.id)}
            onStatus={onStatus}
            summary={
              currency(
                all.reduce(
                  (sum, o) => sum + (purchase ? o.cashback : grossOrderTotal(o)),
                  0,
                ),
              ) + (purchase ? " cashback" : " revenue")
            }
            orders={orders}
            purchase={purchase}
            onOpen={onOpen}
          />
        ))
      ) : (
        <p className="panel empty">No matching orders.</p>
      )}
    </div>
  );
}

function liveLots(data: Workspace) {
  return data.orders
    .filter((o) => o.kind === "purchase" && o.payment === "Received")
    .flatMap((order) =>
      order.items
        .filter((i) => (i.remaining ?? 0) > 0)
        .map((item) => ({ order, item })),
    );
}
export function StockDetail({ data, id }: { data: Workspace; id: string }) {
  const lots = liveLots(data)
    .filter((l) => l.item.product === id)
    .sort(
      (a, b) =>
        a.item.price - b.item.price || a.order.day.localeCompare(b.order.day),
    );
  return (
    <>
      <div className="detail-summary">
        <div>
          <small>Available units</small>
          <strong>
            {number(lots.reduce((sum, l) => sum + l.item.remaining!, 0))}
          </strong>
        </div>
        <div>
          <small>Lowest unit cost</small>
          <strong>{lots.length ? currency(lots[0].item.price) : "—"}</strong>
        </div>
      </div>
      <h3>Supplier orders with stock</h3>
      {lots.length ? (
        lots.map(({ order, item }) => (
          <div className="detail-row" key={order.id}>
            <div>
              <OrderLink order={order} />
              <small>
                {partyName(data, order)} · {shortDate(order.day)}
              </small>
            </div>
            <div className="right">
              <strong>{currency(item.price)} / unit</strong>
              <small>{number(item.remaining!)} available</small>
            </div>
          </div>
        ))
      ) : (
        <p className="empty">No remaining stock.</p>
      )}
    </>
  );
}
export function ProductTable({
  data,
  inventory,
  query,
  onOpen,
}: {
  data: Workspace;
  inventory: boolean;
  query: string;
  onOpen: (id: string) => void;
}) {
  const prices = new Map<string, { quantity: number; lowest: number }>();
  for (const { item } of liveLots(data)) {
    const prev = prices.get(item.product);
    prices.set(item.product, {
      quantity: (prev?.quantity ?? 0) + item.remaining!,
      lowest: Math.min(prev?.lowest ?? Infinity, item.price),
    });
  }
  const rows = data.products
    .filter(
      (p) =>
        (!inventory || prices.has(p.id)) &&
        (p.name + " " + p.upc).toLowerCase().includes(query),
    )
    .map((p) => ({
      ...p,
      qty: prices.get(p.id)?.quantity ?? 0,
      value: inventory ? prices.get(p.id)!.lowest : p.price,
    }));
  return (
    <CatalogTable
      rows={rows}
      unitsLabel="Available units"
      priceLabel={inventory ? "Price" : "Current price"}
      onOpen={onOpen}
      empty={inventory ? "No matching stock on hand." : "No matching products."}
    />
  );
}

export function CatalogTable({
  rows,
  unitsLabel,
  priceLabel,
  onOpen,
  empty,
  details,
}: {
  rows: { id: string; name: string; upc: string; qty: number; value: number }[];
  unitsLabel: string;
  priceLabel: string;
  onOpen: (id: string) => void;
  empty: string;
  details?: { id: string | null; content: ReactNode };
}) {
  const [key, setKey] = useState("Product");
  const [desc, setDesc] = useState(false);
  const sorted = rows.toSorted(
    (a, b) =>
      (key === "Product"
        ? compare(a.name, b.name)
        : key === "UPC"
          ? a.upc.localeCompare(b.upc)
          : key === unitsLabel
            ? a.qty - b.qty
            : a.value - b.value) * (desc ? -1 : 1) ||
      compare(a.name, b.name) ||
      a.upc.localeCompare(b.upc),
  );
  return (
    <>
      <div className="table-wrap catalog-table">
        <table>
          <thead>
            <tr>
              {["Product", "UPC", unitsLabel, priceLabel].map((col, index) => {
                const Icon =
                  key !== col ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={col}
                    scope="col"
                    className={index === 3 ? "right" : undefined}
                    aria-sort={
                      key === col ? (desc ? "descending" : "ascending") : "none"
                    }
                  >
                    <button
                      className="sort-heading"
                      onClick={() => {
                        setDesc(key === col ? !desc : false);
                        setKey(col);
                      }}
                    >
                      {col}
                      <Icon size={13} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <Fragment key={p.id}>
                <tr>
                  <td>
                    <button
                      type="button"
                      className={
                        details ? "record-link loss-toggle" : "record-link"
                      }
                      aria-expanded={details ? details.id === p.id : undefined}
                      onClick={() => onOpen(p.id)}
                    >
                      {details &&
                        (details.id === p.id ? (
                          <ChevronDown size={15} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={15} aria-hidden="true" />
                        ))}
                      {p.name}
                    </button>
                  </td>
                  <td>{p.upc}</td>
                  <td>{number(p.qty)}</td>
                  <td className="right amount">{currency(p.value)}</td>
                </tr>
                {details?.id === p.id && (
                  <tr>
                    <td colSpan={4}>{details.content}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty">{empty}</p>}
    </>
  );
}

export function PriceHistoryChart({
  history,
}: {
  history: Workspace["prices"];
}) {
  if (!history.length) return null;
  const points = history.toSorted((a, b) =>
    a.recorded.localeCompare(b.recorded),
  );
  const first = Date.parse(points[0].recorded),
    last = Date.parse(points[points.length - 1].recorded);
  let low = points[0].price,
    high = low;
  for (const p of points) {
    low = Math.min(low, p.price);
    high = Math.max(high, p.price);
  }
  const xy = points.map((p) => ({
    x:
      last === first
        ? 160
        : 10 + ((Date.parse(p.recorded) - first) / (last - first)) * 300,
    y: high === low ? 34 : 60 - ((p.price - low) / (high - low)) * 52,
  }));
  return (
    <figure className="price-chart">
      <svg
        viewBox="0 0 320 68"
        role="img"
        aria-label={
          "Product price history, " +
          points.length +
          " price " +
          (points.length === 1 ? "record" : "records") +
          ", " +
          currency(low) +
          " to " +
          currency(high)
        }
      >
        <path d="M10 60H310 M10 34H310 M10 8H310" className="chart-grid" />
        <polyline
          points={xy.map((p) => p.x + "," + p.y).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        {xy.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="3" fill="currentColor">
            <title>
              {new Date(points[i].recorded).toLocaleDateString("en-US", {
                timeZone: pacificZone,
              })}{" "}
              · {currency(points[i].price)}
            </title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <span>{shortDate(points[0].recorded.slice(0, 10))}</span>
        <span>
          {currency(low)} – {currency(high)}
        </span>
      </figcaption>
    </figure>
  );
}
