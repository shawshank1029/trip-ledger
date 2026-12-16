import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const LEDGER_PREFIX =
  "https://script.google.com/macros/s/AKfycbzlb2RkqSPSajVsRmzDP_BO7n4NN5J8_hES9FTNTRbaNt3khM_NF7Ji-8ThyetdKqfK/exec";
const RANGE = "12/26\u20131/1";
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

async function shot(page, name, maskLedger = false) {
  await page.screenshot({
    path: `${shots}/${name}.png`,
    ...(maskLedger ? { mask: [page.locator("#ledger")], maskColor: "#f6f0e6" } : {}),
  });
}

async function pinToday(page, iso = "2026-12-16") {
  await page.addInitScript((day) => {
    const mark = () => {
      if (document.documentElement) document.documentElement.dataset.today = day;
    };
    mark();
    document.addEventListener("DOMContentLoaded", mark);
  }, iso);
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

  test("lists 白馬, opens the ledger, and returns to the list", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await pinToday(page);
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "safari");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.getByRole("heading", { name: "我的旅帳" })).toBeVisible();
    const card = page.getByRole("link", { name: /白馬 分帳 2026/ });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("href", "./2026-12-hakuba/");
    await expect(card).toContainText(RANGE);
    await expect(card).toHaveClass("trip-card");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeVisible();
    await expect(page.getByRole("link", { name: "用 Safari 打開" })).toBeHidden();
    await noHorizontalOverflow(page);

    const cardBox = await card.boundingBox();
    const bar = await page.locator("#install-bar").boundingBox();
    expect(cardBox.width).toBeLessThanOrEqual(390);
    expect(cardBox.height).toBeGreaterThanOrEqual(44);
    expect(bar.width).toBeLessThanOrEqual(390);
    expect(bar.height).toBeGreaterThanOrEqual(44);
    await shot(page, "screenshot_list_page_390");

    await page.getByRole("button", { name: "加入主畫面" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "分享" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "加入主畫面" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "打開為網頁 App" })).toBeVisible();
    await expect(dialog.locator("li").filter({ hasText: "請保持開啟" })).toBeVisible();
    await expect(dialog.getByText("名稱是「旅帳」")).toBeVisible();
    await noHorizontalOverflow(page);
    await dialog.getByRole("button", { name: "知道了" }).click();
    await expect(dialog).toBeHidden();

    await card.click();
    await expect(page).toHaveURL(/\/2026-12-hakuba\/$/);
    await expect(page.locator("#ledger")).toHaveAttribute("src", LEDGER_PREFIX);
    await expect(page.getByRole("link", { name: "← 列表" })).toHaveAttribute("href", "../");
    await expect(page.getByRole("heading", { name: "白馬 分帳 2026" })).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-mode", "safari");
    await page.locator("#loading").waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
    await noHorizontalOverflow(page);

    const stage = await page.locator("#stage").boundingBox();
    const tripBar = await page.locator("#install-bar").boundingBox();
    const top = await page.locator(".topbar").boundingBox();
    expect(stage.width).toBeLessThanOrEqual(390);
    expect(top.height).toBeGreaterThanOrEqual(44);
    expect(stage.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(stage.y + stage.height).toBeLessThanOrEqual(tripBar.y + 1);
    await shot(page, "screenshot_trip_390", true);

    await page.getByRole("button", { name: "加入主畫面" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByText("名稱是「白馬 分帳 2026」")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "知道了" }).click();

    await page.getByRole("link", { name: "← 列表" }).click();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
    await expect(page.getByRole("heading", { name: "我的旅帳" })).toBeVisible();
    await expect(page.getByRole("link", { name: /白馬 分帳 2026/ })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("dims ended trips and keeps them after upcoming ones", async ({ page }) => {
    await pinToday(page, "2026-12-16");
    await page.route("**/trips.json", (route) => {
      route.fulfill({
        json: [
          {
            slug: "2025-01-osaka",
            name: "大阪 分帳",
            start: "2025-01-02",
            end: "2025-01-06",
            ledgerUrl: "https://example.com/osaka",
          },
          {
            slug: "2027-04-kyoto",
            name: "京都 分帳",
            start: "2027-04-01",
            end: "2027-04-05",
            ledgerUrl: "https://example.com/kyoto",
          },
          {
            slug: "2026-12-hakuba",
            name: "白馬 分帳 2026",
            start: "2026-12-26",
            end: "2027-01-01",
            ledgerUrl: LEDGER_PREFIX,
          },
          {
            slug: "../evil",
            name: "壞連結",
            start: "2026-08-01",
            end: "2026-08-02",
            ledgerUrl: "https://example.com/evil",
          },
        ],
      });
    });
    await page.goto("/");
    const cards = page.locator(".trip-card");
    await expect(cards).toHaveCount(4);
    await expect(cards.nth(0)).toHaveAttribute("href", "./2026-12-hakuba/");
    await expect(cards.nth(0)).toHaveClass("trip-card");
    await expect(cards.nth(1)).toHaveAttribute("href", "./2027-04-kyoto/");
    await expect(cards.nth(1)).toContainText("4/1\u20134/5");
    await expect(cards.nth(2)).toHaveAttribute("href", "./2025-01-osaka/");
    await expect(cards.nth(2)).toHaveClass("trip-card ended");
    await expect(cards.nth(2)).toContainText("已結束");
    await expect(cards.nth(3)).toContainText("壞連結");
    await expect(cards.nth(3)).toHaveClass("trip-card ended");
    expect(await cards.nth(3).evaluate((element) => element.tagName)).toBe("DIV");
    await noHorizontalOverflow(page);
  });

  test("renders a hostile trip name as text", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.route("**/trips.json", (route) => {
      route.fulfill({
        json: [
          {
            slug: "2026-12-hakuba",
            name: '<img src=x onerror="window.__xss=1">',
            start: "2026-12-26",
            end: "2027-01-01",
            ledgerUrl: LEDGER_PREFIX,
          },
        ],
      });
    });
    await page.goto("/");
    await expect(page.locator(".trip-name")).toHaveText('<img src=x onerror="window.__xss=1">');
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    expect(pageErrors).toEqual([]);
  });
});

