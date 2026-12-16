import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDateRange,
  isEnded,
  isValidSlug,
  resolveToday,
  sortTrips,
  todayISO,
} from "../trips.js";

const trips = [
  {
    slug: "2025-01-osaka",
    name: "大阪",
    start: "2025-01-02",
    end: "2025-01-06",
    ledgerUrl: "https://example.com/osaka",
  },
  {
    slug: "2026-06-summer",
    name: "夏",
    start: "2026-06-01",
    end: "2026-06-10",
    ledgerUrl: "https://example.com/summer",
  },
  {
    slug: "2026-12-hakuba",
    name: "白馬",
    start: "2026-12-26",
    end: "2027-01-06",
    ledgerUrl: "https://example.com/hakuba",
  },
  {
    slug: "2026-12-alps",
    name: "阿爾卑斯",
    start: "2026-12-26",
    end: "2027-01-02",
    ledgerUrl: "https://example.com/alps",
  },
  {
    slug: "2027-04-kyoto",
    name: "京都",
    start: "2027-04-01",
    end: "2027-04-05",
    ledgerUrl: "https://example.com/kyoto",
  },
];

test("formats a cross-year range as month/day without padding", () => {
  assert.equal(formatDateRange("2026-12-26", "2027-01-06"), "12/26\u20131/6");
  assert.equal(formatDateRange("2026-01-06", "2026-01-09"), "1/6\u20131/9");
  assert.equal(formatDateRange("2026-10-01", "2026-10-03"), "10/1\u201310/3");
  const formatted = formatDateRange("2026-12-26", "2027-01-06");
  assert.equal(formatted.codePointAt(5), 0x2013);
  assert.equal(formatted.includes("-"), false);
});

test("accepts the trip slug shape and rejects anything else", () => {
  assert.equal(isValidSlug("2026-12-hakuba"), true);
  assert.equal(isValidSlug("2026-01-a"), true);
  assert.equal(isValidSlug("2026-12-hakuba-2"), true);
  for (const slug of [
    "",
    "hakuba",
    "2026-12-",
    "2026-12-Hakuba",
    "2026-2-hakuba",
    "2026-12-白馬",
    "../2026-12-hakuba",
    "2026-12-hakuba/",
    "2026-12-hakuba!",
  ]) {
    assert.equal(isValidSlug(slug), false, slug);
  }
});

test("a trip stays active through its end date", () => {
  const hakuba = trips.find((trip) => trip.slug === "2026-12-hakuba");
  assert.equal(isEnded(hakuba, "2026-12-16"), false);
  assert.equal(isEnded(hakuba, "2026-12-26"), false);
  assert.equal(isEnded(hakuba, "2027-01-06"), false);
  assert.equal(isEnded(hakuba, "2027-01-07"), true);
  assert.equal(isEnded({ end: "" }, "2026-12-16"), false);
  assert.equal(isEnded(hakuba, ""), false);
});

test("sorts ongoing and upcoming trips first and keeps ended trips", () => {
  const during = sortTrips(trips, "2026-12-28");
  assert.deepEqual(
    during.map((trip) => trip.slug),
    ["2026-12-alps", "2026-12-hakuba", "2027-04-kyoto", "2025-01-osaka", "2026-06-summer"],
  );
  assert.equal(during.length, trips.length);
  assert.deepEqual(
    during.filter((trip) => isEnded(trip, "2026-12-28")).map((trip) => trip.slug),
    ["2025-01-osaka", "2026-06-summer"],
  );

  const afterHakuba = sortTrips(trips, "2027-01-07");
  assert.deepEqual(
    afterHakuba.map((trip) => trip.slug),
    ["2027-04-kyoto", "2025-01-osaka", "2026-06-summer", "2026-12-alps", "2026-12-hakuba"],
  );
  assert.equal(afterHakuba.length, trips.length);
});

test("sorting does not mutate the original list", () => {
  const original = trips.map((trip) => trip.slug);
  sortTrips(trips, "2026-12-16");
  assert.deepEqual(
    trips.map((trip) => trip.slug),
    original,
  );
  assert.deepEqual(sortTrips([], "2026-12-16"), []);
  assert.deepEqual(sortTrips(null, "2026-12-16"), []);
});

test("todayISO and the test-day override use a calendar day", () => {
  assert.equal(todayISO(new Date(2026, 11, 16, 23, 30)), "2026-12-16");
  assert.equal(todayISO(new Date(2026, 0, 6, 0, 5)), "2026-01-06");
  assert.equal(resolveToday("2026-12-16", new Date(2027, 0, 1)), "2026-12-16");
  assert.equal(resolveToday("nope", new Date(2026, 11, 16)), "2026-12-16");
  assert.equal(resolveToday("", new Date(2026, 11, 16)), "2026-12-16");
});
