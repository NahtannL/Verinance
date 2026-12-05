"use client";
import { useState } from "react";
import Link from "next/link";
import { Plus, X, Paperclip } from "lucide-react";
import {
  currency,
  stock,
  today,
  shortDate,
  rewardFor,
  cashbackCents,
  orderAmounts,
  type OrderAdjustment,
  type Workspace,
  type Finance,
  type DeleteKind,
} from "../lib/model";
import Dropdown, { choices, namedChoices } from "./Dropdown";
import OrderAmounts from "./OrderAmounts";
import RewardsEditor from "./RewardsEditor";
import { request } from "./Common";
export type FormMode = {
  type:
    | "product"
    | "price"
    | "purchaser"
    | "supplier"
    | "reward"
    | "finance"
    | "sale"
    | "purchase"
    | "delete"
    | "loss";
  target?: DeleteKind;
  id?: string;
  cardId?: string;
  kind?: Finance["kind"];
};
type Props = {
  mode: FormMode;
  data: Workspace;
  refresh: () => Promise<void>;
  edit: (mode: FormMode) => void;
  done: () => void;
};
const cents = (s: string) => Math.round(Number(s) * 100);
function moneyField(
  label: string,
  name: string,
  initial?: number,
  signed = false,
) {
  return (
    <label>
      {label}
      <input
        name={name}
        type="number"
        inputMode="decimal"
        step=".01"
        min={signed ? undefined : 0}
        defaultValue={initial === undefined ? "" : (initial / 100).toFixed(2)}
        required
      />
    </label>
  );
}
function fileData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("The invoice could not be read."));
    reader.readAsDataURL(file);
  });
}
type DraftLine = {
  key: string;
  product: string;
  quantity: string;
  price: string;
};
type DraftAdjustment = Omit<OrderAdjustment, "amount"> & {
  key: string;
  amount: string;
};
function blankLine(): DraftLine {
  return { key: crypto.randomUUID(), product: "", quantity: "1", price: "" };
}
export default function Forms({ mode, data, refresh, done, edit }: Props) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [existing] = useState(() =>
    data.orders.find((o) => o.id === mode.id && o.kind === mode.type),
  );
  const [day, setDay] = useState(existing?.day ?? today()),
    [items, setItems] = useState<DraftLine[]>(() =>
      existing
        ? existing.items.map((i) => ({
            key: i.product,
            product: i.product,
            quantity: String(i.quantity),
            price: (i.price / 100).toFixed(2),
          }))
        : [blankLine()],
    );
  const [customer, setCustomer] = useState(
      existing?.kind === "sale" ? existing.party : "",
    ),
    [supplier, setSupplier] = useState(
      existing?.kind === "purchase"
        ? existing.party
        : data.suppliers[0]?.id || "",
    ),
    [status, setStatus] = useState(existing?.payment ?? "Ordered"),
    [card, setCard] = useState(
      existing?.kind === "purchase"
        ? existing.card
        : data.finances.find((f) => f.kind === "card")?.id || "",
    );
  const [invoice, setInvoice] = useState<File | null>(null);
  const product = data.products.find((p) => p.id === mode.id),
    financial = data.finances.find((f) => f.id === mode.id);
  const purchase = mode.type === "purchase",
    order = purchase || mode.type === "sale",
    available = stock(data, day);
  if (existing?.kind === "sale") {
    for (const i of existing.items) {
      const reusable =
        i.allocations?.reduce(
          (sum, a) => sum + (a.day <= day ? a.quantity : 0),
          0,
        ) ?? 0;
      available[i.product] = (available[i.product] || 0) + reusable;
    }
  }
  const profile = (
    mode.type === "supplier" ? data.suppliers : data.customers
  ).find((c) => c.id === mode.id);
  const cards = data.finances.filter((f) => f.kind === "card");
  const products = data.products.filter(
    (p) => purchase || (available[p.id] || 0) > 0,
  );
  const update = (key: string, changes: Partial<DraftLine>) =>
    setItems((old) =>
      old.map((i) => (i.key === key ? { ...i, ...changes } : i)),
    );
  const subtotal = items.reduce(
    (sum, i) => sum + (Number(i.quantity) || 0) * cents(i.price),
    0,
  );
  const [adjustmentRows, setAdjustmentRows] = useState<DraftAdjustment[]>(() =>
    (existing?.adjustments ?? []).map((a, index) => ({
      ...a,
      key: String(index),
      amount: (a.amount / 100).toFixed(2),
    })),
  );
  const updateAdjustment = (key: string, patch: Partial<DraftAdjustment>) =>
    setAdjustmentRows((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  const adjustments = adjustmentRows.map(({ name, kind, amount }) => ({
    name,
    kind,
    amount: cents(amount),
  }));
  const { total, gross, giftCard, unapplied } = orderAmounts(
    subtotal,
    adjustments,
    existing?.tax,
    existing?.giftCard,
  );
  const [rewardMode, setRewardMode] = useState<string>(
    existing?.cashbackMode ?? "auto",
  );
  const [rewardValue, setRewardValue] = useState(
    existing?.cashbackValue != null
      ? (existing.cashbackValue / 100).toFixed(2)
      : "",
  );
  const retainReward =
    rewardMode === "auto" &&
    !existing?.cashbackMode &&
    existing?.kind === "purchase" &&
    existing.party === supplier &&
    existing.card === card &&
    existing.total === total;
  const rate =
    rewardMode === "rate"
      ? cents(rewardValue)
      : retainReward
        ? existing.rate
        : rewardFor(data, supplier, card, total).rate;
  const blocked =
    order &&
    (!products.length ||
      (purchase && (!cards.length || !data.suppliers.length)));
  const kind = financial?.kind || mode.kind || "bank";
  const lots =
    mode.type === "loss"
      ? data.orders
          .filter(
            (o) =>
              o.kind === "purchase" &&
              o.payment === "Received" &&
              o.day <= today(),
          )
          .flatMap((o) =>
            o.items
              .filter((i) => i.product === mode.id && (i.remaining ?? 0) > 0)
              .map((i) => ({
                value: o.id,
                label:
                  o.reference +
                  " · " +
                  i.remaining +
                  " available at " +
                  currency(i.price),
                day: o.day,
                remaining: i.remaining!,
              })),
          )
      : [];
  const [lot, setLot] = useState(lots[0]?.value ?? "");
  const selectedLot = lots.find((l) => l.value === lot);
  const [bank, setBank] = useState(financial?.bankId ?? "");
  const [purchaser, setPurchaser] = useState(financial?.payoutCustomer || "");
  const [saleIds, setSaleIds] = useState<string[]>(financial?.saleIds ?? []);
  const [manualAmount, setManualAmount] = useState(
    financial
      ? ((financial.manualBalance ?? financial.balance) / 100).toFixed(2)
      : "",
  );
  const [override, setOverride] = useState(financial?.override != null);
  const [overrideAmount, setOverrideAmount] = useState(
    financial?.override != null ? (financial.override / 100).toFixed(2) : "",
  );
  const [payoutStatus, setPayoutStatus] = useState(
    financial?.completedOn ? "Completed" : "Pending",
  );
  const [expectedOn, setExpectedOn] = useState(
    financial ? (financial.expectedOn ?? financial.completedOn ?? "") : today(),
  );
  const purchaserOrders =
    kind === "payout"
      ? data.orders.filter(
          (o) =>
            o.kind === "sale" &&
            o.party === purchaser &&
            !data.finances.some(
              (f) => f.id !== financial?.id && f.saleIds?.includes(o.id),
            ),
        )
      : [];
  const linkedTotal = purchaserOrders.reduce(
    (sum, o) => sum + (saleIds.includes(o.id) ? o.total : 0),
    0,
  );
  const save = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const f = Object.fromEntries(new FormData(e.currentTarget));
      const input: Record<string, unknown> = { ...f, action: mode.type };
      if (mode.id) input.id = mode.id;
      if (mode.type === "price" || mode.type === "product")
        input.price = cents(String(f.price));
      if (mode.type === "loss")
        Object.assign(input, {
          product: mode.id,
          purchase: lot,
          quantity: Number(f.quantity),
          requestId,
        });
      if (purchase)
        Object.assign(input, {
          cashbackMode: rewardMode === "auto" ? null : rewardMode,
          cashbackValue: cents(rewardValue),
        });
      if (mode.type === "finance") {
        input.kind = kind;
        if (kind === "payout") {
          input.requestId = requestId;
          input.completedOn =
            payoutStatus === "Completed" ? f.completedOn : null;
          input.override =
            override && saleIds.length ? cents(overrideAmount) : null;
          input.bankId = payoutStatus === "Completed" ? bank : null;
          input.customer = purchaser;
          input.saleIds = saleIds;
          if (!saleIds.length) input.balance = cents(manualAmount);
        } else input.balance = cents(String(f.balance));
      }
      if (order) {
        Object.assign(input, {
          day,
          requestId,
          version: existing?.version,
          status,
          customer,
          supplier,
          card,
          adjustments,
          items: items.map((i) => ({
            product: i.product,
            quantity: Number(i.quantity),
            price: cents(i.price),
          })),
        });
        if (invoice) {
          if (invoice.size > 5 * 1024 * 1024)
            throw new Error("Invoices must be 5 MB or smaller.");
          input.invoice = { name: invoice.name, data: await fileData(invoice) };
        }
      }
      await request("/api/workspace", input);
      await refresh();
      done();
    } catch (err) {
      setError((err as Error).message);
      if ((err as { status?: number }).status === 409)
        await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  if (mode.type === "reward")
    return (
      <RewardsEditor
        data={data}
        supplierId={mode.id}
        cardId={mode.cardId}
        refresh={refresh}
        done={done}
      />
    );
  return (
    <form onSubmit={save} className="editor">
      {mode.type === "loss" && (
        <>
          <strong>{product?.name}</strong>
          <label>
            Supplier lot
            <Dropdown
              label="Supplier lot"
              choices={lots}
              value={lot}
              onChange={setLot}
              required
            />
          </label>
          <div className="form-grid">
            <label>
              Units lost
              <input
                name="quantity"
                type="number"
                min={1}
                max={selectedLot?.remaining}
                defaultValue={1}
                required
              />
            </label>
            <label>
              Loss date
              <input
                name="day"
                type="date"
                defaultValue={today()}
                min={selectedLot?.day}
                max={today()}
                required
              />
            </label>
          </div>
          <label>
            Note (optional)
            <input name="note" maxLength={500} />
          </label>
        </>
      )}
      {mode.type === "product" && (
        <>
          <label>
            Product name
            <input
              name="name"
              defaultValue={product?.name}
              required
              maxLength={120}
            />
          </label>
          <label>
            UPC
            <input
              defaultValue={product?.upc}
              name="upc"
              inputMode="numeric"
              pattern="[0-9]{8,14}"
              title="8 to 14 digits"
              required
            />
          </label>
          {moneyField("Current price ($)", "price", product?.price)}
        </>
      )}
      {mode.type === "price" && (
        <>
          <p>{product?.name}</p>
          {moneyField("Current price ($)", "price", product?.price)}
        </>
      )}
      {(mode.type === "supplier" || mode.type === "purchaser") && (
        <>
          <label>
            {mode.type === "purchaser" ? "Purchaser name" : "Supplier name"}
            <input name="name" defaultValue={profile?.name} required />
          </label>
          <label>
            Website (optional)
            <input
              name="website"
              defaultValue={profile?.website}
              type="url"
              placeholder="https://"
            />
          </label>
        </>
      )}
      {mode.type === "finance" && (
        <>
          {kind !== "payout" && (
            <label>
              Account name
              <input name="name" defaultValue={financial?.name} required />
            </label>
          )}
          {kind === "payout" ? (
            <>
              <label>
                Purchaser
                <Dropdown
                  label="Purchaser"
                  value={purchaser}
                  choices={[
                    {
                      value: "",
                      label:
                        (!financial?.payoutCustomer &&
                          financial?.purchaserSnapshot) ||
                        "New purchaser",
                    },
                    ...namedChoices(data.customers),
                  ]}
                  onChange={(id) => {
                    setPurchaser(id);
                    setSaleIds([]);
                  }}
                />
              </label>
              {!purchaser &&
                (financial?.payoutCustomer ||
                  !financial?.purchaserSnapshot) && (
                  <label>
                    Purchaser name
                    <input name="customerName" maxLength={120} required />
                  </label>
                )}
              {purchaser && (
                <fieldset className="payout-orders">
                  <legend>Purchaser orders</legend>
                  {purchaserOrders.length ? (
                    purchaserOrders.map((o) => (
                      <label key={o.id}>
                        <input
                          type="checkbox"
                          checked={saleIds.includes(o.id)}
                          onChange={(e) =>
                            setSaleIds(
                              e.target.checked
                                ? [...saleIds, o.id]
                                : saleIds.filter((id) => id !== o.id),
                            )
                          }
                        />
                        <span>
                          {o.reference}
                          <small>{shortDate(o.day)}</small>
                        </span>
                        <strong>{currency(o.total)}</strong>
                      </label>
                    ))
                  ) : (
                    <small>No orders for this purchaser.</small>
                  )}
                </fieldset>
              )}
              <label>
                Payout status
                <Dropdown
                  label="Payout status"
                  choices={choices(["Pending", "Completed"])}
                  value={payoutStatus}
                  onChange={setPayoutStatus}
                  searchable={false}
                />
              </label>
              {payoutStatus === "Pending" && (
                <label>
                  Expected payout date
                  <input
                    type="date"
                    name="expectedOn"
                    value={expectedOn}
                    onChange={(e) => setExpectedOn(e.target.value)}
                    required
                  />
                </label>
              )}
              {payoutStatus === "Completed" && (
                <>
                  <label>
                    Receiving bank
                    <Dropdown
                      label="Receiving bank"
                      choices={namedChoices(
                        data.finances.filter((f) => f.kind === "bank"),
                      )}
                      value={bank}
                      onChange={setBank}
                      placeholder={financial?.bankName || "Choose a bank"}
                      required={!financial?.completedOn}
                    />
                  </label>
                  {!data.finances.some((f) => f.kind === "bank") &&
                    !financial?.completedOn && (
                      <small>
                        Add a bank in Financials to complete this payout.
                      </small>
                    )}
                  <label>
                    Completion date
                    <input
                      type="date"
                      name="completedOn"
                      required
                      defaultValue={financial?.completedOn || today()}
                    />
                  </label>
                </>
              )}
              {saleIds.length > 0 && (
                <>
                  <small>Linked order subtotal · {currency(linkedTotal)}</small>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={override}
                      onChange={(e) => {
                        setOverride(e.target.checked);
                        if (!overrideAmount)
                          setOverrideAmount((linkedTotal / 100).toFixed(2));
                      }}
                    />
                    Override payout total
                  </label>
                  {override && (
                    <label>
                      Override amount ($)
                      <input
                        type="number"
                        step=".01"
                        required
                        value={overrideAmount}
                        onChange={(e) => setOverrideAmount(e.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
              {saleIds.length ? (
                <div className="order-sum">
                  <div>
                    <strong>Payout total</strong>
                    <output aria-label="Payout total">
                      {currency(override ? cents(overrideAmount) : linkedTotal)}
                    </output>
                  </div>
                </div>
              ) : (
                <label>
                  Manual amount ($)
                  <input
                    type="number"
                    step=".01"
                    inputMode="decimal"
                    required
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                  />
                </label>
              )}
            </>
          ) : (
            moneyField("Balance ($)", "balance", financial?.balance, true)
          )}
        </>
      )}
      {order && (
        <>
          <div className="form-grid">
            <label>
              Order date
              <input
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                required
              />
            </label>
            {purchase ? (
              <label>
                Order number
                <input
                  name="reference"
                  defaultValue={existing?.reference}
                  required
                  maxLength={80}
                />
              </label>
            ) : (
              <label>
                Payment status
                <input
                  aria-label="Payment status"
                  readOnly
                  value={existing?.payment ?? "Pending"}
                />
              </label>
            )}
          </div>
          {purchase && (
            <label>
              Order status
              <Dropdown
                label="Order status"
                value={status}
                choices={choices(["Ordered", "Received"])}
                onChange={setStatus}
                searchable={false}
              />
            </label>
          )}
          {purchase ? (
            <div className="form-grid">
              <label>
                Supplier
                <Dropdown
                  label="Supplier"
                  value={supplier}
                  onChange={setSupplier}
                  choices={namedChoices(data.suppliers)}
                  required
                />
              </label>
              <label>
                Credit card
                <Dropdown
                  label="Credit card"
                  value={card}
                  onChange={setCard}
                  choices={namedChoices(cards)}
                  required
                />
              </label>
            </div>
          ) : (
            <>
              {data.customers.length > 0 && (
                <label>
                  Customer
                  <Dropdown
                    label="Customer"
                    value={customer}
                    onChange={setCustomer}
                    choices={[
                      { value: "", label: "New customer" },
                      ...namedChoices(data.customers),
                    ]}
                  />
                </label>
              )}
              {!customer && (
                <div className="form-grid">
                  <label>
                    Customer name
                    <input name="customerName" required />
                  </label>
                  <label>
                    Customer website (optional)
                    <input
                      name="customerWebsite"
                      type="url"
                      placeholder="https://"
                    />
                  </label>
                </div>
              )}
            </>
          )}
          {blocked && (
            <div className="notice">
              {!products.length &&
                (purchase ? (
                  <>
                    Add a product in <Link href="/products">Products</Link>
                    .{" "}
                  </>
                ) : (
                  <>
                    No units are available on this date. Receive stock in{" "}
                    <Link href="/suppliers">Supplier orders</Link>.{" "}
                  </>
                ))}
              {purchase && !cards.length && (
                <>
                  Add a credit card in{" "}
                  <Link href="/financials">Financials</Link>.{" "}
                </>
              )}
              {purchase && !data.suppliers.length && (
                <>
                  Add a supplier in <Link href="/suppliers">Suppliers</Link>.
                </>
              )}
            </div>
          )}
          <fieldset>
            <legend>Order items</legend>
            {items.map((item, index) => (
              <div className="line-editor" key={item.key}>
                <label>
                  Product {index + 1}
                  <Dropdown
                    label={"Product " + (index + 1)}
                    value={item.product}
                    placeholder="Choose product"
                    required
                    choices={products
                      .filter(
                        (p) =>
                          p.id === item.product ||
                          !items.some((i) => i.product === p.id),
                      )
                      .map((p) => ({
                        value: p.id,
                        label:
                          p.name +
                          (purchase
                            ? ""
                            : " · " + available[p.id] + " available"),
                      }))}
                    onChange={(id) => {
                      const product = data.products.find((p) => p.id === id);
                      update(item.key, {
                        product: id,
                        price: product ? (product.price / 100).toFixed(2) : "",
                        quantity: "1",
                      });
                    }}
                  />
                </label>
                <label>
                  Quantity
                  <input
                    aria-label={"Quantity " + (index + 1)}
                    type="number"
                    min="1"
                    max={purchase ? 100000 : available[item.product] || 0}
                    step="1"
                    value={item.quantity}
                    onChange={(e) =>
                      update(item.key, { quantity: e.target.value })
                    }
                    required
                  />
                </label>
                <label>
                  {purchase ? "Unit cost ($)" : "Unit price ($)"}
                  <input
                    aria-label={
                      "Unit " +
                      (purchase ? "cost" : "price") +
                      " " +
                      (index + 1)
                    }
                    type="number"
                    min="0"
                    step=".01"
                    value={item.price}
                    onChange={(e) =>
                      update(item.key, { price: e.target.value })
                    }
                    required
                  />
                </label>
                {items.length > 1 && (
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label={"Remove item " + (index + 1)}
                    onClick={() =>
                      setItems(items.filter((i) => i.key !== item.key))
                    }
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            ))}
            {items.length < products.length && (
              <button
                type="button"
                className="secondary"
                onClick={() => setItems([...items, blankLine()])}
              >
                <Plus size={14} /> Add item
              </button>
            )}
          </fieldset>
          <fieldset>
            <legend>Order adjustments</legend>
            {adjustmentRows.map((row, index) => (
              <div className="line-editor" key={row.key}>
                <label>
                  Adjustment name
                  <input
                    value={row.name}
                    maxLength={120}
                    required
                    aria-label={`Adjustment name ${index + 1}`}
                    onChange={(e) =>
                      updateAdjustment(row.key, { name: e.target.value })
                    }
                  />
                </label>
                <label>
                  Type
                  <Dropdown
                    label={`Adjustment type ${index + 1}`}
                    value={row.kind}
                    searchable={false}
                    choices={[
                      { value: "charge", label: "Charge" },
                      { value: "payment", label: "Payment" },
                    ]}
                    onChange={(kind) =>
                      updateAdjustment(row.key, {
                        kind: kind as OrderAdjustment["kind"],
                      })
                    }
                  />
                </label>
                <label>
                  Amount ($)
                  <input
                    type="number"
                    inputMode="decimal"
                    min=".01"
                    max="1000000"
                    step=".01"
                    required
                    aria-label={`Adjustment amount ${index + 1}`}
                    value={row.amount}
                    onChange={(e) =>
                      updateAdjustment(row.key, { amount: e.target.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove adjustment ${index + 1}`}
                  onClick={() =>
                    setAdjustmentRows(
                      adjustmentRows.filter((r) => r.key !== row.key),
                    )
                  }
                >
                  <X size={15} />
                </button>
              </div>
            ))}
            {adjustmentRows.length < 100 && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setAdjustmentRows([
                    ...adjustmentRows,
                    {
                      key: crypto.randomUUID(),
                      name: "",
                      kind: "charge",
                      amount: "",
                    },
                  ])
                }
              >
                <Plus size={14} /> Add adjustment
              </button>
            )}
          </fieldset>
          {purchase && (
            <label className="file-label">
              <span>
                <Paperclip size={15} /> Invoice (optional)
              </span>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => setInvoice(e.target.files?.[0] || null)}
              />
              <small>
                {existing?.invoice
                  ? "Attached: " +
                    existing.invoice +
                    ". Select a file to replace it."
                  : "PDF, PNG, or JPEG up to 5 MB."}
              </small>
            </label>
          )}
          {purchase && (
            <div className="form-grid">
              <label>
                Cashback calculation
                <Dropdown
                  label="Cashback calculation"
                  searchable={false}
                  value={rewardMode}
                  choices={[
                    { value: "auto", label: "Automatic" },
                    { value: "rate", label: "Custom percentage" },
                    { value: "amount", label: "Exact amount" },
                  ]}
                  onChange={(v) => {
                    setRewardMode(v);
                    setRewardValue(
                      v === "rate"
                        ? (rate / 100).toFixed(2)
                        : v === "amount"
                          ? (
                              (existing?.cashback ??
                                cashbackCents(total, rate)) / 100
                            ).toFixed(2)
                          : "",
                    );
                  }}
                />
              </label>
              {rewardMode !== "auto" && (
                <label>
                  {rewardMode === "rate"
                    ? "Cashback rate (%)"
                    : "Cashback amount ($)"}
                  <input
                    type="number"
                    value={rewardValue}
                    onChange={(e) => setRewardValue(e.target.value)}
                    min="0"
                    max={rewardMode === "rate" ? 100 : undefined}
                    step=".01"
                    required
                  />
                </label>
              )}
            </div>
          )}
          <div className="order-sum">
            {purchase && (
              <div>
                {rewardMode === "amount"
                  ? "Cashback (exact amount)"
                  : "Cashback (" + rate / 100 + "%)"}{" "}
                <span>
                  {currency(
                    Number.isSafeInteger(total)
                      ? rewardMode === "amount"
                        ? cents(rewardValue)
                        : retainReward
                          ? existing.cashback
                          : cashbackCents(total, rate)
                      : 0,
                  )}
                </span>
              </div>
            )}
            <OrderAmounts
              adjustments={adjustments}
              tax={existing?.tax}
              giftCard={giftCard}
              gross={gross}
              total={total}
              paid={existing?.payment === "Paid"}
            />
            {unapplied > 0 && (
              <p className="error">Payments cannot exceed the order total.</p>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="form-actions">
        {mode.id &&
          [
            "finance",
            "product",
            "supplier",
            "purchaser",
            "purchase",
            "sale",
          ].includes(mode.type) && (
            <button
              type="button"
              className="secondary danger"
              onClick={() =>
                edit({
                  type: "delete",
                  id: mode.id,
                  target: (mode.type === "finance"
                    ? kind
                    : mode.type) as DeleteKind,
                })
              }
            >
              Delete{" "}
              {mode.type === "finance" ? kind : order ? "order" : mode.type}
            </button>
          )}
        <button type="button" className="secondary" onClick={done}>
          Cancel
        </button>
        <button className="primary" disabled={busy || blocked || unapplied > 0}>
          {busy
            ? "Saving…"
            : existing
              ? "Save changes"
              : order
                ? "Record order"
                : "Save"}
        </button>
      </div>
    </form>
  );
}