test.describe("home-screen standalone", () => {
  test.use({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 } });

  test("hides the install button on the list and the trip", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, get: () => true });
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "standalone");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    await expect(page.getByRole("link", { name: /白馬 分帳 2026/ })).toBeVisible();
    await noHorizontalOverflow(page);

    await page.goto("/2026-12-hakuba/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "standalone");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    await expect(page.locator("#ledger")).toHaveAttribute("src", LEDGER_PREFIX);
    const top = await page.locator(".topbar").boundingBox();
    const stage = await page.locator("#stage").boundingBox();
    expect(top.y).toBeLessThan(2);
    expect(stage.y).toBeGreaterThanOrEqual(top.height - 1);
    expect(stage.height).toBeGreaterThan(760);
    expect(stage.width).toBeGreaterThan(380);
    await noHorizontalOverflow(page);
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
    await page.goto("/2026-12-hakuba/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "standalone");
    await expect(page.locator("#install-bar")).toBeHidden();
    await expect(page).toHaveURL(/\/2026-12-hakuba\/$/);
  });
});

test.describe("LINE in-app browser", () => {
  test.use({ userAgent: LINE, viewport: { width: 390, height: 844 } });

  test("tries the trip URL in Safari, then stays and shows help", async ({ page }) => {
    await page.addInitScript(() => {
      window.__TRIP_LEDGER_HANDOFF_MS = 200;
    });
    await page.goto("/2026-12-hakuba/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "in-app");
    await expect(page.locator("body")).toHaveAttribute("data-attempted", "1");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    const link = page.getByRole("link", { name: "用 Safari 打開" });
    await expect(link).toBeVisible();
    const href = await link.getAttribute("href");
    const expected = page.url().replace(/^https:\/\//, "x-safari-https://");
    expect(href).toBe(expected);
    expect(href).toContain("/2026-12-hakuba/");
    expect(href).not.toContain("openExternalBrowser");
    expect(new URL(page.url()).search).toBe("");
    await expect(page.getByText("在 Safari 開啟")).toBeVisible();
    await expect(page.getByText("不一定會成功")).toBeVisible();
    await expect(page).toHaveURL(/\/2026-12-hakuba\/$/);
    await noHorizontalOverflow(page);
    await shot(page, "screenshot_line_safari_help", true);

    await page.reload();
    await expect(page.locator("body")).toHaveAttribute("data-attempted", "0");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    await expect(page.getByRole("link", { name: "用 Safari 打開" })).toHaveAttribute("href", expected);
  });

  test("uses the same handoff on the list page", async ({ page }) => {
    await page.addInitScript(() => {
      window.__TRIP_LEDGER_HANDOFF_MS = 200;
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "in-app");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    const href = await page.getByRole("link", { name: "用 Safari 打開" }).getAttribute("href");
    expect(href).toBe(page.url().replace(/^https:\/\//, "x-safari-https://"));
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await noHorizontalOverflow(page);
  });
});

test.describe("Discord in-app browser", () => {
  test.use({ userAgent: DISCORD, viewport: { width: 390, height: 844 } });

  test("uses the same Safari handoff URL as LINE", async ({ page }) => {
    await page.addInitScript(() => {
      window.__TRIP_LEDGER_HANDOFF_MS = 200;
    });
    await page.goto("/2026-12-hakuba/");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "blocked");
    const href = await page.getByRole("link", { name: "用 Safari 打開" }).getAttribute("href");
    expect(href).toBe(page.url().replace(/^https:\/\//, "x-safari-https://"));
    await expect(page.getByRole("button", { name: "加入主畫面" })).toBeHidden();
    await noHorizontalOverflow(page);
  });
});

test.describe("iOS Chrome", () => {
  test.use({ userAgent: CRIOS, viewport: { width: 390, height: 844 } });

  test("does not redirect the list or the trip", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "other");
    await expect(page.locator("body")).toHaveAttribute("data-handoff", "idle");
    await expect(page.locator("#install-bar")).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    await expect(page).toHaveURL("https://127.0.0.1:4173/");
    await noHorizontalOverflow(page);

    await page.goto("/2026-12-hakuba/");
    await expect(page.locator("body")).toHaveAttribute("data-mode", "other");
    await expect(page.locator("#install-bar")).toBeHidden();
    await expect(page.locator("#safari-bar")).toBeHidden();
    await expect(page).toHaveURL(/\/2026-12-hakuba\/$/);
    await expect(page.locator("#ledger")).toHaveAttribute("src", LEDGER_PREFIX);
  });
});

test("serves valid list and trip manifests", async ({ request }) => {
  const rootResponse = await request.get("/manifest.webmanifest");
  expect(rootResponse.ok()).toBe(true);
  expect(rootResponse.headers()["content-type"]).toContain("application/manifest+json");
  const rootManifest = await rootResponse.json();
  expect(rootManifest.name).toBe("旅帳");
  expect(rootManifest.short_name).toBe("旅帳");
  expect(rootManifest.display).toBe("standalone");
  expect(rootManifest.start_url).toBe("./");
  expect(rootManifest.scope).toBe("./");
  expect(rootManifest.lang).toBe("zh-Hant");

  const tripResponse = await request.get("/2026-12-hakuba/manifest.webmanifest");
  expect(tripResponse.ok()).toBe(true);
  expect(tripResponse.headers()["content-type"]).toContain("application/manifest+json");
  const tripManifest = await tripResponse.json();
  expect(tripManifest.name).toBe("白馬 分帳 2026");
  expect(tripManifest.short_name).toBe("旅帳");
  expect(tripManifest.display).toBe("standalone");
  expect(tripManifest.start_url).toBe("./");
  expect(tripManifest.scope).toBe("./");
  expect(tripManifest.lang).toBe("zh-Hant");
  for (const icon of tripManifest.icons) {
    const iconUrl = new URL(icon.src, "https://127.0.0.1:4173/2026-12-hakuba/manifest.webmanifest");
    const iconResponse = await request.get(iconUrl.pathname);
    expect(iconResponse.ok()).toBe(true);
    expect(iconResponse.headers()["content-type"]).toContain("image/png");
  }
});

test("requests versioned assets and ignores a stale unversioned copy", async ({ page }) => {
  const version = fs.readFileSync(path.join(repoRoot, "version.txt"), "utf8").trim();
  const requested = [];
  const pageErrors = [];
  page.on("request", (request) => requested.push(request.url()));
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const asset = /\.(js|css)$/.test(url.pathname);
    if (asset && url.hostname === "127.0.0.1" && url.searchParams.get("v") !== version) {
      await route.fulfill({
        status: 200,
        contentType: url.pathname.endsWith(".css") ? "text/css" : "text/javascript",
        body: url.pathname.endsWith(".css")
          ? "body { background: rgb(255, 0, 0) !important; }"
          : "throw new Error('stale cached module');\n",
      });
      return;
    }
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /白馬 分帳 2026/ })).toBeVisible();
  await expect(page.getByText(RANGE)).toBeVisible();
  for (const name of ["styles.css", "app.js", "shell.js", "trips.js"]) {
    expect(requested.some((url) => url.includes(`/${name}?v=${version}`)), name).toBe(true);
  }
  const tripsUrl = requested.find((url) => url.includes("trips.json"));
  expect(tripsUrl).toBeTruthy();
  expect(new URL(tripsUrl).search).toBe("");
  const links = await page.locator("link[href], script[src]").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("href") || element.getAttribute("src")),
  );
  for (const name of ["styles.css", "app.js", "manifest.webmanifest", "apple-touch-icon.png", "icons/favicon-32.png"]) {
    expect(links.some((href) => href && href.includes(`${name}?v=${version}`)), name).toBe(true);
  }
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(246, 240, 230)");
  expect(pageErrors).toEqual([]);
  await noHorizontalOverflow(page);
});

test("shows a reload action when the trip list cannot load", async ({ page }) => {
  await page.route("**/trips.json", (route) => route.fulfill({ status: 500, body: "no" }));
  await page.goto("/");
  await expect(page.getByText("載入失敗，請重新整理")).toBeVisible();
  const button = page.getByRole("button", { name: "重新整理" });
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await noHorizontalOverflow(page);
  const reloaded = page.waitForRequest((request) => request.resourceType() === "document");
  await button.click();
  await reloaded;
  await expect(page.getByText("載入失敗，請重新整理")).toBeVisible();
});

test("shows a reload action when trip JSON is not a list", async ({ page }) => {
  await page.route("**/trips.json", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{\"ok\":true}",
    });
  });
  await page.goto("/");
  await expect(page.getByText("載入失敗，請重新整理")).toBeVisible();
  await expect(page.getByRole("button", { name: "重新整理" })).toBeVisible();
});

test("the live ledger response can be framed", async ({ page }) => {
  const responsePromise = page.waitForResponse(
    (response) => response.url().startsWith(LEDGER_PREFIX) && response.request().resourceType() === "document",
    { timeout: 25000 },
  );
  await page.goto("/2026-12-hakuba/");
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
