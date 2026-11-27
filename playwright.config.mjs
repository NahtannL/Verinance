import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  workers: 2,
  timeout: 60000,
  use: {
    ignoreHTTPSErrors: true,
    baseURL: "https://127.0.0.1:3319",
    viewport: { width: 1440, height: 960 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: { executablePath: process.env.BROWSER_BIN || undefined },
      },
    },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  expect: { timeout: 6000 },
  webServer: {
    command: "node --env-file-if-exists=.env.local tests/browser-server.mjs",
    ignoreHTTPSErrors: true,
    url: "https://127.0.0.1:3319",
    reuseExistingServer: false,
    timeout: 40000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 7000 },
  },
  reporter: "list",
});
