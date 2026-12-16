import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: /browser\.spec\.js/,
  timeout: 30000,
  expect: { timeout: 10000 },
  use: {
    baseURL: "https://127.0.0.1:4173",
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    timezoneId: "Asia/Taipei",
    locale: "zh-TW",
    channel: "chrome",
  },
  webServer: {
    command: "node tests/static-server.mjs",
    url: "https://127.0.0.1:4173/",
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
