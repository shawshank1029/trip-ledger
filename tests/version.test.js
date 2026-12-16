import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bumpVersion, listVersionedFiles } from "../scripts/bump-version.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = path.join(root, "scripts/bump-version.mjs");
const REF_RE = /(?:\b(?:href|src)\s*=\s*|["']src["']\s*:\s*|from\s+)["']([^"']+)["']/g;

function sameOriginAssetRefs(text) {
  const refs = [];
  REF_RE.lastIndex = 0;
  let match = REF_RE.exec(text);
  while (match) {
    refs.push(match[1]);
    match = REF_RE.exec(text);
  }
  return refs.filter((ref) => {
    if (/^(?:https?:|\/\/|data:|mailto:|javascript:|#)/i.test(ref)) return false;
    const file = ref.split(/[?#]/)[0];
    if (file.endsWith("trips.json")) return false;
    return /\.(?:css|js|webmanifest|png)$/.test(file);
  });
}

function queryVersion(ref) {
  const query = ref.includes("?") ? ref.slice(ref.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get("v") || "";
}

test("every HTML and JS same-origin asset uses the current version", () => {
  const version = fs.readFileSync(path.join(root, "version.txt"), "utf8").trim();
  assert.match(version, /^\d{8}-\d+$/);
  const files = listVersionedFiles(root);
  const relative = new Set(files.map((file) => path.relative(root, file)));
  for (const required of [
    "index.html",
    "app.js",
    "shell.js",
    "manifest.webmanifest",
    path.join("scripts", "templates", "trip.html"),
    path.join("scripts", "templates", "manifest.webmanifest"),
    path.join("2026-12-hakuba", "index.html"),
    path.join("2026-12-hakuba", "manifest.webmanifest"),
  ]) {
    assert.equal(relative.has(required), true, required);
  }

  let count = 0;
  for (const file of files) {
    const refs = sameOriginAssetRefs(fs.readFileSync(file, "utf8"));
    for (const ref of refs) {
      count += 1;
      assert.equal(queryVersion(ref), version, `${path.relative(root, file)} -> ${ref}`);
    }
  }
  assert.ok(count >= 10, `expected versioned asset refs, found ${count}`);

  assert.deepEqual(sameOriginAssetRefs('<link rel="stylesheet" href="styles.css">'), ["styles.css"]);
  assert.equal(queryVersion("styles.css"), "");
  assert.deepEqual(sameOriginAssetRefs('<a class="back" href="../">← 列表</a>'), []);
  assert.deepEqual(sameOriginAssetRefs('fetch("./trips.json", { cache: "no-store" })'), []);
  assert.deepEqual(
    sameOriginAssetRefs('<iframe src="https://script.google.com/macros/s/abc/exec"></iframe>'),
    [],
  );

  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(app, /fetch\("\.\/trips\.json", \{ cache: "no-store" \}\)/);
  assert.doesNotMatch(app, /trips\.json\?v=/);
  const browser = files.map((file) => fs.readFileSync(file, "utf8")).join("\n");
  assert.doesNotMatch(browser, /trips\.json\?v=/);
});

test("bump-version replaces the current token without touching a longer version", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trip-version-"));
  fs.writeFileSync(path.join(dir, "version.txt"), "20261217-1\n");
  fs.writeFileSync(
    path.join(dir, "index.html"),
    [
      '<link rel="stylesheet" href="styles.css?v=20261217-1" />',
      '<script type="module" src="app.js?v=20261217-1"></script>',
      '<body data-trips="../trips.json">',
    ].join("\n"),
  );
  fs.writeFileSync(path.join(dir, "app.js"), 'import "./shell.js?v=20261217-1";\nimport "./other.js?v=20261217-10";\n');
  fs.mkdirSync(path.join(dir, "scripts", "templates"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "scripts", "templates", "trip.html"),
    '<link rel="stylesheet" href="../styles.css?v=20261217-1" />\n',
  );
  fs.writeFileSync(path.join(dir, "notes.txt"), "keep ?v=20261217-1\n");

  const result = bumpVersion({ root: dir, next: "20261218-2" });
  assert.equal(result.previous, "20261217-1");
  assert.equal(result.hits, 4);
  assert.equal(fs.readFileSync(path.join(dir, "version.txt"), "utf8"), "20261218-2\n");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.match(html, /styles\.css\?v=20261218-2/);
  assert.match(html, /app\.js\?v=20261218-2/);
  assert.match(html, /data-trips="\.\.\/trips\.json"/);
  assert.doesNotMatch(html, /20261217-1/);
  const app = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  assert.match(app, /shell\.js\?v=20261218-2/);
  assert.match(app, /other\.js\?v=20261217-10/);
  assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "keep ?v=20261217-1\n");
  assert.match(
    fs.readFileSync(path.join(dir, "scripts", "templates", "trip.html"), "utf8"),
    /\.\.\/styles\.css\?v=20261218-2/,
  );
});

test("bump-version rejects a bad or unchanged version and the CLI reports it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trip-version-"));
  fs.writeFileSync(path.join(dir, "version.txt"), "20261217-1\n");
  fs.writeFileSync(path.join(dir, "index.html"), '<link href="styles.css?v=20261217-1" />\n');
  assert.throws(() => bumpVersion({ root: dir, next: "tomorrow" }), (error) => error.code === "invalid-version");
  assert.throws(() => bumpVersion({ root: dir, next: "20261217-1" }), (error) => error.code === "same-version");
  assert.equal(fs.readFileSync(path.join(dir, "index.html"), "utf8"), '<link href="styles.css?v=20261217-1" />\n');

  const result = spawnSync(process.execPath, [scriptPath, "nope"], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /YYYYMMDD-N|版本/);
  const usage = spawnSync(process.execPath, [scriptPath], { encoding: "utf8" });
  assert.notEqual(usage.status, 0);
  assert.match(usage.stderr, /用法/);
});
