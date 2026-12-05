import { today, type Order, type Workspace } from "./model.ts";
// The public preview is synthetic and never reads an account's records.
export function sampleWorkspace(year: number): Workspace {
  const products = [
    ["Studio headphones", 12900],
    ["Mechanical keyboard", 8900],
    ["Wireless mouse", 4900],
    ["USB-C hub", 6900],
    ["Desk lamp", 7900],
  ].map(([name, price], i) => ({
    id: "p" + i,
    name: String(name),
    price: Number(price),
    upc: "08103240000" + i,
  }));
  const suppliers = [
    { id: "s1", name: "Atlas Supply Co.", website: "" },
    { id: "s2", name: "Northline Goods", website: "" },
  ];
  const customers = [
    "Forma Studio",
    "Fieldwork Co.",
    "Orbit Design",
    "Linear Goods",
  ].map((name, i) => ({ id: "c" + i, name, website: "" }));
  const finances: Workspace["finances"] = [
    {
      id: "bank",
      name: "Operating account",
      kind: "bank",
      defaultRate: 0,
      thresholdCents: null,
      thresholdRate: null,
      balance: 2456800,
    },
    {
      id: "card",
      name: "Business rewards card",
      kind: "card",
      defaultRate: 0,
      thresholdCents: null,
      thresholdRate: null,
      balance: 183450,
    },
  ];
  const orders: Order[] = [];
  const lastMonth =
    year === Number(today().slice(0, 4)) ? Number(today().slice(5, 7)) : 12;
  const costs = [6800, 4600, 2200, 3100, 3900];
  for (let month = 1; month <= lastMonth; month++) {
    const prefix = year + "-" + String(month).padStart(2, "0") + "-";
    for (let j = 0; j < 2; j++) {
      const p = (month + j * 2) % products.length,
        product = products[p];
      const quantity =
        [9, 12, 10, 15, 13, 18, 12, 17, 15, 21, 18, 22][month - 1] + j * 2;
      const unitCost = costs[p];
      const quantityBought = quantity + 5 + j;
      const base = {
        card: "card",
        rate: 200,
        cashback: 0,
        cost: 0,
        invoice: "",
        version: 1,
      };
      orders.push({
        ...base,
        id: "po" + month + j,
        kind: "purchase",
        party: suppliers[j].id,
        reference: "PO-" + (1030 + month * 2 + j),
        day: prefix + "01",
        total: unitCost * quantityBought,
        payment: "Received",
        cashback: Math.round(unitCost * quantityBought * 0.02),
        items: [
          {
            product: product.id,
            quantity: quantityBought,
            remaining: quantityBought,
            price: unitCost,
            cost: unitCost * quantityBought,
          },
        ],
      });
      const allocations = [];
      let needed = quantity;
      for (const lot of orders) {
        if (
          lot.kind !== "purchase" ||
          lot.items[0].product !== product.id ||
          !lot.items[0].remaining
        )
          continue;
        const take = Math.min(needed, lot.items[0].remaining);
        lot.items[0].remaining -= take;
        allocations.push({
          reference: lot.reference,
          day: lot.day,
          quantity: take,
          price: unitCost,
        });
        needed -= take;
        if (!needed) break;
      }
      const day = Math.min(
        j ? 18 : 9,
        month === lastMonth && year === Number(today().slice(0, 4))
          ? Number(today().slice(8))
          : 28,
      );
      orders.push({
        ...base,
        id: "so" + month + j,
        kind: "sale",
        reference: "SO-" + (2040 + month * 2 + j),
        party: customers[(month + j) % 4].id,
        day: prefix + String(day).padStart(2, "0"),
        total: quantity * product.price,
        cost: quantity * unitCost,
        card: "",
        rate: 0,
        payment: month === lastMonth && j ? "Pending" : "Paid",
        items: [
          {
            product: product.id,
            quantity,
            price: product.price,
            cost: quantity * unitCost,
            allocations,
          },
        ],
      });
    }
  }
  for (const customer of customers) {
    for (const payment of ["Pending", "Paid"]) {
      const batch = orders.filter(
        (o) =>
          o.kind === "sale" && o.party === customer.id && o.payment === payment,
      );
      if (!batch.length) continue;
      finances.push({
        id: "payout-" + customer.id + payment,
        name:
          customer.name +
          (payment === "Paid" ? " Payout 1" : " Pending Payout 1"),
        payoutNumber: 1,
        expectedOn: payment === "Pending" ? batch[batch.length - 1].day : null,
        kind: "payout",
        balance: batch.reduce((n, o) => n + o.total, 0),
        saleIds: batch.map((o) => o.id),
        payoutCustomer: customer.id,
        completedOn: payment === "Paid" ? batch[batch.length - 1].day : null,
        defaultRate: 0,
        thresholdCents: null,
        thresholdRate: null,
      });
    }
  }
  return {
    products,
    suppliers,
    customers,
    finances,
    orders: orders.reverse().sort((a, b) => b.day.localeCompare(a.day)),
    prices: products.map((p) => ({
      product: p.id,
      price: p.price,
      recorded: year + "-01-01T12:00:00Z",
    })),
    rewards: suppliers.map((s) => ({
      supplier: s.id,
      card: "card",
      rate: 200,
    })),
  };
}
