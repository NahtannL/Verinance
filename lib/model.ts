export type Product = { id: string; name: string; upc: string; price: number };
export type Supplier = {
  id: string;
  name: string;
  website: string;
};
export type Customer = { id: string; name: string; website: string };
export type Finance = {
  id: string;
  name: string;
  kind: "bank" | "card" | "payout";
  balance: number;
  bankId?: string | null;
  bankName?: string | null;
  override?: number | null;
  completedOn?: string | null;
  expectedOn?: string | null;
  payoutNumber?: number | null;
  purchaserSnapshot?: string | null;
  manualBalance?: number;
  payoutCustomer?: string | null;
  saleIds?: string[];
  defaultRate: number;
  thresholdCents: number | null;
  thresholdRate: number | null;
};
export type Item = {
  product: string;
  quantity: number;
  price: number;
  cost: number;
  remaining?: number;
  allocations?: {
    day: string;
    reference: string;
    quantity: number;
    price: number;
  }[];
};
export type OrderAdjustment = {
  name: string;
  kind: "charge" | "payment";
  amount: number;
};
export type Order = {
  id: string;
  kind: "purchase" | "sale";
  version: number;
  reference: string;
  party: string;
  day: string;
  // Net amount charged to the card or settled through a payout, in cents.
  total: number;
  cost: number;
  payment: string;
  card: string;
  rate: number;
  cashback: number;
  adjustments?: OrderAdjustment[];
  tax?: number;
  giftCard?: number;
  cashbackMode?: "rate" | "amount" | null;
  cashbackValue?: number | null;
  formerCard?: string;
  formerCardName?: string;
  legacyPayment?: string;
  invoice: string;
  items: Item[];
};
export type Workspace = {
  losses?: {
    canUndo: boolean;
    product: string | null;
    id: string;
    name: string;
    upc: string;
    reference: string;
    day: string;
    quantity: number;
    unitCost: number;
    note: string;
  }[];
  products: Product[];
  suppliers: Supplier[];
  customers: Customer[];
  finances: Finance[];
  orders: Order[];
  adjustments?: {
    id: string;
    payout: string;
    reference: string;
    deduction: number;
  }[];
  prices: { product: string; price: number; recorded: string }[];
  rewards: { supplier: string; card: string; rate: number }[];
};
export const currency = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
export const number = (n: number) => new Intl.NumberFormat("en-US").format(n);
export function stock(data: Workspace, day = "9999-12-31") {
  const result: Record<string, number> = {};
  for (const o of data.orders)
    if (o.kind === "purchase" && o.payment === "Received" && o.day <= day)
      for (const i of o.items)
        result[i.product] = (result[i.product] || 0) + (i.remaining || 0);
  return result;
}
export function totals(data: Workspace) {
  let revenue = 0,
    profit = 0,
    cashback = 0,
    purchases = 0,
    sales = 0;
  for (const o of data.orders) {
    if (o.kind === "purchase") {
      purchases++;
      cashback += o.cashback;
    } else {
      sales++;
      const gross = grossOrderTotal(o);
      revenue += gross;
      profit += gross - o.cost;
    }
  }
  const units = Object.values(stock(data)).reduce((a, b) => a + b, 0);
  return { revenue, profit, cashback, purchases, sales, units };
}
export function months(data: Workspace, year: number) {
  const result = Array.from({ length: 12 }, () => ({ revenue: 0, profit: 0 }));
  for (const o of data.orders)
    if (o.kind === "sale" && Number(o.day.slice(0, 4)) === year) {
      const m = result[Number(o.day.slice(5, 7)) - 1];
      const gross = grossOrderTotal(o);
      m.revenue += gross;
      m.profit += gross - o.cost;
    }
  return result;
}
export const pacificZone = "America/Los_Angeles";
const businessDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: pacificZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function today(instant = new Date()) {
  const parts = businessDate.formatToParts(instant);
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  return [part("year"), part("month"), part("day")].join("-");
}
export function shortDate(day: string) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export type RewardTerms = {
  defaultRate: number;
  merchantRate?: number | null;
  thresholdCents: number | null;
  thresholdRate: number | null;
};

export function resolveReward(terms: RewardTerms, orderTotal = 0) {
  let rate = terms.defaultRate;
  let source = "Card default";
  if (terms.merchantRate != null) {
    rate = terms.merchantRate;
    source = "Merchant override";
  }
  if (
    terms.thresholdCents != null &&
    orderTotal > terms.thresholdCents &&
    terms.thresholdRate != null &&
    terms.thresholdRate > rate
  ) {
    return { rate: terms.thresholdRate, source: "Order total" };
  }
  return { rate, source };
}

export function rewardFor(
  data: Workspace,
  supplier: string,
  card: string,
  total = 0,
) {
  const account = data.finances.find((f) => f.id === card);
  return resolveReward(
    {
      defaultRate: account?.defaultRate ?? 0,
      thresholdCents: account?.thresholdCents ?? null,
      thresholdRate: account?.thresholdRate ?? null,
      merchantRate: data.rewards.find(
        (r) => r.supplier === supplier && r.card === card,
      )?.rate,
    },
    total,
  );
}

export function cashbackCents(total: number, rate: number) {
  return Number((BigInt(total) * BigInt(rate) + 5000n) / 10000n);
}

export function orderAmounts(
  subtotal: number,
  adjustments: OrderAdjustment[],
  tax = 0,
  giftCard = 0,
) {
  let gross = subtotal + tax;
  let payments = 0;
  for (const adjustment of adjustments) {
    if (adjustment.kind === "charge") gross += adjustment.amount;
    else payments += adjustment.amount;
  }
  // Imported gift card payments historically clamp to the order value on edit.
  const appliedGiftCard = Math.min(giftCard, gross);
  const remaining = gross - appliedGiftCard - payments;
  return {
    gross,
    total: Math.max(0, remaining),
    unapplied: Math.max(0, -remaining),
    giftCard: appliedGiftCard,
  };
}

export function grossOrderTotal(order: Order) {
  if (!order.giftCard && !order.adjustments?.length) return order.total;
  const subtotal = order.items.reduce(
    (n, item) => n + item.quantity * item.price,
    0,
  );
  return orderAmounts(
    subtotal,
    order.adjustments ?? [],
    order.tax,
    order.giftCard,
  ).gross;
}

export function duplicatePayoutLinks(data: Workspace) {
  const links = new Map<string, Finance[]>();
  for (const f of data.finances)
    for (const sale of f.saleIds ?? []) {
      const group = links.get(sale) ?? [];
      group.push(f);
      links.set(sale, group);
    }
  return [...links].filter(([, group]) => group.length > 1);
}
export function hasErrors(data: Workspace) {
  return Boolean(
    data.adjustments?.length ||
    data.orders.some(
      (o) => o.legacyPayment || (o.kind === "purchase" && !o.card),
    ) ||
    duplicatePayoutLinks(data).length,
  );
}
export type DeleteKind =
  | "bank"
  | "card"
  | "payout"
  | "product"
  | "supplier"
  | "purchase"
  | "purchaser"
  | "sale";
export type DeletePreview = {
  changes: string[];
  shortages: string[];
  token: string;
};
