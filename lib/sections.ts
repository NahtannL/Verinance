export const sections = {
  dashboard: "Dashboard",
  payouts: "Payouts",
  financials: "Financials",
  products: "Products",
  inventory: "Inventory",
  purchasers: "Purchasers",
  suppliers: "Suppliers",
  errors: "Errors",
} as const;
export type Section = keyof typeof sections;
