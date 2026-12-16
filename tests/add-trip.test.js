import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { addTrip, isValidDate, renderTrip } from "../scripts/add-trip.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = path.join(repoRoot, "scripts/add-trip.mjs");
const LEDGER = "https://example.com/ledger";

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "trip-ledger-"));
}

function readTrips(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "trips.json"), "utf8"));
}

function trip(overrides = {}) {
  return {
    slug: "2026-12-hakuba",
    name: "白馬 分帳 2026",
    start: "2026-12-26",
    end: "2027-01-01",
    ledgerUrl: LEDGER,
    ...overrides,
  };
}

function runCli(args, root) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    env: { ...process.env, TRIP_LEDGER_ROOT: root },
  });
}

test("validates calendar dates", () => {
  assert.equal(isValidDate("2026-12-26"), true);
  assert.equal(isValidDate("2028-02-29"), true);
  assert.equal(isValidDate("2026-02-29"), false);
  assert.equal(isValidDate("2026-13-01"), false);
  assert.equal(isValidDate("2026-00-10"), false);
  assert.equal(isValidDate("2026-12-32"), false);
  assert.equal(isValidDate("2026-2-01"), false);
  assert.equal(isValidDate("26-12-01"), false);
});

test("rejects an invalid slug before writing", () => {
  const root = tempRoot();
  assert.throws(
    () => addTrip({ root, ...trip({ slug: "2026-12-Hakuba" }) }),
    (error) => error.code === "invalid-slug",
  );
  assert.equal(fs.existsSync(path.join(root, "trips.json")), false);
  assert.equal(fs.existsSync(path.join(root, "2026-12-Hakuba")), false);
});

test("rejects bad names, dates, ranges, and ledger URLs", () => {
  const root = tempRoot();
  const cases = [
    [trip({ name: "  " }), "invalid-name"],
    [trip({ name: "壞\n名稱" }), "invalid-name"],
    [trip({ start: "2026-02-29" }), "invalid-date"],
    [trip({ end: "2027-13-01" }), "invalid-date"],
    [trip({ start: "2027-01-06", end: "2026-12-26" }), "invalid-range"],
    [trip({ ledgerUrl: "http://example.com/ledger" }), "invalid-url"],
    [trip({ ledgerUrl: "https://user:secret@example.com/ledger" }), "invalid-url"],
    [trip({ ledgerUrl: "javascript:alert(1)" }), "invalid-url"],
  ];
  for (const [input, code] of cases) {
    assert.throws(() => addTrip({ root, ...input }), (error) => error.code === code, code);
  }
  assert.equal(fs.existsSync(path.join(root, "trips.json")), false);
});

test("appends a trip and generates its page from the template", () => {
  const root = tempRoot();
  fs.writeFileSync(path.join(root, "trips.json"), "[]\n");
  const first = addTrip({
    root,
    ...trip({
      slug: "2025-01-osaka",
      name: "大阪 分帳",
      start: "2025-01-02",
      end: "2025-01-06",
      ledgerUrl: "https://example.com/osaka",
    }),
  });
  const second = addTrip({
    root,
    ...trip({
      name: `白馬 <script>alert("x")</script>`,
      ledgerUrl: "https://example.com/exec?a=1&b=2",
    }),
  });
  assert.equal(first.slug, "2025-01-osaka");
  assert.equal(second.name, `白馬 <script>alert("x")</script>`);
  assert.deepEqual(
    readTrips(root).map((item) => item.slug),
    ["2025-01-osaka", "2026-12-hakuba"],
  );

  const html = fs.readFileSync(path.join(root, "2026-12-hakuba/index.html"), "utf8");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "2026-12-hakuba/manifest.webmanifest"), "utf8"),
  );
  assert.match(html, /src="https:\/\/example\.com\/exec\?a=1&amp;b=2"/);
  assert.match(html, /data-ledger-url="https:\/\/example\.com\/exec\?a=1&amp;b=2"/);
  assert.match(html, /白馬 &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.equal(manifest.name, second.name);
  assert.equal(manifest.short_name, "旅帳");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  const version = fs.readFileSync(path.join(repoRoot, "version.txt"), "utf8").trim();
  assert.equal(manifest.icons[0].src, `../icons/icon-192.png?v=${version}`);
});

test("rejects a duplicate slug and leaves the list unchanged", () => {
  const root = tempRoot();
  addTrip({ root, ...trip() });
  const before = fs.readFileSync(path.join(root, "trips.json"), "utf8");
  const page = fs.readFileSync(path.join(root, "2026-12-hakuba/index.html"), "utf8");
  assert.throws(
    () => addTrip({ root, ...trip({ name: "另一個名字" }) }),
    (error) => error.code === "duplicate",
  );
  assert.equal(fs.readFileSync(path.join(root, "trips.json"), "utf8"), before);
  assert.equal(fs.readFileSync(path.join(root, "2026-12-hakuba/index.html"), "utf8"), page);
  assert.equal(readTrips(root).length, 1);
});

test("the CLI adds a trip, then rejects a duplicate and a bad slug", () => {
  const root = tempRoot();
  const args = ["2026-12-hakuba", "白馬 分帳 2026", "2026-12-26", "2027-01-01", LEDGER];
  const created = runCli(args, root);
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /2026-12-hakuba/);
  assert.equal(readTrips(root)[0].name, "白馬 分帳 2026");
  assert.equal(fs.existsSync(path.join(root, "2026-12-hakuba/manifest.webmanifest")), true);

  const duplicate = runCli(args, root);
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /已經存在/);
  assert.equal(readTrips(root).length, 1);

  const invalid = runCli(["nope", "名稱", "2026-12-26", "2027-01-01", LEDGER], root);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /slug/);
  assert.equal(readTrips(root).length, 1);
  assert.equal(fs.existsSync(path.join(root, "nope")), false);

  const usage = runCli(["only-one"], root);
  assert.notEqual(usage.status, 0);
  assert.match(usage.stderr, /用法/);
});

test("the committed Hakuba page matches the template", () => {
  const trips = JSON.parse(fs.readFileSync(path.join(repoRoot, "trips.json"), "utf8"));
  const hakuba = trips.find((item) => item.slug === "2026-12-hakuba");
  const rendered = renderTrip(hakuba);
  assert.equal(fs.readFileSync(path.join(repoRoot, "2026-12-hakuba/index.html"), "utf8"), rendered.html);
  assert.equal(
    fs.readFileSync(path.join(repoRoot, "2026-12-hakuba/manifest.webmanifest"), "utf8"),
    rendered.manifest,
  );
});
