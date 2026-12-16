import fs from "node:fs";
import { expect, test } from "@playwright/test";

const LEDGER_PREFIX =
  "https://script.google.com/macros/s/AKfycbzlb2RkqSPSajVsRmzDP_BO7n4NN5J8_hES9FTNTRbaNt3khM_NF7Ji-8ThyetdKqfK/exec";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const LINE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.8.0";
const DISCORD =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Discord/212.0";
const CRIOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";

const shots = "/opt/cursor/artifacts";
fs.mkdirSync(shots, { recursive: true });

async function shot(page, name) {
  await page.screenshot({
    path: `${shots}/${name}.png`,
    mask: [page.locator("#ledger")],
    maskColor: "#f6f0e6",
  });
}

async function noHorizontalOverflow(page) {
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(widths.client).toBe(390);
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);
}

test.describe("iPhone Safari at 390px", () => {
  test.use({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 } });

  test("shows 加入主畫面 and the manual steps", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "safari");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.locator("#ledger")).toHaveAttribute("src", LEDGER_PREFIX);
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeVisible();
    await expect(page.getByRole("link", { name: "用 Safari 打開" })).toBeHidden();
    await noHorizontalOverflow(page);

    const stage = await page.locator("#stage").boundingBox();
    const bar = await page.locator("#install-bar").boundingBox();
    expect(stage.width).toBeLessThanOrEqual(390);
    expect(bar.width).toBeLessThanOrEqual(390);
    expect(bar.height).toBeGreaterThanOrEqual(44);
    expect(stage.y + stage.height).toBeLessThanOrEqual(bar.y + 1);

    await shot(page, "screenshot_iphone_add_button");
    await page.getByRole("button", { name: "加入主畫面" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "分享" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "加入主畫面" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "打開為網頁 App" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "請保持開啟" })).toBeVisible();
    await noHorizontalOverflow(page);
    await dialog.screenshot({ path: `${shots}/screenshot_add_to_home_steps.png` });
    await dialog.getByRole("button", { name: "知道了" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
    expect(pageErrors).toEqual([]);
  });
});

test.describe("home-screen standalone", () => {
  test.use({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 } });

  test("hides the install button and fills the screen", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, get: () => true });
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "standalone");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    const stage = await page.locator("#stage").boundingBox();
    expect(stage.y).toBeLessThan(2);
    expect(stage.height).toBeGreaterThan(820);
    expect(stage.width).toBeGreaterThan(380);
    await noHorizontalOverflow(page);
    await shot(page, "screenshot_standalone");
  });

  test("display-mode standalone does not redirect", async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        if (String(query).includes("display-mode: standalone")) {
          return {
            matches: true,
            media: String(query),
            addListener() {},
            removeListener() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() { return false; },
          };
        }
        return original(query);
      };
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "standalone");
    await expect(page.locator("#install-bar")).toBeHidden();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
  });
});

test.describe("LINE in-app browser", () => {
  test.use({ userAgent: LINE, viewport: { width: 390, height: 844 } });

  test("tries the same URL in Safari, then stays and shows help", async ({ page }) => {
    await page.addInitScript(() => {
      window.__TRIP_LEDGER_HANDOFF_MS = 200;
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "in-app");
    await expect(page.locator("body")).toHaveAttribute("data-attempted", "1");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    const link = page.getByRole("link", { name: "用 Safari 打開" });
    await expect(link).toBeVisible();
    const href = await link.getAttribute("href");
    const expected = page.url().replace(/^https:\/\//, "x-safari-https://");
    expect(href).toBe(expected);
    expect(href).not.toContain("openExternalBrowser");
    expect(new URL(page.url()).search).toBe("");
    await expect(page.getByText("在 Safari 開啟")).toBeVisible();
    await expect(page.getByText("不一定會成功")).toBeVisible();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
    await noHorizontalOverflow(page);
    await shot(page, "screenshot_line_safari_help");

    await page.reload();
    await expect(page.locator("body")).toHaveAttribute("data-attempted", "0");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    await expect(page.getByRole("link", { name: "用 Safari 打開" })).toHaveAttribute("href", expected);
  });
});

test.describe("Discord in-app browser", () => {
  test.use({ userAgent: DISCORD, viewport: { width: 390, height: 844 } });

  test("uses the same Safari handoff URL as LINE", async ({ page }) => {
    await page.addInitScript(() => {
      window.__TRIP_LEDGER_HANDOFF_MS = 200;
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    const href = await page.getByRole("link", { name: "用 Safari 打開" }).getAttribute("href");
    expect(href).toBe(page.url().replace(/^https:\/\//, "x-safari-https://"));
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await noHorizontalOverflow(page);
  });
});

test.describe("iOS Chrome", () => {
  test.use({ userAgent: CRIOS, viewport: { width: 390, height: 844 } });

  test("does not redirect", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "other");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.locator("#install-bar")).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
    await noHorizontalOverflow(page);
  });
});

test("serves the web app manifest", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await response.json();
  expect(manifest.name).toBe("旅帳");
  expect(manifest.display).toBe("standalone");
});

test("the live ledger response can be framed", async ({ page }) => {
  const responsePromise = page.waitForResponse(
    (response) => response.url().startsWith(LEDGER_PREFIX) && response.request().resourceType() === "document",
    { timeout: 25000 },
  );
  await page.goto("/");
  const response = await responsePromise;
  const headers = response.headers();
  await page.locator("#loading").waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
  const report = {
    status: response.status(),
    xFrameOptions: headers["x-frame-options"] || "",
    contentSecurityPolicy: headers["content-security-policy"] || "",
    finalUrl: response.url(),
    frames: page.frames().map((frame) => frame.url()),
    loadingHidden: await page.locator("#loading").isHidden(),
  };
  fs.writeFileSync("/tmp/trip-ledger-frame.json", JSON.stringify(report, null, 2));
  expect(response.status()).toBeLessThan(400);
  expect(report.xFrameOptions.toLowerCase()).not.toMatch(/deny|sameorigin/);
  expect(report.contentSecurityPolicy.toLowerCase()).not.toContain("frame-ancestors");
});
