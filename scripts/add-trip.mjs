#!/usr/bin/env node
// Add one trip to trips.json and generate its page from scripts/templates.
// TRIP_LEDGER_ROOT overrides the repo root so tests can run without touching the real list.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isHttpsUrl, isValidSlug } from "../trips.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const templateDir = path.join(scriptDir, "templates");
const repoRoot = path.resolve(scriptDir, "..");
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function isValidDate(value) {
  const match = ISO_DATE.exec(String(value ?? ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validateName(name) {
  const trimmed = String(name ?? "").trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (/[\u0000-\u001F]/.test(trimmed)) return null;
  return trimmed;
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fill(template, map) {
  return template.replace(/__[A-Z_]+__/g, (token) => {
    if (!Object.prototype.hasOwnProperty.call(map, token)) {
      throw fail("template", `unknown template token ${token}`);
    }
    return map[token];
  });
}

export function renderTrip(trip) {
  const map = {
    __NAME__: escapeHtml(trip.name),
    __SLUG__: escapeHtml(trip.slug),
    __LEDGER_URL__: escapeHtml(trip.ledgerUrl),
    __NAME_JSON__: JSON.stringify(trip.name),
  };
  return {
    html: fill(fs.readFileSync(path.join(templateDir, "trip.html"), "utf8"), map),
    manifest: fill(fs.readFileSync(path.join(templateDir, "manifest.webmanifest"), "utf8"), map),
  };
}

function readTrips(tripsPath) {
  if (!fs.existsSync(tripsPath)) return [];
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(tripsPath, "utf8"));
  } catch {
    throw fail("invalid-trips", "trips.json 不是合法的 JSON");
  }
  if (!Array.isArray(parsed)) throw fail("invalid-trips", "trips.json 必須是陣列");
  return parsed;
}

export function addTrip({ root, slug, name, start, end, ledgerUrl }) {
  if (!isValidSlug(slug)) {
    throw fail("invalid-slug", "slug 必須符合 ^\\d{4}-\\d{2}-[a-z0-9-]+$");
  }
  const trimmedName = validateName(name);
  if (!trimmedName) throw fail("invalid-name", "名稱不能是空白，且不能超過 80 個字");
  if (!isValidDate(start) || !isValidDate(end)) {
    throw fail("invalid-date", "日期必須是有效的 YYYY-MM-DD");
  }
  if (start > end) throw fail("invalid-range", "開始日不能晚於結束日");
  if (!isHttpsUrl(ledgerUrl)) {
    throw fail("invalid-url", "ledgerUrl 必須是沒有帳號密碼的 https 網址");
  }

  const tripsPath = path.join(root, "trips.json");
  const trips = readTrips(tripsPath);
  if (trips.some((trip) => trip && trip.slug === slug)) {
    throw fail("duplicate", `這個 slug 已經存在：${slug}`);
  }

  const trip = { slug, name: trimmedName, start, end, ledgerUrl };
  const dir = path.join(root, slug);
  const rendered = renderTrip(trip);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), rendered.html);
  fs.writeFileSync(path.join(dir, "manifest.webmanifest"), rendered.manifest);
  trips.push(trip);
  fs.writeFileSync(tripsPath, `${JSON.stringify(trips, null, 2)}\n`);
  return trip;
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 5) {
    console.error("用法: node scripts/add-trip.mjs <slug> <名稱> <開始日> <結束日> <ledgerUrl>");
    process.exitCode = 1;
    return;
  }
  const [slug, name, start, end, ledgerUrl] = args;
  const root = process.env.TRIP_LEDGER_ROOT
    ? path.resolve(process.env.TRIP_LEDGER_ROOT)
    : repoRoot;
  try {
    addTrip({ root, slug, name, start, end, ledgerUrl });
    console.log(`已加入 ${slug}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (isDirectRun()) main();
