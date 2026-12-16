#!/usr/bin/env node
// Replace the shared ?v= cache-bust token. trips.json stays unversioned.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const VERSION_PATTERN = /^\d{8}-\d+$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function listVersionedFiles(root) {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "tests") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const relative = path.relative(root, full);
      if (relative.startsWith(`scripts${path.sep}`) && !relative.startsWith(`scripts${path.sep}templates${path.sep}`)) {
        continue;
      }
      if (/\.(html|js|webmanifest)$/.test(entry.name)) files.push(full);
    }
  }
  walk(root);
  return files.sort();
}

export function bumpVersion({ root, next }) {
  if (!VERSION_PATTERN.test(String(next ?? ""))) {
    throw fail("invalid-version", "版本必須是 YYYYMMDD-N，例如 20261217-1");
  }
  const versionPath = path.join(root, "version.txt");
  const current = fs.readFileSync(versionPath, "utf8").trim();
  if (!VERSION_PATTERN.test(current)) throw fail("invalid-version", "version.txt 的版本格式不正確");
  if (next === current) throw fail("same-version", "新版本和目前相同");

  const pattern = new RegExp(`\\?v=${current.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`, "g");
  let hits = 0;
  for (const file of listVersionedFiles(root)) {
    const text = fs.readFileSync(file, "utf8");
    const nextText = text.replace(pattern, () => {
      hits += 1;
      return `?v=${next}`;
    });
    if (nextText !== text) fs.writeFileSync(file, nextText);
  }
  if (hits === 0) throw fail("no-refs", "找不到目前的版本參數");
  fs.writeFileSync(versionPath, `${next}\n`);
  return { previous: current, next, hits };
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

function main() {
  const next = process.argv[2];
  if (!next || process.argv.length !== 3) {
    console.error("用法: node scripts/bump-version.mjs <YYYYMMDD-N>");
    process.exitCode = 1;
    return;
  }
  try {
    const result = bumpVersion({ root: repoRoot, next });
    console.log(`版本 ${result.previous} → ${result.next}（${result.hits} 處）`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (isDirectRun()) main();
