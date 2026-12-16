import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LEDGER_URL } from "../shell.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

test("the page is an iPhone home-screen shell around the live ledger", () => {
  const html = read("index.html");
  assert.match(html, /lang="zh-Hant"/);
  assert.match(html, /<title>旅帳<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="旅帳"/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="apple-touch-icon\.png"/);
  assert.match(html, /viewport-fit=cover/);
  assert.ok(html.includes(`src="${LEDGER_URL}"`));
  assert.match(html, /加入主畫面/);
  assert.match(html, /用 Safari 打開/);
  assert.match(html, /打開為網頁 App/);
  assert.match(html, /分享/);
  assert.doesNotMatch(html, /openExternalBrowser/);
  assert.doesNotMatch(html, /line\.me|discord\.gg|discord\.com/);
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
    assert.equal(fs.existsSync(path.join(root, icon.src)), true);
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
