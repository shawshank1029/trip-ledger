import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

const LEDGER_URL =
  "https://script.google.com/macros/s/AKfycbzlb2RkqSPSajVsRmzDP_BO7n4NN5J8_hES9FTNTRbaNt3khM_NF7Ji-8ThyetdKqfK/exec";

test("the home page is the trip list and keeps the home-screen help", () => {
  const html = read("index.html");
  assert.match(html, /lang="zh-Hant"/);
  assert.match(html, /<title>我的旅帳<\/title>/);
  assert.match(html, /<h1>我的旅帳<\/h1>/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="旅帳"/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /rel="manifest" href="manifest\.webmanifest\?v=[^"]+"/);
  assert.match(html, /rel="apple-touch-icon" href="apple-touch-icon\.png\?v=[^"]+"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /id="trip-list"/);
  assert.match(html, /加入主畫面/);
  assert.match(html, /用 Safari 打開/);
  assert.match(html, /打開為網頁 App/);
  assert.match(html, /分享/);
  assert.doesNotMatch(html, /<iframe/);
  assert.doesNotMatch(html, /script\.google\.com/);
  assert.doesNotMatch(html, /openExternalBrowser/);
  assert.doesNotMatch(html, /line\.me|discord\.gg|discord\.com/);
});

test("trips.json seeds the Hakuba ledger", () => {
  const trips = JSON.parse(read("trips.json"));
  assert.deepEqual(trips, [
    {
      slug: "2026-12-hakuba",
      name: "白馬 分帳 2026",
      start: "2026-12-26",
      end: "2027-01-01",
      ledgerUrl: LEDGER_URL,
    },
  ]);
});

test("the trip page is an iPhone home-screen shell around that ledger", () => {
  const html = read("2026-12-hakuba/index.html");
  assert.match(html, /lang="zh-Hant"/);
  assert.match(html, /<title>白馬 分帳 2026<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="白馬 分帳 2026"/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /rel="manifest" href="manifest\.webmanifest\?v=[^"]+"/);
  assert.match(html, /rel="apple-touch-icon" href="\.\.\/apple-touch-icon\.png\?v=[^"]+"/);
  assert.match(html, /href="\.\.\/styles\.css\?v=[^"]+"/);
  assert.match(html, /src="\.\.\/app\.js\?v=[^"]+"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /data-slug="2026-12-hakuba"/);
  assert.match(html, /data-trips="\.\.\/trips\.json"/);
  assert.ok(html.includes(`src="${LEDGER_URL}"`));
  assert.ok(html.includes(`data-ledger-url="${LEDGER_URL}"`));
  assert.match(html, /href="\.\.\/"/);
  assert.match(html, /← 列表/);
  assert.match(html, /加入主畫面/);
  assert.match(html, /用 Safari 打開/);
  assert.match(html, /打開為網頁 App/);
  assert.match(html, /分享/);
  assert.match(html, /名稱是「白馬 分帳 2026」/);
  assert.doesNotMatch(html, /openExternalBrowser/);
  assert.doesNotMatch(html, /line\.me|discord\.gg|discord\.com/);
  assert.equal(fs.existsSync(path.join(root, "2026-12-hakuba/app.js")), false);
  assert.equal(fs.existsSync(path.join(root, "2026-12-hakuba/shell.js")), false);
  assert.equal(fs.existsSync(path.join(root, "2026-12-hakuba/styles.css")), false);
});

test("the trip manifest is a standalone app for that folder", () => {
  const manifestPath = path.join(root, "2026-12-hakuba/manifest.webmanifest");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.name, "白馬 分帳 2026");
  assert.equal(manifest.short_name, "旅帳");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.lang, "zh-Hant");
  for (const icon of manifest.icons) {
    const file = path.resolve(path.dirname(manifestPath), icon.src.split(/[?#]/)[0]);
    assert.equal(fs.existsSync(file), true, icon.src);
  }
});

test("the shell reads the ledger URL instead of hardcoding it", () => {
  const shell = read("shell.js");
  assert.match(shell, /resolveLedgerUrl/);
  assert.match(shell, /loadLedgerUrl/);
  assert.doesNotMatch(shell, /LEDGER_URL/);
  assert.doesNotMatch(shell, /script\.google\.com/);
  assert.doesNotMatch(read("app.js"), /script\.google\.com/);
  assert.doesNotMatch(read("app.js"), /AKfycbz/);
});

test("the manifest installs a standalone 旅帳", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "旅帳");
  assert.equal(manifest.short_name, "旅帳");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.lang, "zh-Hant");
  for (const icon of manifest.icons) {
    assert.equal(fs.existsSync(path.join(root, icon.src.split(/[?#]/)[0])), true, icon.src);
  }
});

test("icons are opaque PNGs at the home-screen sizes", () => {
  const expected = {
    "apple-touch-icon.png": 180,
    "icons/icon-192.png": 192,
    "icons/icon-512.png": 512,
    "icons/favicon-32.png": 32,
  };
  for (const [file, size] of Object.entries(expected)) {
    const buf = fs.readFileSync(path.join(root, file));
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
    const colorType = buf[25];
    assert.equal(colorType, 2, `${file} should be RGB without an alpha channel`);
  }
});

test("the shell does not redirect the page, schedule by date, or add a second share URL", () => {
  const runtime = ["shell.js", "app.js", "index.html", "styles.css", "manifest.webmanifest"]
    .map((file) => read(file))
    .join("\n");
  assert.doesNotMatch(runtime, /openExternalBrowser/);
  assert.doesNotMatch(runtime, /new Date|Date\.now|getFullYear|getMonth|getDate/);
  assert.doesNotMatch(runtime, /location\.(replace|assign)|location\.href\s*=|window\.open/);
  assert.doesNotMatch(runtime, /URLSearchParams/);
  assert.doesNotMatch(runtime, /line\.me|discord\.gg/);
  assert.equal(read("app.js").includes("x-safari-https://"), false);
});
