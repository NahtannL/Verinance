"use client";
import Dropdown, { choices } from "./Dropdown";
import { useState } from "react";
import Link from "next/link";
import {
  Banknote,
  ChartNoAxesCombined,
  Coins,
  Boxes,
  ShoppingBag,
  Truck,
  CalendarDays,
  ChartColumn,
  Package,
} from "lucide-react";
import {
  currency,
  grossOrderTotal,
  number,
  months,
  stock,
  totals,
  shortDate,
  today,
  type Workspace,
  type Order,
} from "../lib/model";
import { partyName, Status } from "./Common";
const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
function Trend({ values }: { values: number[] }) {
  const min = Math.min(...values, 0),
    max = Math.max(...values, 1);
  const points = values.map((v, i) => [
    (i * 82.5) / Math.max(1, values.length - 1),
    36 - ((v - min) / (max - min)) * 29,
  ]);
  const path = points.map((p) => p.join(",")).join(" ");
  return (
    <svg className="trend" viewBox="0 0 86 43" aria-hidden="true">
      <polygon
        points={"0,43 " + path + " 82.5,43"}
        fill="currentColor"
        opacity=".12"
      />
      <polyline
        points={path}
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeWidth="2.1"
      />
    </svg>
  );
}
export function OrdersTable({
  data,
  orders,
  onOpen,
}: {
  data: Workspace;
  orders: Order[];
  onOpen: (o: Order) => void;
}) {
  return !orders.length ? (
    <div className="empty">No orders to show.</div>
  ) : (
    <div className="table-wrap orders-table">
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Supplier / customer</th>
            <th>Date</th>
            <th>Status</th>
            <th className="right">Total</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td>
                <button className="record-link" onClick={() => onOpen(o)}>
                  {o.reference}
                </button>
                <small>
                  {o.kind === "purchase" ? "Supplier order" : "Purchaser order"}
                </small>
              </td>
              <td>{partyName(data, o)}</td>
              <td>{shortDate(o.day)}</td>
              <td>
                <Status text={o.payment} />
              </td>
              <td className="right amount">{currency(grossOrderTotal(o))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Performance({ data, year }: { data: Workspace; year: number }) {
  const [selected, setYear] = useState(year),
    [active, setActive] = useState<number | null>(null);
  const series = months(data, selected);
  const years = Array.from(
    new Set([year, ...data.orders.map((o) => Number(o.day.slice(0, 4)))]),
  ).sort((a, b) => b - a);
  const min = Math.min(0, ...series.map((v) => v.profit)),
    max = Math.max(0, ...series.map((v) => Math.max(v.profit, v.revenue)));
  const stepBase = Math.max(100, (max - min) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(stepBase));
  const step =
    ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= stepBase) || 10) *
    magnitude;
  const top = Math.max(step, Math.ceil(max / step) * step),
    bottom = Math.floor(min / step) * step;
  const ticks = Array.from(
    { length: Math.round((top - bottom) / step) + 1 },
    (_, i) => top - i * step,
  );
  const zero = (top / (top - bottom)) * 100;
  const compact = (v: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(v / 100);
  return (
    <section className="panel performance">
      <div className="panel-heading">
        <div className="heading-icon">
          <ChartColumn size={19} />
          <h2>Financial performance</h2>
        </div>
        <label className="year">
          <CalendarDays size={15} />
          <Dropdown
            label="Chart year"
            choices={choices(years.map(String))}
            value={String(selected)}
            onChange={(v) => {
              setYear(Number(v));
              setActive(null);
            }}
          />
        </label>
      </div>
      <div className="legend">
        <span>
          <i className="revenue-dot" />
          Revenue
        </span>
        <span>
          <i className="profit-dot" />
          Gross profit
        </span>
      </div>
      <div
        className="chart"
        aria-label={"Monthly revenue and gross profit in " + selected}
      >
        <div className="y-labels">
          {ticks.map((t) => (
            <span
              key={t}
              style={{ top: ((top - t) / (top - bottom)) * 100 + "%" }}
            >
              {compact(t)}
            </span>
          ))}
        </div>
        <div className="plot">
          {ticks.map((t) => (
            <i
              key={t}
              className="gridline"
              style={{ top: ((top - t) / (top - bottom)) * 100 + "%" }}
            />
          ))}
          <div className="month-groups">
            {series.map((v, i) => (
              <button
                className={"month " + (active === i ? "active" : "")}
                key={i}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(i)}
                aria-label={
                  monthNames[i] +
                  ", revenue " +
                  currency(v.revenue) +
                  ", gross profit " +
                  currency(v.profit)
                }
              >
                {[v.revenue, v.profit].map((n, j) => (
                  <i
                    key={j}
                    className={"bar " + (j ? "profit" : "revenue")}
                    style={{
                      top:
                        (n >= 0 ? zero - (n / (top - bottom)) * 100 : zero) +
                        "%",
                      height: (Math.abs(n) / (top - bottom)) * 100 + "%",
                    }}
                  />
                ))}
                <span>{monthNames[i]}</span>
              </button>
            ))}
          </div>
          {active !== null && (
            <div className="chart-tip">
              <strong>
                {monthNames[active]} {selected}
              </strong>
              <span>Revenue {currency(series[active].revenue)}</span>
              <span>Gross profit {currency(series[active].profit)}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
export default function Dashboard({
  data,
  year,
  onOpen,
}: {
  data: Workspace;
  year: number;
  onOpen: (o: Order) => void;
}) {
  const t = totals(data),
    m = months(data, year);
  const rewardSeries = Array.from({ length: 12 }, () => 0);
  for (const o of data.orders)
    if (o.kind === "purchase" && Number(o.day.slice(0, 4)) === year)
      rewardSeries[Number(o.day.slice(5, 7)) - 1] += o.cashback;
  const cards = [
    {
      title: "Total revenue",
      val: currency(t.revenue),
      Icon: Banknote,
      cls: "forest",
      series: m.map((v) => v.revenue),
    },
    {
      title: "Gross profit",
      val: currency(t.profit),
      Icon: ChartNoAxesCombined,
      cls: "violet",
      series: m.map((v) => v.profit),
    },
    {
      title: "Cashback earned",
      val: currency(t.cashback),
      Icon: Coins,
      cls: "amber",
      series: rewardSeries,
    },
  ];
  const amounts = stock(data);
  const top = data.products
    .map((p) => ({ ...p, qty: amounts[p.id] || 0 }))
    .filter((p) => p.qty > 0)
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 4);
  const [filter, setFilter] = useState("all");
  return (
    <>
      <div className="metrics">
        {cards.map(({ title, val, Icon, cls, series }) => (
          <div className={"metric " + cls} key={title}>
            <div className="metric-label">
              <span className="tile-icon">
                <Icon size={17} />
              </span>
              {title}
            </div>
            <div className="metric-value">{val}</div>
            <Trend
              values={series.slice(
                0,
                year === Number(today().slice(0, 4))
                  ? Number(today().slice(5, 7))
                  : 12,
              )}
            />
          </div>
        ))}
      </div>
      <div className="counts">
        {[
          {
            label: "Supplier orders",
            n: t.purchases,
            Icon: Truck,
            href: "/suppliers",
          },
          {
            label: "Purchaser orders",
            n: t.sales,
            Icon: ShoppingBag,
            href: "/purchasers",
          },
          {
            label: "Inventory units",
            n: t.units,
            Icon: Boxes,
            href: "/inventory",
          },
        ].map(({ label, n, Icon, href }) => (
          <Link href={href} key={label}>
            <span className="count-icon">
              <Icon size={20} />
            </span>
            <div>
              <span>{label}</span>
              <strong>{number(n)}</strong>
            </div>
          </Link>
        ))}
      </div>
      <div className="insights">
        <Performance data={data} year={year} />
        <section className="panel inventory">
          <div className="panel-heading">
            <div className="heading-icon">
              <Package size={19} />
              <h2>Stock on hand</h2>
            </div>
            <Link className="quiet-link" href="/inventory">
              View all
            </Link>
          </div>
          {top.length ? (
            <div className="stock-list">
              {top.map((p, i) => (
                <Link
                  className={"stock-item color-" + i}
                  key={p.id}
                  href={"/inventory?item=" + p.id}
                >
                  <div>
                    <span>{p.name}</span>
                    <strong>
                      {number(p.qty)} <small>units</small>
                    </strong>
                  </div>
                  <div className="track">
                    <i
                      style={{ width: (p.qty / (t.units || 1)) * 100 + "%" }}
                    />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="empty">Record a supplier order to add stock.</div>
          )}
        </section>
      </div>
      <section className="panel recent">
        <div className="panel-heading">
          <div className="heading-icon">
            <ShoppingBag size={19} />
            <h2>Recent orders</h2>
          </div>
          <Dropdown
            label="Recent order type"
            value={filter}
            onChange={setFilter}
            choices={[
              { value: "all", label: "All orders" },
              { value: "purchase", label: "Supplier orders" },
              { value: "sale", label: "Purchaser orders" },
            ]}
          />
        </div>
        <OrdersTable
          data={data}
          orders={data.orders
            .filter((o) => filter === "all" || o.kind === filter)
            .slice(0, 5)}
          onOpen={onOpen}
        />
      </section>
    </>
  );
}
