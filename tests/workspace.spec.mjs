import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
const password = "Verinance browser test 125!";
const makeAccount = () => {
  const id = randomUUID().slice(0, 12);
  return {
    name: "Taylor Greene",
    username: "v" + id,
    email: id + "@example.test",
    phone: "4155550109",
    password,
  };
};
async function registerApi(request) {
  const account = makeAccount();
  expect(
    (await request.post("/api/auth/register", { data: account })).ok(),
  ).toBeTruthy();
  return account;
}
async function saveApi(request, data) {
  const r = await request.post("/api/workspace", { data });
  expect(r.status(), JSON.stringify(await r.json())).toBe(200);
  return (await r.json()).id;
}
const dialog = (page) => page.getByRole("dialog");
async function visit(page, path) {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
}
async function clickSave(page, name = "Save") {
  await dialog(page).getByRole("button", { name, exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
}
async function expandOrders(page, name) {
  const group = page.getByRole("region", { name, exact: true });
  await expect(group).toBeVisible();
  const expand = group.getByRole("button", {
    name: "Expand " + name,
    exact: true,
  });
  if (await expand.count()) await expand.click();
  return group;
}
async function expandPayouts(container, purchaser) {
  const summary = container.locator("summary").filter({ hasText: purchaser });
  await summary.click();
}
async function choose(page, label, text) {
  const field = page.getByRole("combobox", { name: label, exact: true });
  await field.click();
  await page.getByRole("option", { name: text, exact: true }).click();
}
test("register, receive inventory with an invoice, record a purchaser order, verify the dashboard and sign back in", async ({
  page,
}, info) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = makeAccount();
  await visit(page, "/register");
  for (const [field, key] of [
    ["Full name", "name"],
    ["Email", "email"],
    ["Username", "username"],
    ["Phone number", "phone"],
  ])
    await page.getByLabel(field, { exact: true }).fill(a[key]);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Sample data")).toHaveCount(0);
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  await page.getByLabel("Product name").fill("Studio Widget");
  await page.getByLabel("UPC").fill("000012345678");
  await page.getByLabel("Current price ($)").fill("15");
  await clickSave(page);
  await page.getByRole("link", { name: "Financials", exact: true }).click();
  await page.getByRole("button", { name: "Add credit cards" }).click();
  await page.getByLabel("Account name").fill("Business rewards");
  await page.getByLabel("Balance ($)").fill("100");
  await clickSave(page);
  await page.getByRole("link", { name: "Suppliers", exact: true }).click();
  await page.getByRole("button", { name: "Add supplier", exact: true }).click();
  await page.getByLabel("Supplier name").fill("Studio Supply");
  await expect(page.getByLabel("Merchant category")).toHaveCount(0);
  await page.getByLabel("Website (optional)").fill("https://example.test");
  await clickSave(page);
  await page
    .getByRole("button", { name: "Studio Supply", exact: true })
    .click();
  await page.getByRole("button", { name: "Set rate" }).click();
  await page.getByRole("combobox", { name: "Apply rate to" }).click();
  await expect(
    page.getByRole("option", { name: "Merchant category" }),
  ).toHaveCount(0);
  await page.getByRole("option", { name: "Merchant override" }).click();
  await page.getByLabel("Cashback rate (%)").fill("2");
  await clickSave(page);
  await page
    .getByRole("link", { name: "Suppliers", exact: true })
    .first()
    .click();
  for (const [ref, q, cost] of [
    ["Expensive", 4, 10],
    ["Cheaper", 2, 8],
  ]) {
    await page.getByRole("button", { name: "New supplier order" }).click();
    await page.getByLabel("Order date").fill("2026-01-02");
    await choose(page, "Order status", "Received");
    await page.getByLabel("Order number").fill(ref);
    await choose(page, "Product 1", "Studio Widget");
    await page.getByLabel("Quantity 1", { exact: true }).fill(String(q));
    await page.getByLabel("Unit cost 1", { exact: true }).fill(String(cost));
    if (ref === "Expensive")
      await page.locator("input[type=file]").setInputFiles({
        name: "invoice.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 browser invoice"),
      });
    await clickSave(page, "Record order");
  }
  await expandOrders(page, "Studio Supply");
  await page.getByRole("button", { name: "Expensive" }).click();
  const downloadP = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download invoice.pdf" }).click();
  expect((await downloadP).suggestedFilename()).toBe("invoice.pdf");
  await page.keyboard.press("Escape");
  await page
    .getByRole("link", { name: "Purchasers", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "New purchaser order" }).click();
  await page.getByLabel("Order date").fill("2026-02-03");
  await page.getByLabel("Customer name").fill("Local studio");
  await choose(page, "Product 1", "Studio Widget · 6 available");
  await page.getByLabel("Quantity 1", { exact: true }).fill("3");
  await clickSave(page, "Record order");
  await expandOrders(page, "Local studio");
  await page.getByRole("button", { name: /SO-/ }).click();
  await expect(dialog(page)).toContainText("$26.00");
  await expect(dialog(page)).toContainText("$19.00");
  await expect(dialog(page)).toContainText("Pending");
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page.locator(".metric.forest")).toContainText("$45.00");
  await expect(page.locator(".metric.violet")).toContainText("$19.00");
  await expect(page.locator(".metric.amber")).toContainText("$1.12");
  await expect(page.locator(".counts")).toContainText("Inventory units3");
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await page.getByRole("button", { name: "Studio Widget" }).click();
  await page.getByRole("button", { name: "Update price" }).click();
  await page.getByLabel("Current price ($)").fill("20");
  await clickSave(page);
  await page.getByRole("button", { name: "Studio Widget" }).click();
  await expect(dialog(page)).toContainText("$15.00");
  await expect(dialog(page)).toContainText("$20.00");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email or username").fill(a.username);
  await page.locator("input[name=password]").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".metric.violet")).toContainText("$19.00");
  expect(errors).toEqual([]);
});
test("private API, invoice access, session cookie, logout and cross-origin rejection", async ({
  page,
  browser,
}) => {
  const req = page.request;
  expect((await req.get("/api/workspace")).status()).toBe(401);
  const a = await registerApi(req);
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "verinance_session",
  );
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe("Lax");
  expect(cookie.secure).toBe(true);
  const id = await saveApi(req, {
    action: "product",
    name: "A",
    price: 100,
    upc: "000012345678",
  });
  const card = await saveApi(req, {
      action: "finance",
      kind: "card",
      name: "Card",
      balance: 0,
    }),
    supplier = await saveApi(req, {
      action: "supplier",
      name: "Supplier",
      category: "General",
      website: "",
    });
  const bytes = Buffer.from("%PDF-1.4 signed test invoice");
  const purchase = await saveApi(req, {
    action: "purchase",
    status: "Received",
    supplier,
    card,
    day: "2026-01-01",
    reference: "PO-1",
    requestId: randomUUID(),
    items: [{ product: id, quantity: 1, price: 1 }],
    invoice: { name: "test.pdf", data: bytes.toString("base64") },
  });
  const invoice = await req.get("/api/invoices/" + purchase);
  expect(await invoice.body()).toEqual(bytes);
  expect(invoice.headers()["content-disposition"]).toContain("attachment;");
  expect(invoice.headers()["cache-control"]).toContain("no-store");
  const second = await browser.newContext({
    baseURL: "https://127.0.0.1:3319",
    ignoreHTTPSErrors: true,
  });
  try {
    await registerApi(second.request);
    expect(
      (await second.request.get("/api/invoices/" + purchase)).status(),
    ).toBe(404);
    expect(
      (await (await second.request.get("/api/workspace")).json()).products,
    ).toEqual([]);
  } finally {
    await second.close();
  }
  expect(
    (
      await req.post("/api/workspace", {
        headers: { Origin: "https://example.test" },
        data: { action: "price", id, price: 250 },
      })
    ).status(),
  ).toBe(403);
  await req.post("/api/auth/logout", { data: {} });
  expect((await req.get("/api/invoices/" + purchase)).status()).toBe(401);
  expect(
    (
      await req.post("/api/auth/login", {
        data: { identifier: a.email, password },
      })
    ).status(),
  ).toBe(200);
});
test("phone purchaser form excludes depleted stock and refreshes after a competing order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const req = page.request;
  await registerApi(req);
  const product = await saveApi(req, {
    action: "product",
    name: "Last item",
    upc: "000012345678",
    price: 1800,
  });
  await saveApi(req, {
    action: "product",
    name: "Depleted item",
    upc: "000012345679",
    price: 1800,
  });
  const card = await saveApi(req, {
      action: "finance",
      kind: "card",
      name: "Card",
      balance: 0,
    }),
    supplier = await saveApi(req, {
      action: "supplier",
      name: "Supplier",
      category: "General",
    });
  await saveApi(req, {
    action: "purchase",
    status: "Received",
    supplier,
    card,
    day: "2026-01-01",
    reference: "PO-2",
    requestId: randomUUID(),
    items: [{ product, quantity: 1, price: 1000 }],
  });
  await visit(page, "/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await dialog(page)
    .getByRole("link", { name: "Purchasers", exact: true })
    .click();
  await page.getByRole("button", { name: "New purchaser order" }).click();
  await page.getByLabel("Customer name").fill("Taylor");
  await page.getByLabel("Order date").fill("2026-03-01");
  const select = page.getByLabel("Product 1", { exact: true });
  await select.click();
  await expect(page.getByRole("option")).toHaveText([
    "Last item · 1 available",
  ]);
  await page.getByRole("option", { name: "Last item · 1 available" }).click();
  await saveApi(req, {
    action: "sale",
    day: "2026-02-01",
    customerName: "Competing buyer",
    requestId: randomUUID(),
    payment: "Pending",
    items: [{ product, quantity: 1, price: 1500 }],
  });
  await page.getByRole("button", { name: "Record order" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Available on this date: 0",
  );
  await expect(
    page.getByRole("button", { name: "Record order" }),
  ).toBeDisabled();
  await select.click();
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(page.getByText("No matches")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
for (const [theme, width] of [
  ["light", 1440],
  ["light", 320],
  ["dark", 1280],
  ["system", 390],
  ["dark", 390],
  ["system", 768],
])
  test(
    theme +
      " appearance at " +
      width +
      "px, accessibility and keyboard navigation",
    async ({ page, browserName }, info) => {
      await page.setViewportSize({ width, height: 960 });
      await page.emulateMedia({
        colorScheme: theme === "light" ? "dark" : "light",
      });
      await visit(page, "/");
      await page
        .getByRole("button", { name: "Open settings", exact: true })
        .click();
      await choose(page, "Appearance", theme[0].toUpperCase() + theme.slice(1));
      await page.keyboard.press("Escape");
      if (theme === "system") await page.emulateMedia({ colorScheme: "dark" });
      const color = await page
        .locator("body")
        .evaluate((el) => getComputedStyle(el).color);
      expect(color).toBe(
        theme === "light" ? "rgb(26, 41, 35)" : "rgb(237, 244, 255)",
      );
      await page.reload();
      await expect(page.locator(".metrics")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const issues = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(
        issues.violations.map((x) => ({
          id: x.id,
          targets: x.nodes.map((n) => n.target),
        })),
      ).toEqual([]);
      await page.screenshot({
        path: info.outputPath("dashboard.png"),
        fullPage: true,
      });
      const month = page.getByRole("button", { name: /Jan, revenue/ });
      await month.focus();
      await expect(page.locator(".chart-tip")).toContainText("Jan");
      // macOS WebKit uses Option-Tab to include non-text controls in keyboard navigation.
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      await expect(page.locator(".chart-tip")).toContainText("Feb");
      if (width < 951) {
        await page.getByRole("button", { name: "Open navigation" }).click();
        await dialog(page)
          .getByRole("link", { name: "Products", exact: true })
          .click();
      } else
        await page.getByRole("link", { name: "Products", exact: true }).click();
      await page.getByRole("button", { name: "Studio headphones" }).click();
      await expect(dialog(page)).toContainText("Price history");
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    },
  );
test("phone registration and financial dialogs have accessible fields and fit narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await visit(page, "/register");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  let results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
  await registerApi(page.request);
  await visit(page, "/financials");
  await page.getByRole("button", { name: "Add bank balances" }).click();
  await expect(page.getByLabel("Account name")).toBeVisible();
  results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
});

test("cashback edits carry from Suppliers to Financials and back, including removal and saved orders", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const card = await saveApi(req, {
    action: "finance",
    kind: "card",
    name: "Business rewards",
    balance: 0,
  });
  const supplier = await saveApi(req, {
    action: "supplier",
    name: "Best Buy",
    category: "Electronics",
  });
  await saveApi(req, {
    action: "supplier",
    name: "Office supply",
    category: "Office",
  });
  await saveApi(req, {
    action: "product",
    name: "Monitor",
    upc: "000011110909",
    price: 11500,
  });
  await visit(page, "/financials");
  const nav = async (section) =>
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: section, exact: true })
      .click();
  const cardEditor = async () =>
    page
      .getByRole("button", { name: "Edit rewards for Business rewards" })
      .click();
  const supplierProfile = async () => {
    await nav("Suppliers");
    await page.getByRole("button", { name: "Best Buy", exact: true }).click();
  };
  const rateInput = page.getByLabel("Cashback rate (%)");
  await cardEditor();
  await rateInput.fill("1");
  await clickSave(page);
  await cardEditor();
  await choose(page, "Apply rate to", "Order total");
  await page.getByLabel("Order total over ($)").fill("5000");
  await rateInput.fill("2");
  await clickSave(page);

  await supplierProfile();
  await expect(dialog(page)).toContainText("Card default");
  await expect(dialog(page)).toContainText("2% on orders over $5,000.00");
  await page.getByRole("button", { name: "Set rate" }).click();
  await rateInput.fill("4");
  await clickSave(page);

  async function purchase(ref, merchant, cost, rate, amount) {
    await nav("Suppliers");
    await page.getByRole("button", { name: "New supplier order" }).click();
    await choose(page, "Order status", "Received");
    await page.getByLabel("Order number").fill(ref);
    await choose(page, "Supplier", merchant);
    await choose(page, "Product 1", "Monitor");
    await page.getByLabel("Unit cost 1", { exact: true }).fill(cost);
    const summary = dialog(page).locator(".order-sum");
    await expect(summary).toContainText("Cashback (" + rate + "%)");
    await expect(summary).toContainText(amount);
    await clickSave(page, "Record order");
    await expandOrders(page, merchant);
    await page.getByRole("button", { name: ref, exact: true }).click();
    await expect(dialog(page).locator(".order-sum")).toContainText(
      "Cashback (" + rate + "%)",
    );
    await expect(dialog(page).locator(".order-sum")).toContainText(amount);
    await page.getByRole("button", { name: "Close dialog" }).click();
  }
  await purchase("Initial", "Best Buy", "100", 4, "$4.00");
  await nav("Financials");
  await cardEditor();
  await dialog(page).getByRole("button", { name: "Best Buy 4%" }).click();
  await expect(rateInput).toHaveValue("4");
  await page.screenshot({ path: test.info().outputPath("card-rewards.png") });
  await rateInput.fill("3");
  await clickSave(page);

  await supplierProfile();
  await expect(dialog(page)).toContainText("Merchant override");
  await expect(dialog(page).getByText("3%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await purchase("Changed", "Best Buy", "100", 3, "$3.00");
  await purchase("Boundary", "Office supply", "5000", 1, "$50.00");
  await purchase("Above", "Office supply", "5000.01", 2, "$100.00");

  await nav("Financials");
  await cardEditor();
  await dialog(page).getByRole("button", { name: "Best Buy 3%" }).click();
  await dialog(page).getByRole("button", { name: "Remove override" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await supplierProfile();
  await expect(dialog(page)).toContainText("Card default");
  await expect(dialog(page).getByText("1%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await purchase("Fallback", "Best Buy", "100", 1, "$1.00");
  await nav("Dashboard");
  await expect(page.locator(".metric.amber")).toContainText("$158.00");
  const data = await (await req.get("/api/workspace")).json();
  expect(
    data.rewards.filter((r) => r.card === card && r.supplier === supplier),
  ).toEqual([]);
  expect(data.orders.find((o) => o.reference === "Initial").rate).toBe(400);
});

test("custom menus accept typed matches with Tab, cancel with Escape, and keep dashboard actions on order pages", async ({
  page,
}) => {
  await visit(page, "/");
  await expect(
    page.getByRole("button", { name: "New order", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("select")).toHaveCount(0);
  const filter = page.getByRole("combobox", { name: "Recent order type" });
  await filter.click();
  await filter.fill("purch");
  await expect(page.getByRole("option")).toHaveCount(1);
  await filter.press("Tab");
  await expect(filter).toHaveValue("Purchaser orders");
  await expect(filter).not.toBeFocused();
  await filter.click();
  await filter.fill("unmatched");
  await expect(page.getByText("No matches")).toBeVisible();
  await filter.press("Escape");
  await expect(filter).toHaveValue("Purchaser orders");
  await filter.press("ArrowDown");
  await filter.press("Home");
  await filter.press("ArrowDown");
  await filter.press("Enter");
  await expect(filter).toHaveValue("Supplier orders");
  for (const [path, label] of [
    ["/purchases", "New supplier order"],
    ["/sales", "New purchaser order"],
  ]) {
    await visit(page, path);
    await expect(page.getByRole("button", { name: label })).toBeVisible();
  }
  await registerApi(page.request);
  await saveApi(page.request, {
    action: "product",
    name: "Monitor",
    upc: "000011110908",
    price: 500,
  });
  await saveApi(page.request, {
    action: "product",
    name: "Mouse",
    upc: "000011110907",
    price: 200,
  });
  await saveApi(page.request, {
    action: "finance",
    name: "Primary",
    kind: "card",
    balance: 0,
  });
  await saveApi(page.request, {
    action: "supplier",
    name: "Friendly supply",
    category: "Office",
  });
  await visit(page, "/purchases");
  await page.getByRole("button", { name: "New supplier order" }).click();
  const product = page.getByRole("combobox", { name: "Product 1" });
  await product.focus();
  await product.pressSequentially("mou");
  await expect(page.getByRole("option")).toHaveText(["Mouse"]);
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  await product.press("Tab");
  await expect(product).toHaveValue("Mouse");
  await expect(page.getByLabel("Quantity 1")).toBeFocused();
  await product.click();
  await product.fill("mon");
  await product.press("Escape");
  await expect(dialog(page)).toBeVisible();
  await expect(product).toHaveValue("Mouse");
  await expect(page.locator("select")).toHaveCount(0);
});

test("open supplier and card editors receive each other's saved rewards across tabs", async ({
  page,
  context,
}) => {
  await registerApi(page.request);
  await saveApi(page.request, {
    action: "finance",
    kind: "card",
    name: "Gold",
    balance: 0,
  });
  await saveApi(page.request, {
    action: "supplier",
    name: "Best Buy",
    category: "Electronics",
  });
  const financials = await context.newPage();
  await visit(financials, "/financials");
  await financials
    .getByRole("button", { name: "Edit rewards for Gold" })
    .click();
  await visit(page, "/suppliers");
  await page.getByRole("button", { name: "Best Buy", exact: true }).click();
  await page.getByRole("button", { name: "Set rate" }).click();
  await page.getByLabel("Cashback rate (%)").fill("4");
  await clickSave(page);
  await expect(
    dialog(financials).getByRole("button", { name: "Best Buy 4%" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Best Buy", exact: true }).click();
  await dialog(financials).getByRole("button", { name: "Best Buy 4%" }).click();
  await financials.getByLabel("Cashback rate (%)").fill("3");
  await clickSave(financials);
  await expect(dialog(page).getByText("3%", { exact: true })).toBeVisible();
});

test("touch selection in the phone menu uses the app list and applies blue dark mode", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await visit(page, "/");
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .tap();
    const appearance = dialog(page).getByRole("combobox", {
      name: "Appearance",
    });
    await appearance.tap();
    await page.getByRole("option", { name: "Dark", exact: true }).tap();
    await expect(appearance).toHaveValue("Dark");
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(13, 23, 40)",
    );
    await dialog(page).getByRole("button", { name: "Close settings" }).tap();
    const filter = page.getByRole("combobox", { name: "Recent order type" });
    await filter.tap();
    await page
      .getByRole("option", { name: "Purchaser orders", exact: true })
      .tap();
    await expect(filter).toHaveValue("Purchaser orders");
  } finally {
    await context.close();
  }
});

test("Appearance accepts selection and keyboard navigation but cannot be edited", async ({
  page,
}) => {
  await visit(page, "/");
  await page
    .getByRole("button", { name: "Open settings", exact: true })
    .click();
  const field = page.getByRole("combobox", { name: "Appearance" });
  const initial = await field.inputValue();
  await expect(field).not.toBeEditable();
  await field.focus();
  await field.pressSequentially("dark");
  await expect(field).toHaveValue(initial);
  await field.click();
  await field.pressSequentially("something else");
  await page.keyboard.insertText("pasted text");
  await expect(field).toHaveValue(initial);
  await expect(page.getByRole("option")).toHaveText([
    "Light",
    "Dark",
    "System",
  ]);
  await field.press("Home");
  await field.press("ArrowDown");
  await field.press("Enter");
  await expect(field).toHaveValue("Dark");
  await page.reload();
  await page
    .getByRole("button", { name: "Open settings", exact: true })
    .click();
  await expect(field).toHaveValue("Dark");
});

test("a purchaser payout recalculates signed order totals and switches to a manual amount", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const product = await saveApi(req, {
    action: "product",
    name: "Reader",
    upc: "000012347800",
    price: 1999,
  });
  const supplier = await saveApi(req, { action: "supplier", name: "Supplier" });
  const card = await saveApi(req, {
    action: "finance",
    kind: "card",
    name: "Card",
    balance: 0,
  });
  await saveApi(req, {
    action: "purchase",
    status: "Received",
    supplier,
    card,
    day: "2026-02-01",
    requestId: randomUUID(),
    reference: "PO-payout",
    items: [{ product, quantity: 10, price: 800 }],
  });
  const sell = (customer, customerName, quantity) =>
    saveApi(req, {
      action: "sale",
      day: "2026-02-03",
      requestId: randomUUID(),
      customer,
      customerName,
      payment: "Pending",
      items: [{ product, quantity, price: 1999 }],
    });
  const first = await sell("", "Avery", 1);
  const customer = (await (await req.get("/api/workspace")).json()).orders.find(
    (o) => o.id === first,
  ).party;
  await sell(customer, "", 2);
  await sell("", "Sky", 3);
  await visit(page, "/payouts");
  await page.getByRole("button", { name: "Add payouts" }).click();
  await expect(page.getByLabel("Payout name")).toHaveCount(0);
  await choose(page, "Purchaser", "Avery");
  const checks = dialog(page)
    .getByRole("group", { name: "Purchaser orders" })
    .getByRole("checkbox");
  await expect(checks).toHaveCount(2);
  await checks.nth(0).check();
  await checks.nth(1).check();
  await expect(page.getByLabel("Payout total", { exact: true })).toHaveText(
    "$59.97",
  );
  await expect(page.getByLabel("Manual amount ($)")).toHaveCount(0);
  await clickSave(page);
  await page.reload();
  const payout = page.getByRole("button", { name: /Payout 1/ });
  await expect(payout).toBeHidden();
  await expandPayouts(page, "Avery");
  await expect(payout).toContainText("Avery");
  await expect(payout).toContainText("$59.97");
  await payout.click();
  await expect(checks.nth(0)).toBeChecked();
  await expect(checks.nth(1)).toBeChecked();
  await checks.nth(0).uncheck();
  await expect(page.getByLabel("Payout total", { exact: true })).toHaveText(
    "$19.99",
  );
  await clickSave(page);
  await expect(payout).toContainText("1 linked order");
  await expect(payout).toContainText("$19.99");
  await payout.click();
  await choose(page, "Purchaser", "Sky");
  await expect(checks).toHaveCount(1);
  await expect(checks.first()).not.toBeChecked();
  await page.getByLabel("Manual amount ($)").fill("24.51");
  await clickSave(page);
  await page.reload();
  await expandPayouts(page, "Sky");
  await expect(payout).toContainText("Sky");
  await expect(payout).toContainText("Manual amount");
  await expect(payout).toContainText("$24.51");
  await page.getByRole("button", { name: "Add payouts" }).click();
  await page.getByLabel("Purchaser name").fill("Morgan");
  await page.getByLabel("Manual amount ($)").fill("7.25");
  await clickSave(page);
  await expandPayouts(page, "Morgan");
  await expect(
    page.getByRole("button", { name: /Morgan Pending Payout 1/ }),
  ).toContainText("Morgan");
});

test("supplier costs prefill from the updated product price, and product history opens matching orders", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const product = await saveApi(req, {
    action: "product",
    name: "Adapter",
    price: 1000,
    upc: "000012349991",
  });
  const second = await saveApi(req, {
    action: "product",
    name: "Cable",
    price: 750,
    upc: "000012349992",
  });
  const supplier = await saveApi(req, {
    action: "supplier",
    name: "Best Buy",
    website: "",
  });
  const card = await saveApi(req, {
    action: "finance",
    kind: "card",
    name: "Card",
    balance: 0,
  });
  await saveApi(req, {
    action: "purchase",
    status: "Received",
    supplier,
    card,
    reference: "Cable-only",
    day: "2026-02-01",
    requestId: randomUUID(),
    items: [{ product: second, quantity: 5, price: 200 }],
  });
  await visit(page, "/products");
  await page.getByRole("button", { name: "Adapter", exact: true }).click();
  await expect(dialog(page)).toContainText(
    "No supplier orders for this product.",
  );
  await dialog(page).getByRole("button", { name: "Update price" }).click();
  await page.getByLabel("Current price ($)").fill("12.35");
  await clickSave(page);
  await page.getByRole("link", { name: "Suppliers", exact: true }).click();
  await page.getByRole("button", { name: "New supplier order" }).click();
  await page.getByLabel("Order date").fill("2026-02-02");
  await choose(page, "Order status", "Received");
  await page.getByLabel("Order number").fill("PO-Adapter");
  const cost = page.getByLabel("Unit cost 1", { exact: true });
  await choose(page, "Product 1", "Cable");
  await expect(cost).toHaveValue("7.50");
  await choose(page, "Product 1", "Adapter");
  await expect(cost).toHaveValue("12.35");
  await page.getByLabel("Quantity 1", { exact: true }).fill("4");
  await cost.fill("9.50");
  await clickSave(page, "Record order");
  const sale = await saveApi(req, {
    action: "sale",
    customerName: "Studio",
    payment: "Pending",
    day: "2026-02-03",
    requestId: randomUUID(),
    items: [
      { product, quantity: 2, price: 1235 },
      { product: second, quantity: 1, price: 750 },
    ],
  });
  const ref = (await (await req.get("/api/workspace")).json()).orders.find(
    (o) => o.id === sale,
  ).reference;
  const showProduct = async () => {
    await visit(page, "/products");
    await page.getByRole("button", { name: "Adapter", exact: true }).click();
  };
  await showProduct();
  const details = dialog(page);
  await expect(
    details.getByRole("img", { name: /Product price history, 2/ }),
  ).toBeVisible();
  await expect(
    details.getByRole("heading", { name: "Supplier orders" }),
  ).toBeVisible();
  await expect(
    details.getByRole("heading", { name: "Purchaser orders" }),
  ).toBeVisible();
  await expect(details).toContainText("4 × $9.50");
  await expect(details).toContainText("2 × $12.35");
  await expect(details).toContainText("Best Buy");
  await expect(details).toContainText("Studio");
  await expect(details).toContainText("Feb 2, 2026");
  await expect(details).toContainText("Feb 3, 2026");
  await expect(details.getByRole("link", { name: "Cable-only" })).toHaveCount(
    0,
  );
  await details.getByRole("link", { name: "PO-Adapter" }).click();
  await expect(page).toHaveURL(/\/suppliers\?order=/);
  await page.reload();
  await expect(
    details.getByRole("heading", { name: "PO-Adapter" }),
  ).toBeVisible();
  await expect(details).toContainText("$38.00");
  await showProduct();
  await details.getByRole("link", { name: ref }).click();
  await expect(page).toHaveURL(/\/purchasers\?order=/);
  await expect(details.getByRole("heading", { name: ref })).toBeVisible();
  await expect(details).toContainText("Cable");
  await expect(details).toContainText("$32.20");
});

test("Ordered receipts, purchaser profiles, order edits and credit card history stay in sync", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  await saveApi(req, {
    action: "product",
    name: "Tablet",
    upc: "123456789012",
    price: 7500,
  });
  await saveApi(req, { action: "supplier", name: "East Supply" });
  await saveApi(req, { action: "supplier", name: "West Supply" });
  const card = await saveApi(req, {
    action: "finance",
    kind: "card",
    name: "Business Gold",
    balance: 8000,
  });
  await saveApi(req, { action: "reward", scope: "default", card, rate: 400 });
  await visit(page, "/purchasers");
  await page.getByRole("button", { name: "Add purchaser" }).click();
  await page.getByLabel("Purchaser name").fill("Cedar Co.");
  await page.getByLabel("Website (optional)").fill("https://cedar.example");
  await clickSave(page);
  await visit(page, "/purchases");
  await page.getByRole("button", { name: "New supplier order" }).click();
  await expect(page.getByLabel("Order status")).toHaveValue("Ordered");
  await page.getByLabel("Order number").fill("PO-Cedar");
  await choose(page, "Product 1", "Tablet");
  await page.getByLabel("Quantity 1").fill("3");
  await page.getByLabel("Unit cost 1").fill("10");
  await clickSave(page, "Record order");
  await expandOrders(page, "East Supply");
  await expandOrders(page, "West Supply");
  await expect(page.getByLabel("Status for PO-Cedar")).toHaveValue("Ordered");
  await expect(page.getByRole("region", { name: "West Supply" })).toContainText(
    "No orders yet.",
  );
  await visit(page, "/stock");
  await expect(page.getByText("No matching stock on hand.")).toBeVisible();
  await visit(page, "/financials");
  await page
    .getByRole("button", { name: "View orders for Business Gold" })
    .click();
  await expect(dialog(page)).toContainText("Cashback earned$1.20");
  await dialog(page).getByRole("link", { name: "PO-Cedar" }).click();
  await expect(page).toHaveURL(/\/suppliers\?order=/);
  await page.getByRole("button", { name: "Edit order" }).click();
  await expect(page.getByLabel("Order number")).toHaveValue("PO-Cedar");
  await choose(page, "Order status", "Received");
  await clickSave(page, "Save changes");
  await expandOrders(page, "East Supply");
  await expect(page.getByLabel("Status for PO-Cedar")).toHaveValue("Received");
  await visit(page, "/sales");
  await page.getByRole("button", { name: "New purchaser order" }).click();
  await expect(page.getByLabel("Payment status")).toHaveValue("Pending");
  await choose(page, "Customer", "Cedar Co.");
  await choose(page, "Product 1", "Tablet · 3 available");
  await clickSave(page, "Record order");
  const group = await expandOrders(page, "Cedar Co.");
  await expect(group).toContainText("Pending");
  await group.getByRole("button", { name: /^SO-/ }).click();
  await page.getByRole("button", { name: "Edit order" }).click();
  await page.getByLabel("Quantity 1").fill("2");
  await page.getByLabel("Unit price 1").fill("40");
  await expect(page.getByLabel("Payment status")).toHaveAttribute(
    "readonly",
    "",
  );
  await clickSave(page, "Save changes");
  await expect(group).toContainText("$80.00");
  await expect(group).toContainText("Pending");
  await visit(page, "/purchasers");
  await page.getByRole("button", { name: "Cedar Co.", exact: true }).click();
  await expect(dialog(page)).toContainText("Revenue$80.00");
  await expect(dialog(page).getByRole("link", { name: /SO-/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Edit purchaser" }).click();
  await page.getByLabel("Purchaser name").fill("Cedar Studio");
  await page.getByLabel("Website (optional)").fill("https://studio.example");
  await clickSave(page);
  await page.getByRole("button", { name: "Cedar Studio", exact: true }).click();
  await expect(dialog(page)).toContainText("studio.example");
  await visit(page, "/financials");
  await page
    .getByRole("button", { name: "View orders for Business Gold" })
    .click();
  await expect(dialog(page)).toContainText("Cashback earned$1.20");
  await visit(page, "/");
  await expect(page.locator(".metric.violet")).toContainText("$60.00");
  await page
    .locator(".stock-list")
    .getByRole("link", { name: /Tablet/ })
    .click();
  await expect(page).toHaveURL(/\/inventory\?item=/);
  await expect(dialog(page)).toContainText("1 available");
  await expect(dialog(page)).toContainText("$10.00 / unit");
});

test("stock drilldown lists only remaining lots, and tables sort independently", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const add = (action, fields) => saveApi(req, { action, ...fields });
  const pad = await add("product", {
    name: "Pad",
    upc: "11111112",
    price: 500,
  });
  const pen = await add("product", {
    name: "Pen",
    upc: "11111111",
    price: 200,
  });
  const suppliers = await Promise.all(
    ["North", "South"].map((name) => add("supplier", { name })),
  );
  const card = await add("finance", { name: "Card", kind: "card", balance: 0 });
  const buyers = await Promise.all(
    ["Avery", "Robin"].map((name) => add("purchaser", { name })),
  );
  const buy = (
    reference,
    status,
    quantity,
    price,
    day,
    supplier = suppliers[0],
    product = pad,
  ) =>
    add("purchase", {
      reference,
      status,
      requestId: randomUUID(),
      supplier,
      card,
      day: "2026-01-" + day,
      items: [{ product, quantity, price }],
    });
  await buy("P-8", "Received", 1, 100, "01");
  await buy("P-3", "Received", 3, 200, "02");
  await buy("P-9", "Received", 5, 400, "03");
  await buy("P-1", "Ordered", 4, 50, "04");
  await buy("P-4", "Received", 4, 150, "05", suppliers[1], pen);
  for (const [customer, payment, day] of [
    [buyers[0], "Pending", "07"],
    [buyers[0], "Paid", "06"],
    [buyers[1], "Pending", "08"],
  ]) {
    const sale = await add("sale", {
      customer,
      day: "2026-01-" + day,
      requestId: randomUUID(),
      items: [{ product: pad, quantity: 1, price: 500 }],
    });
    if (payment === "Paid")
      await add("finance", {
        kind: "payout",
        name: "Settlement",
        bankId: await add("finance", {
          kind: "bank",
          name: "Operating",
          balance: 0,
        }),
        customer,
        saleIds: [sale],
        completedOn: "2026-01-08",
      });
  }
  await visit(page, "/stock");
  const first = () => page.locator("tbody tr:first-child td:first-child");
  await expect(first()).toHaveText("Pad");
  await expect(page.getByRole("row", { name: /Pad/ })).toContainText("$2.00");
  for (const [heading, expected] of [
    ["UPC", "Pen"],
    ["Available units", "Pen"],
    ["Price", "Pen"],
    ["Product", "Pad"],
  ]) {
    await page.getByRole("button", { name: heading, exact: true }).click();
    await expect(first()).toHaveText(expected);
  }
  await page.getByRole("button", { name: "Pad", exact: true }).click();
  await expect(dialog(page).getByRole("link")).toHaveText(["P-3", "P-9"]);
  await expect(dialog(page)).toContainText("$4.00 / unit");
  await expect(dialog(page)).toContainText("5 available");
  await dialog(page).getByRole("link", { name: "P-9" }).click();
  await expect(
    dialog(page).getByRole("heading", { name: "P-9" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  const north = await expandOrders(page, "North");
  await expect(north.locator("tbody tr:first-child td:first-child")).toHaveText(
    "P-1",
  );
  await north.getByRole("button", { name: "Order", exact: true }).click();
  await expect(north.locator("tbody td:first-child")).toHaveText([
    "P-1",
    "P-3",
    "P-8",
    "P-9",
  ]);
  await north.getByRole("button", { name: "Status", exact: true }).click();
  await expect(
    north.locator("tbody tr:first-child").getByRole("combobox"),
  ).toHaveValue("Ordered");
  await expect(
    (await expandOrders(page, "South")).getByRole("columnheader", {
      name: "Date",
    }),
  ).toHaveAttribute("aria-sort", "descending");
  await visit(page, "/sales");
  const avery = await expandOrders(page, "Avery");
  await expect(avery.locator("tbody tr:first-child")).toContainText("Jan 7");
  await avery.getByRole("button", { name: "Status", exact: true }).click();
  await expect(avery.locator("tbody tr:first-child")).toContainText("Paid");
  await avery.getByRole("button", { name: "Order", exact: true }).click();
  await expect(avery.locator("tbody tr:first-child")).toContainText("Pending");
  await expect(
    (await expandOrders(page, "Robin")).getByRole("columnheader", {
      name: "Date",
    }),
  ).toHaveAttribute("aria-sort", "descending");
  await visit(page, "/products");
  for (const [heading, expected] of [
    ["UPC", "Pen"],
    ["Available units", "Pen"],
    ["Current price", "Pen"],
    ["Product", "Pad"],
  ]) {
    await page.getByRole("button", { name: heading, exact: true }).click();
    await expect(first()).toHaveText(expected);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of [
    "/stock",
    "/purchases",
    "/sales",
    "/purchasers",
    "/financials",
  ]) {
    await visit(page, path);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      path,
    ).toBe(true);
  }
});

test("recover individual and bulk card assignments and approve a payout before the last Errors tab disappears", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const save = (action, fields) => saveApi(req, { action, ...fields });
  const product = await save("product", {
    name: "Cable",
    upc: "123456789012",
    price: 10000,
  });
  const supplier = await save("supplier", { name: "North Supply" });
  const customer = await save("purchaser", { name: "Cedar Studio" });
  const card = await save("finance", {
    kind: "card",
    name: "Old Gold",
    balance: 0,
  });
  const replacement = await save("finance", {
    kind: "card",
    name: "New Blue",
    balance: 0,
  });
  await save("reward", { scope: "default", card, rate: 400 });
  await save("reward", { scope: "default", card: replacement, rate: 200 });
  for (const ref of ["A1", "A2", "A3"])
    await save("purchase", {
      supplier,
      card,
      reference: ref,
      requestId: randomUUID(),
      day: "2026-01-01",
      status: "Received",
      items: [{ product, quantity: 3, price: 1000 }],
    });
  const sale = await save("sale", {
    customer,
    day: "2026-02-01",
    requestId: randomUUID(),
    items: [{ product, quantity: 1, price: 10000 }],
  });
  const saleRef = (await (await req.get("/api/workspace")).json()).orders.find(
    (o) => o.id === sale,
  ).reference;
  const errors = page.getByRole("link", { name: "Errors", exact: true });
  await save("finance", { kind: "bank", name: "Deposits", balance: 0 });
  await visit(page, "/payouts");
  await expect(errors).toHaveCount(0);
  await page.getByRole("button", { name: "Add payouts" }).click();
  await choose(page, "Purchaser", "Cedar Studio");
  await dialog(page)
    .getByRole("checkbox", { name: new RegExp(saleRef) })
    .check();
  await page.getByLabel("Override payout total").check();
  await page.getByLabel("Override amount ($)").fill("475");
  await choose(page, "Payout status", "Completed");
  await choose(page, "Receiving bank", "Deposits");
  await page.getByLabel("Completion date").fill("2026-03-01");
  await clickSave(page);
  await expandPayouts(page, "Cedar Studio");
  await expect(
    page.getByRole("button", { name: /Cedar Studio Payout 1/ }),
  ).toContainText("$475.00");
  await visit(page, "/purchasers");
  await expandOrders(page, "Cedar Studio");
  await expect(
    page.getByRole("row", { name: new RegExp(saleRef) }),
  ).toContainText("Paid");
  await page.getByRole("button", { name: saleRef }).click();
  await page.getByRole("button", { name: "Edit order" }).click();
  await page.getByRole("button", { name: "Delete order" }).click();
  await expect(dialog(page)).toContainText("Cedar Studio Payout 1");
  await clickSave(page, "Confirm deletion");
  await expect(errors).toBeVisible();
  await page.getByRole("link", { name: "Financials", exact: true }).click();
  await page.getByRole("button", { name: /^Old Gold/ }).click();
  await page.getByRole("button", { name: "Delete card" }).click();
  await expect(dialog(page)).toContainText("A3");
  await clickSave(page, "Confirm deletion");
  await errors.click();
  await page.getByRole("checkbox", { name: /A1/ }).check();
  await page.getByRole("button", { name: "Assign card" }).click();
  await expect(page.getByRole("checkbox", { name: /A1/ })).toHaveCount(0);
  await page.getByLabel("Select all orders").check();
  await page.getByRole("button", { name: "Assign card" }).click();
  await expect(page.getByRole("heading", { name: /Missing card/ })).toHaveCount(
    0,
  );
  await expect(errors).toBeVisible();
  await expect(page.getByLabel("Approved payout total ($)")).toHaveValue(
    "375.00",
  );
  await page.getByLabel("Approved payout total ($)").fill("380.25");
  await page.getByRole("button", { name: "Approve payout adjustment" }).click();
  await expect(page).toHaveURL(/\/financials$/);
  await visit(page, "/payouts");
  await expect(errors).toHaveCount(0);
  await expandPayouts(page, "Cedar Studio");
  await expect(
    page.getByRole("button", { name: /Cedar Studio Payout 1/ }),
  ).toContainText("$380.25");
  await visit(page, "/financials");
  await page.getByRole("button", { name: "View orders for New Blue" }).click();
  await expect(
    dialog(page).getByText("Cashback $0.60", { exact: true }),
  ).toHaveCount(3);
  await page.goto("/errors");
  await expect(page).toHaveURL(/\/$/);
  await expect(errors).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(dialog(page).getByRole("link", { name: "Errors" })).toHaveCount(
    0,
  );
  expect(
    await dialog(page)
      .locator(".nav-group")
      .last()
      .getByRole("link")
      .allTextContents(),
  ).toEqual(["Inventory", "Products", "Suppliers", "Purchasers"]);
});

test("apply rewards in both open editors, change receipt status inline and edit supplier and product profiles", async ({
  page,
  context,
}) => {
  const req = page.request;
  await registerApi(req);
  const save = (action, fields) => saveApi(req, { action, ...fields });
  const product = await save("product", {
    name: "Hub",
    upc: "123456789012",
    price: 1599,
  });
  const supplier = await save("supplier", {
    name: "Best Buy",
    website: "https://example.test",
  });
  const card = await save("finance", {
    kind: "card",
    name: "Gold",
    balance: 0,
  });
  await visit(page, "/suppliers");
  await page.getByRole("button", { name: "Best Buy", exact: true }).click();
  await page.getByRole("button", { name: "Set rate" }).click();
  const financial = await context.newPage();
  await visit(financial, "/financials");
  await financial
    .getByRole("button", { name: "Edit rewards for Gold" })
    .click();
  await page.getByLabel("Cashback rate (%)").fill("4");
  await page.getByRole("button", { name: "Apply changes" }).click();
  await expect(dialog(page)).toContainText("Changes applied.");
  await financial.getByRole("button", { name: "Best Buy 4%" }).click();
  await financial.getByLabel("Cashback rate (%)").fill("3");
  await financial.getByRole("button", { name: "Apply changes" }).click();
  await expect(dialog(financial)).toContainText("Changes applied.");
  await expect(page.getByLabel("Cashback rate (%)")).toHaveValue("3");
  await financial.close();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await save("purchase", {
    supplier,
    card,
    reference: "PO-QUICK",
    requestId: randomUUID(),
    day: "2026-02-01",
    items: [{ product, quantity: 2, price: 1000 }],
  });
  await page.reload();
  await expandOrders(page, "Best Buy");
  await expect(page.getByLabel("Status for PO-QUICK")).toHaveValue("Ordered");
  await expect(page.getByRole("region", { name: "Best Buy" })).toContainText(
    "$0.60 cashback",
  );
  await choose(page, "Status for PO-QUICK", "Received");
  await expect(page.getByLabel("Status for PO-QUICK")).toHaveValue("Received");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Best Buy" })).toContainText(
    "$0.60 cashback",
  );
  await page.getByRole("button", { name: "Best Buy", exact: true }).click();
  await page.getByRole("button", { name: "Edit supplier" }).click();
  await expect(page.getByLabel("Supplier name")).toHaveValue("Best Buy");
  await page.getByLabel("Supplier name").fill("North Supply");
  await page.getByLabel("Website (optional)").fill("https://north.example");
  await clickSave(page);
  await expect(
    page.getByRole("region", { name: "North Supply" }),
  ).toContainText("PO-QUICK");
  await visit(page, "/products");
  await page.getByRole("button", { name: "Hub", exact: true }).click();
  await page.getByRole("button", { name: "Edit product" }).click();
  await page.getByLabel("Product name").fill("USB Hub");
  await page.getByLabel("UPC").fill("123456789011");
  await page.getByLabel("Current price ($)").fill("20.75");
  await clickSave(page);
  await page.getByRole("button", { name: "USB Hub", exact: true }).click();
  await expect(dialog(page)).toContainText("123456789011");
  await expect(dialog(page)).toContainText("$15.99");
  await expect(dialog(page)).toContainText("$20.75");
});

test("review and confirm deletions from individual records, including inventory shortages and payout reversal", async ({
  page,
}) => {
  const req = page.request;
  await registerApi(req);
  const save = (action, fields) => saveApi(req, { action, ...fields });
  const product = await save("product", {
    name: "Mouse",
    upc: "123456789012",
    price: 2000,
  });
  const supplier = await save("supplier", { name: "Atlas" }),
    customer = await save("purchaser", { name: "Buyer" });
  const card = await save("finance", {
    kind: "card",
    name: "Gold",
    balance: 0,
  });
  const bankId = await save("finance", {
    kind: "bank",
    name: "Operating",
    balance: 1200,
  });
  const purchase = await save("purchase", {
    supplier,
    card,
    reference: "PO-1",
    day: "2026-01-01",
    status: "Received",
    requestId: randomUUID(),
    items: [{ product, quantity: 3, price: 1000 }],
  });
  const sale = await save("sale", {
    customer,
    day: "2026-02-01",
    requestId: randomUUID(),
    items: [{ product, quantity: 2, price: 2000 }],
  });
  await save("finance", {
    kind: "payout",
    customer,
    name: "January settlement",
    bankId,
    saleIds: [sale],
    completedOn: "2026-02-01",
  });
  await visit(page, "/payouts");
  await expandPayouts(page, "Buyer");
  await page.getByRole("button", { name: /Buyer Payout 1/ }).click();
  await page.getByRole("button", { name: "Delete payout" }).click();
  await expect(dialog(page)).toContainText("Pending");
  await clickSave(page, "Confirm deletion");
  await visit(page, "/financials");
  await page.getByRole("button", { name: /^Operating/ }).click();
  await page.getByRole("button", { name: "Delete bank" }).click();
  await clickSave(page, "Confirm deletion");
  await expect(page.getByRole("button", { name: /^Operating/ })).toHaveCount(0);
  await visit(page, "/purchasers");
  await expandOrders(page, "Buyer");
  await expect(page.getByRole("region", { name: "Buyer" })).toContainText(
    "Pending",
  );
  await visit(page, "/suppliers?order=" + purchase);
  await page.getByRole("button", { name: "Edit order" }).click();
  await page.getByRole("button", { name: "Delete order" }).click();
  await expect(dialog(page)).toContainText("remove 2 units of Mouse");
  await expect(
    page.getByRole("button", { name: "Confirm deletion" }),
  ).toBeDisabled();
  await page.getByLabel("Approve these sale reductions").check();
  await clickSave(page, "Confirm deletion");
  await expandOrders(page, "Atlas");
  await expect(page.getByRole("region", { name: "Atlas" })).toContainText(
    "No orders yet.",
  );
  await page.getByRole("button", { name: "Atlas", exact: true }).click();
  await page.getByRole("button", { name: "Edit supplier" }).click();
  await page.getByRole("button", { name: "Delete supplier" }).click();
  await clickSave(page, "Confirm deletion");
  await visit(page, "/products");
  await page.getByRole("button", { name: "Mouse", exact: true }).click();
  await page.getByRole("button", { name: "Edit product" }).click();
  await page.getByRole("button", { name: "Delete product" }).click();
  await clickSave(page, "Confirm deletion");
  await visit(page, "/purchasers");
  await page.getByRole("button", { name: "Buyer", exact: true }).click();
  await page.getByRole("button", { name: "Edit purchaser" }).click();
  await page.getByRole("button", { name: "Delete purchaser" }).click();
  await clickSave(page, "Confirm deletion");
  const w = await (await req.get("/api/workspace")).json();
  expect([
    w.customers.length,
    w.suppliers.length,
    w.orders.length,
    w.products.length,
  ]).toEqual([0, 0, 0, 0]);
  await expect(
    page.getByRole("link", { name: "Errors", exact: true }),
  ).toHaveCount(0);
});

for (const phone of [false, true]) {
  test.describe(
    phone ? "Phone workspace changes" : "Desktop workspace changes",
    () => {
      test.use({
        viewport: phone
          ? { width: 390, height: 844 }
          : { width: 1440, height: 960 },
        hasTouch: phone,
        isMobile: phone,
        timezoneId: "Asia/Tokyo",
      });
      test("partially restore a loss to its original lot, then recover the remaining units", async ({
        page,
      }) => {
        await registerApi(page.request);
        const save = (action, fields) =>
          saveApi(page.request, { action, ...fields });
        const supplier = await save("supplier", { name: "Warehouse supply" });
        const card = await save("finance", {
          kind: "card",
          name: "Card",
          balance: 0,
        });
        const product = await save("product", {
          name: "Scanner",
          upc: "12345679",
          price: 2000,
        });
        const buy = (reference, quantity, price) =>
          save("purchase", {
            supplier,
            card,
            reference,
            day: "2026-01-01",
            status: "Received",
            requestId: randomUUID(),
            items: [{ product, quantity, price }],
          });
        const original = await buy("Receipt 01", 5, 850),
          deleted = await buy("Receipt 02", 1, 1200);
        const lose = (purchase, quantity) =>
          save("loss", {
            purchase,
            product,
            quantity,
            day: "2026-02-01",
            requestId: randomUUID(),
          });
        await lose(original, 5);
        await lose(deleted, 1);
        const deletion = { kind: "purchase", id: deleted };
        const preview = await page.request.post("/api/workspace", {
          data: { action: "delete-preview", ...deletion },
        });
        await save("delete", {
          ...deletion,
          token: (await preview.json()).preview.token,
        });
        await visit(page, "/inventory");
        await page.getByRole("button", { name: "Lost", exact: true }).click();
        const scanner = page.getByRole("button", {
          name: "Scanner",
          exact: true,
        });
        await expect(scanner).toHaveAttribute("aria-expanded", "false");
        await scanner.click();
        const lost = page.locator("main .detail-row");
        const orphan = lost.filter({ hasText: "Receipt 02" });
        await expect(orphan).toContainText("Original supplier lot deleted.");
        await expect(
          orphan.getByRole("button", { name: "Undo loss" }),
        ).toHaveCount(0);
        const total = page
          .getByRole("heading", { name: "Lost inventory" })
          .locator("..")
          .locator("strong");
        await expect(total).toHaveText("$54.50");
        const undo = lost
          .filter({ hasText: "Receipt 01" })
          .getByRole("button", { name: "Undo loss" });
        await undo.click();
        const quantity = dialog(page).getByLabel("Units to restore");
        const confirm = dialog(page).getByRole("button", {
          name: "Restore units",
        });
        await expect(quantity).toHaveValue("1");
        await expect(quantity).toHaveAttribute("max", "5");
        await quantity.fill("2");
        await dialog(page).getByRole("button", { name: "Cancel" }).click();
        await expect(total).toHaveText("$54.50");
        await undo.click();
        for (const invalid of ["0", "6", "1.5"]) {
          await quantity.fill(invalid);
          await confirm.click();
          expect(await quantity.evaluate((input) => input.validity.valid)).toBe(
            false,
          );
        }
        await quantity.fill("2");
        await confirm.click();
        await expect(page.getByRole("status")).toContainText(
          "Restored 2 units to Receipt 01",
        );
        await expect(total).toHaveText("$37.50");
        await expect(lost.filter({ hasText: "Receipt 01" })).toContainText(
          "3 × $8.50",
        );
        await page.reload();
        await scanner.click();
        await expect(dialog(page)).toContainText("2 available");
        await dialog(page)
          .getByRole("button", { name: "Close dialog" })
          .click();
        await page.getByRole("button", { name: "Lost", exact: true }).click();
        await scanner.click();
        await undo.click();
        await expect(quantity).toHaveAttribute("max", "3");
        await quantity.fill("3");
        await confirm.click();
        await expect(page.getByRole("status")).toContainText(
          "Restored 3 units to Receipt 01",
        );
        await expect(total).toHaveText("$12.00");
        await expect(lost).toHaveCount(1);
        await page.reload();
        await page
          .getByRole("button", { name: "Scanner", exact: true })
          .click();
        await expect(dialog(page)).toContainText("5 available");
        await expect(
          dialog(page).getByRole("link", { name: "Receipt 01" }),
        ).toBeVisible();
        const id = await save("sale", {
          customerName: "Shop",
          day: "2026-02-02",
          requestId: randomUUID(),
          items: [{ product, quantity: 2, price: 2000 }],
        });
        const w = await (await page.request.get("/api/workspace")).json();
        expect(w.orders.find((o) => o.id === id).cost).toBe(1700);
        expect(w.orders.find((o) => o.id === original).items[0].remaining).toBe(
          3,
        );
      });
      test("Lost inventory groups receipts by product and sorts every column in both directions", async ({
        page,
      }) => {
        await registerApi(page.request);
        const save = (action, fields) =>
          saveApi(page.request, { action, ...fields });
        const supplier = await save("supplier", { name: "Warehouse" });
        const card = await save("finance", {
          kind: "card",
          name: "Card",
          balance: 0,
        });
        const products = [
          ["Cable 10", "10000001", [[3, 400]]],
          [
            "Cable 2",
            "30000001",
            [
              [1, 250],
              [4, 1100],
            ],
          ],
          ["Adapter", "20000001", [[2, 600]]],
        ];
        for (const [name, upc, lots] of products) {
          const product = await save("product", { name, upc, price: 1200 });
          for (const [quantity, price] of lots) {
            const reference = name + " at " + price;
            const purchase = await save("purchase", {
              supplier,
              card,
              reference,
              day: "2026-01-01",
              status: "Received",
              requestId: randomUUID(),
              items: [{ product, quantity, price }],
            });
            await save("loss", {
              product,
              purchase,
              quantity,
              day: "2026-02-01",
              requestId: randomUUID(),
              note: "Recorded " + reference,
            });
          }
        }
        await visit(page, "/inventory");
        await page.getByRole("button", { name: "Lost", exact: true }).click();
        const table = page.getByRole("table");
        const names = table.locator("tbody button[aria-expanded]");
        const header = (name) =>
          table.getByRole("columnheader", { name, exact: true });
        const alpha = ["Adapter", "Cable 2", "Cable 10"];
        await expect(names).toHaveText(alpha);
        await expect(header("Product")).toHaveAttribute(
          "aria-sort",
          "ascending",
        );
        for (const [column, ascending] of [
          ["UPC", ["Cable 10", "Adapter", "Cable 2"]],
          ["Lost units", ["Adapter", "Cable 10", "Cable 2"]],
          ["Unit cost", ["Cable 2", "Cable 10", "Adapter"]],
          ["Product", alpha],
        ]) {
          const button = header(column).getByRole("button");
          await button.focus();
          await button.press("Enter");
          await expect(header(column)).toHaveAttribute(
            "aria-sort",
            "ascending",
          );
          await expect(names).toHaveText(ascending);
          await button.click();
          await expect(header(column)).toHaveAttribute(
            "aria-sort",
            "descending",
          );
          await expect(names).toHaveText([...ascending].reverse());
        }
        const search = page.getByRole("textbox", { name: "Search records" });
        await search.fill("Recorded Cable 2 at 250");
        await expect(names).toHaveText(["Cable 2"]);
        const summary = table
          .getByRole("row")
          .filter({
            has: page.getByRole("button", { name: "Cable 2", exact: true }),
          });
        await expect(summary.getByRole("cell")).toHaveText([
          "Cable 2",
          "30000001",
          "5",
          "$2.50",
        ]);
        await search.fill("");
        await names.filter({ hasText: "Cable 2" }).click();
        const detail = table
          .locator(".detail-row")
          .filter({ hasText: "Cable 2 at 250" });
        await detail.getByRole("button", { name: "Undo loss" }).click();
        await dialog(page)
          .getByRole("button", { name: "Restore units" })
          .click();
        await expect(summary.getByRole("cell")).toHaveText([
          "Cable 2",
          "30000001",
          "4",
          "$11.00",
        ]);
        await expect(detail).toHaveCount(0);
        await search.fill("20000001");
        await names.filter({ hasText: "Adapter" }).click();
        await table.getByRole("button", { name: "Undo loss" }).click();
        await dialog(page).getByLabel("Units to restore").fill("2");
        await dialog(page)
          .getByRole("button", { name: "Restore units" })
          .click();
        await expect(
          page.getByText("No matching inventory losses."),
        ).toBeVisible();
        await search.fill("");
        await expect(names).toHaveText(["Cable 10", "Cable 2"]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
      });
      test("collapsed cards sort independently by accessible order, date and status headers", async ({
        page,
      }) => {
        await registerApi(page.request);
        const save = (action, fields) =>
          saveApi(page.request, { action, ...fields });
        const product = await save("product", {
          name: "Cable",
          upc: "12345678",
          price: 1000,
        });
        const card = await save("finance", {
          kind: "card",
          name: "Card",
          balance: 0,
        });
        const bankId = await save("finance", {
          kind: "bank",
          name: "Bank",
          balance: 0,
        });
        const refsByType = {};
        for (const [name, kind] of [
          ["North", "supplier"],
          ["South", "supplier"],
          ["Market", "purchaser"],
          ["Outlet", "purchaser"],
        ]) {
          const party = await save(kind, { name });
          if (kind === "supplier") {
            for (const [ref, date, status] of [
              ["10", "01", "Received"],
              ["2", "02", "Received"],
              ["3", "02", "Ordered"],
            ])
              await save("purchase", {
                supplier: party,
                card,
                reference: "PO-" + ref,
                day: "2026-01-" + date,
                status,
                requestId: randomUUID(),
                items: [{ product, quantity: 8, price: 100 }],
              });
          } else {
            const ids = [];
            for (const day of ["04", "05", "05"])
              ids.push(
                await save("sale", {
                  customer: party,
                  day: "2026-01-" + day,
                  requestId: randomUUID(),
                  items: [{ product, quantity: 1, price: 1000 }],
                }),
              );
            await save("finance", {
              kind: "payout",
              name: "Deposit",
              customer: party,
              saleIds: [ids[0]],
              completedOn: "2026-01-06",
              bankId,
            });
            const w = await (await page.request.get("/api/workspace")).json();
            refsByType[name] = ids.map(
              (id) => w.orders.find((o) => o.id === id).reference,
            );
          }
        }
        for (const [path, name, other] of [
          ["suppliers", "North", "South"],
          ["purchasers", "Market", "Outlet"],
        ]) {
          await visit(page, "/" + path);
          await expect(page.locator("main table")).toHaveCount(0);
          const group = await expandOrders(page, name);
          const header = (k) =>
            group.getByRole("columnheader", { name: k, exact: true });
          const sort = async (k, direction) => {
            await header(k).getByRole("button", { name: k }).click();
            await expect(header(k)).toHaveAttribute("aria-sort", direction);
          };
          const rows = group.locator("tbody td:first-child");
          const [a, b, c] = refsByType[name] ?? ["PO-10", "PO-2", "PO-3"];
          await expect(header("Date")).toHaveAttribute(
            "aria-sort",
            "descending",
          );
          await expect(rows).toHaveText([b, c, a]);
          await sort("Date", "ascending");
          await expect(rows).toHaveText([a, b, c]);
          await sort("Order", "ascending");
          await expect(rows).toHaveText(
            path === "suppliers" ? [b, c, a] : [a, b, c],
          );
          await sort("Order", "descending");
          await expect(rows).toHaveText(
            path === "suppliers" ? [a, c, b] : [c, b, a],
          );
          await sort("Status", "ascending");
          await expect(rows).toHaveText(
            path === "suppliers" ? [c, b, a] : [a, b, c],
          );
          await sort("Status", "descending");
          await expect(rows).toHaveText(
            path === "suppliers" ? [b, a, c] : [b, c, a],
          );
          const sibling = await expandOrders(page, other);
          await expect(
            sibling.getByRole("columnheader", { name: "Date" }),
          ).toHaveAttribute("aria-sort", "descending");
          await group.getByRole("button", { name: "Collapse " + name }).click();
          await expandOrders(page, name);
          await expect(header("Status")).toHaveAttribute(
            "aria-sort",
            "descending",
          );
          await header("Date").getByRole("button").focus();
          await page.keyboard.press("Enter");
          await expect(header("Date")).toHaveAttribute(
            "aria-sort",
            "descending",
          );
          await expect(header("Total").getByRole("button")).toHaveCount(0);
        }
      });
      test("settings placement, account changes, cashback, lost inventory and bank payouts", async ({
        page,
      }) => {
        test.setTimeout(110000);
        const account = await registerApi(page.request);
        const save = (action, fields) =>
          saveApi(page.request, { action, ...fields });
        const state = async () =>
          (await page.request.get("/api/workspace")).json();
        const product = await save("product", {
          name: "Warehouse scanner",
          upc: "10000001",
          price: 1000,
        });
        await save("supplier", { name: "Newegg", website: "" });
        const buyer = await save("purchaser", { name: "Market", website: "" });
        const card = await save("finance", {
          kind: "card",
          name: "Sapphire Preferred",
          balance: 0,
        });
        await save("reward", { scope: "default", card, rate: 100 });
        const bank = await save("finance", {
          kind: "bank",
          name: "Checking",
          balance: 7000,
        });
        await visit(page, "/");
        const trigger = page.getByRole("button", {
          name: phone ? "Open settings" : "Open profile settings",
          exact: true,
        });
        await trigger.click();
        const settings = page.getByRole("dialog", { name: "Settings" });
        await expect(settings.getByLabel("Full name")).toHaveValue(
          account.name,
        );
        const box = await settings.boundingBox(),
          anchor = await trigger.boundingBox();
        const { width, height } = page.viewportSize();
        expect(box.width).toBeLessThan(width - 20);
        expect(box.height).toBeLessThan(height * 0.8);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        if (phone)
          expect(Math.abs(box.y - anchor.y - anchor.height)).toBeLessThan(14);
        else
          expect(
            Math.abs(
              box.x - (await page.locator(".sidebar").boundingBox()).width,
            ),
          ).toBeLessThan(14);
        await page.keyboard.press("Escape");
        await expect(settings).toHaveCount(0);
        await trigger.click();
        await page
          .locator("h1")
          .click({ position: { x: 4, y: 4 }, force: true });
        // The page heading can sit behind the anchored panel on narrow screens.
        if (await settings.count()) await page.mouse.click(3, height - 4);
        await expect(settings).toHaveCount(0);
        await trigger.click();
        await choose(page, "Appearance", "Dark");
        await expect(settings).toBeVisible();
        const user = "rev" + randomUUID().slice(0, 8),
          newPass = "Revised browser account 1629!";
        await settings.getByLabel("Full name").fill("Riley Smith");
        await settings.getByLabel("Username").fill(user);
        await settings
          .getByLabel("Email", { exact: true })
          .fill(user + "@example.test");
        await settings.getByLabel("Phone number").fill("4155550123");
        await settings.getByLabel("New password").fill(newPass);
        await settings.getByLabel("Current password").fill("wrong");
        await settings
          .getByRole("button", { name: "Save account details" })
          .click();
        await expect(settings.getByRole("alert")).toContainText(
          "current password",
        );
        await settings.getByLabel("Current password").fill(password);
        await settings
          .getByRole("button", { name: "Save account details" })
          .click();
        await expect(settings.getByRole("status")).toHaveText(
          "Account updated.",
        );
        await page.request.post("/api/auth/logout", { data: {} });
        expect(
          (
            await page.request.post("/api/auth/login", {
              data: { identifier: account.username, password },
            })
          ).status(),
        ).toBe(401);
        await visit(page, "/login");
        await page.locator("[name=identifier]").fill(user);
        await page.locator("[name=password]").fill(newPass);
        await page
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
        await expect(page).toHaveURL(/\/$/);
        await visit(page, "/suppliers");
        const search = page.getByRole("textbox", { name: "Search records" });
        await search.click();
        expect(
          await search.evaluate((el) => getComputedStyle(el).outlineStyle),
        ).toBe("none");
        expect(
          await search.evaluate(
            (el) => getComputedStyle(el.closest(".search")).boxShadow,
          ),
        ).not.toBe("none");
        await page.clock.setFixedTime(new Date("2026-07-01T06:45:00Z"));
        await page.getByRole("button", { name: "New supplier order" }).click();
        await expect(page.getByLabel("Order date")).toHaveValue("2026-06-30");
        await choose(page, "Order status", "Received");
        await page.getByLabel("Order number").fill("NE-11");
        await choose(page, "Product 1", "Warehouse scanner");
        await page.getByLabel("Quantity 1", { exact: true }).fill("3");
        await choose(page, "Cashback calculation", "Custom percentage");
        await page.getByLabel("Cashback rate (%)").fill("11");
        await clickSave(page, "Record order");
        const order = () =>
          page.getByRole("button", { name: "NE-11", exact: true });
        await expect(
          page.getByRole("button", { name: "Expand Newegg" }),
        ).toHaveAttribute("aria-expanded", "false");
        await expect(order()).toHaveCount(0);
        await page.getByRole("button", { name: "Expand Newegg" }).click();
        await order().click();
        await expect(dialog(page)).toContainText("$3.30");
        await page.getByRole("button", { name: "Edit order" }).click();
        await choose(page, "Cashback calculation", "Exact amount");
        await page.getByLabel("Cashback amount ($)").fill("2.77");
        await clickSave(page, "Save changes");
        expect((await state()).orders[0].cashback).toBe(277);
        await order().click();
        await page.getByRole("button", { name: "Edit order" }).click();
        await choose(page, "Cashback calculation", "Automatic");
        await clickSave(page, "Save changes");
        expect((await state()).orders[0].cashback).toBe(30);
        await visit(page, "/inventory");
        await page
          .getByRole("button", { name: "Warehouse scanner", exact: true })
          .click();
        await page.getByRole("button", { name: "Mark as lost" }).click();
        await page.getByLabel("Units lost").fill("1");
        await page.getByLabel("Note (optional)").fill("Broken at receiving");
        await clickSave(page);
        await page.getByRole("button", { name: "Lost", exact: true }).click();
        await page
          .getByRole("button", { name: "Warehouse scanner", exact: true })
          .click();
        await expect(page.locator("main")).toContainText("Broken at receiving");
        await expect(page.locator("main")).toContainText("$10.00");
        const sale = await save("sale", {
          customer: buyer,
          requestId: randomUUID(),
          day: "2026-06-30",
          items: [{ product, quantity: 2, price: 2500 }],
        });
        await visit(page, "/purchasers");
        await expect(
          page.getByRole("button", { name: "Expand Market" }),
        ).toHaveAttribute("aria-expanded", "false");
        await expect(page.locator("tbody tr")).toHaveCount(0);
        await page.getByRole("button", { name: "Expand Market" }).click();
        await expect(page.locator("tbody tr")).toHaveCount(1);
        await save("finance", {
          kind: "payout",
          customer: buyer,
          name: "Market settlement",
          saleIds: [sale],
        });
        await visit(page, "/payouts");
        const pending = page.locator("section").filter({
          has: page.getByRole("heading", {
            name: "Pending payouts",
            exact: true,
          }),
        });
        const completed = page.locator("section").filter({
          has: page.getByRole("heading", {
            name: "Completed payouts",
            exact: true,
          }),
        });
        await expandPayouts(pending, "Market");
        await pending
          .getByRole("button", { name: /Market Pending Payout 1/ })
          .click();
        await choose(page, "Payout status", "Completed");
        await choose(page, "Receiving bank", "Checking");
        await clickSave(page);
        await expandPayouts(completed, "Market");
        await expect(
          completed.getByRole("button", { name: /Market Payout 1/ }),
        ).toContainText("Checking");
        const w = await state();
        expect(w.finances.find((f) => f.id === bank).balance).toBe(7000);
        expect(w.orders.find((o) => o.id === sale).payment).toBe("Paid");
        await completed
          .getByRole("button", { name: /Market Payout 1/ })
          .click();
        await choose(page, "Payout status", "Pending");
        await clickSave(page);
        await expandPayouts(pending, "Market");
        await expect(
          pending.getByRole("button", { name: /Market Pending Payout 1/ }),
        ).toBeVisible();
        expect((await state()).orders.find((o) => o.id === sale).payment).toBe(
          "Pending",
        );
      });
    },
  );
}

test("outside clicks and Escape dismiss the dropdown before its card", async ({ page }) => {
  await registerApi(page.request);
  await visit(page, "/payouts");
  await page.getByRole("button", { name: "Add payouts" }).click();
  const purchaser = dialog(page).getByRole("combobox", { name: "Purchaser", exact: true });
  await dialog(page).getByLabel("Purchaser name").fill("Draft purchaser");
  await purchaser.click();
  await page.mouse.click(2, 2);
  await expect(purchaser).toHaveAttribute("aria-expanded", "false");
  await expect(purchaser).toBeFocused();
  await expect(dialog(page).getByLabel("Purchaser name")).toHaveValue("Draft purchaser");
  await purchaser.click();
  await page.keyboard.press("Escape");
  await expect(purchaser).toHaveAttribute("aria-expanded", "false");
  await expect(purchaser).toBeFocused();
  await page.mouse.click(2, 2);
  await expect(dialog(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Open settings", exact: true }).last().click();
  const appearance = dialog(page).getByRole("combobox", { name: "Appearance" });
  await appearance.click();
  await page.getByRole("heading", { name: "Payouts", exact: true }).click();
  await expect(appearance).toHaveAttribute("aria-expanded", "false");
  await expect(appearance).toBeFocused();
  await page.getByRole("heading", { name: "Payouts", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
});

test("supplier and purchaser orders save and reopen named charges and payments", async ({ page }) => {
  await registerApi(page.request);
  const save = (action, fields) => saveApi(page.request, { action, ...fields });
  await save("product", { upc: "123456789012", name: "Cable", price: 10000 });
  await save("finance", { kind: "card", name: "Card", balance: 0 });
  await save("supplier", { name: "Atlas" });
  for (const purchase of [true, false]) {
    const path = purchase ? "/suppliers" : "/purchasers";
    const party = purchase ? "Atlas" : "Market";
    await visit(page, path);
    await page.getByRole("button", { name: purchase ? "New supplier order" : "New purchaser order" }).click();
    if (purchase) {
      await page.getByLabel("Order number").fill("Receipt");
      await choose(page, "Order status", "Received");
    } else {
      await page.getByLabel("Customer name").fill(party);
    }
    await choose(page, "Product 1", purchase ? "Cable" : "Cable · 1 available");
    await page.getByRole("button", { name: "Add adjustment" }).click();
    await page.getByLabel("Adjustment name 1").fill("Packing");
    await page.getByLabel("Adjustment amount 1").fill("5");
    await page.getByRole("button", { name: "Add adjustment" }).click();
    await choose(page, "Adjustment type 2", "Payment");
    await page.getByLabel("Adjustment name 2").fill("Prepaid balance");
    await page.getByLabel("Adjustment amount 2").fill("25");
    await expect(dialog(page).getByText("Amount due").locator("..")).toContainText("$80.00");
    await clickSave(page, "Record order");
    await page.reload();
    const group = await expandOrders(page, party);
    await group.getByRole("button", { name: purchase ? "Receipt" : /SO-/ }).click();
    await expect(dialog(page).getByText("Order total").locator("..")).toContainText("$105.00");
    await expect(dialog(page).getByText("Amount due").locator("..")).toContainText("$80.00");
    await page.getByRole("button", { name: "Edit order" }).click();
    await expect(page.getByLabel("Adjustment name 2")).toHaveValue("Prepaid balance");
    await page.getByRole("button", { name: "Remove adjustment 1" }).click();
    await clickSave(page, "Save changes");
    await group.getByRole("button", { name: purchase ? "Receipt" : /SO-/ }).click();
    await expect(dialog(page).getByText("Amount due").locator("..")).toContainText("$75.00");
    await page.keyboard.press("Escape");
  }
});

test("a backdated completion moves between separate payout sequences and restores its expected date on reopening", async ({
  page,
}) => {
  await registerApi(page.request);
  const save = (action, data) => saveApi(page.request, { action, ...data });
  const customer = await save("purchaser", { name: "Points4Days" });
  const bankId = await save("finance", {
    kind: "bank",
    name: "Deposits",
    balance: 0,
  });
  const payout = (data) =>
    save("finance", { kind: "payout", customer, ...data });
  await payout({ completedOn: "2026-04-01", bankId, balance: 100 });
  await payout({ completedOn: "2026-04-20", bankId, balance: 2000 });
  await payout({ expectedOn: "2026-04-15", balance: 1500 });
  await visit(page, "/payouts");
  await page.getByRole("button", { name: "Add payouts" }).click();
  await choose(page, "Purchaser", "Points4Days");
  await page.getByLabel("Expected payout date").fill("2026-04-05");
  await page.getByLabel("Manual amount ($)").fill("5");
  await clickSave(page);
  const card = (name) =>
    page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
  const pending = card("Pending payouts"),
    completed = card("Completed payouts");
  await expandPayouts(pending, "Points4Days");
  await expandPayouts(completed, "Points4Days");
  const p = (n) =>
    pending.getByRole("button", {
      name: new RegExp("Points4Days Pending Payout " + n + "\\b"),
    });
  const c = (n) =>
    completed.getByRole("button", {
      name: new RegExp("Points4Days Payout " + n + "\\b"),
    });
  await expect(p(1)).toContainText("$5.00");
  await expect(p(2)).toContainText("$15.00");
  await p(1).click();
  await choose(page, "Payout status", "Completed");
  await choose(page, "Receiving bank", "Deposits");
  await page.getByLabel("Completion date").fill("2026-04-10");
  await clickSave(page);
  await expect(p(1)).toContainText("$15.00");
  await expect(c(2)).toContainText("$5.00");
  await expect(c(3)).toContainText("$20.00");
  await c(2).click();
  await choose(page, "Payout status", "Pending");
  await expect(page.getByLabel("Expected payout date")).toHaveValue(
    "2026-04-05",
  );
  await clickSave(page);
  await page.reload();
  await expandPayouts(pending, "Points4Days");
  await expandPayouts(completed, "Points4Days");
  await expect(p(1)).toContainText("$5.00");
  await expect(c(2)).toContainText("$20.00");
});
