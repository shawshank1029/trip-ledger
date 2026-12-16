import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptSafariHandoff,
  detectStandalone,
  isInAppBrowser,
  isRealSafari,
  loadLedgerUrl,
  resolveLedgerUrl,
  resolveShell,
  toSafariUrl,
} from "../shell.js";

const PAGE = "https://shawshank1029.github.io/trip-ledger/";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const LINE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.8.0";
const LINE_WITH_SAFARI = `${IPHONE_SAFARI} Line/14.8.0`;
const DISCORD =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Discord/212.0";
const GENERIC_WEBVIEW =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const CRIOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const ANDROID_LINE =
  "Mozilla/5.0 (Linux; Android 13; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Line/14.8.0";
const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 13; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36; wv";

test("turns the same https URL into one x-safari-https URL", () => {
  const page = "https://shawshank1029.github.io/trip-ledger/index.html?tab=1#today";
  assert.equal(
    toSafariUrl(page),
    "x-safari-https://shawshank1029.github.io/trip-ledger/index.html?tab=1#today",
  );
  assert.equal(toSafariUrl(page).includes("openExternalBrowser"), false);
});

test("does not invent a Safari URL for http or non-https pages", () => {
  assert.equal(toSafariUrl("http://127.0.0.1:4173/"), null);
  assert.equal(toSafariUrl("javascript:alert(1)"), null);
  assert.equal(toSafariUrl("https://user:secret@example.com/"), null);
  assert.equal(toSafariUrl("not a url"), null);
});

test("LINE and Discord share one handoff URL", () => {
  const line = resolveShell({ ua: LINE, standalone: false, pageUrl: PAGE });
  const discord = resolveShell({ ua: DISCORD, standalone: false, pageUrl: PAGE });
  const generic = resolveShell({ ua: GENERIC_WEBVIEW, standalone: false, pageUrl: PAGE });
  assert.equal(line.safariUrl, "x-safari-https://shawshank1029.github.io/trip-ledger/");
  assert.equal(discord.safariUrl, line.safariUrl);
  assert.equal(generic.safariUrl, line.safariUrl);
  assert.equal(line.attemptSafariRedirect, true);
  assert.equal(discord.attemptSafariRedirect, true);
  assert.equal(line.showAddToHome, false);
});

test("detects LINE even when the UA also contains Safari", () => {
  assert.equal(isInAppBrowser(LINE_WITH_SAFARI), true);
  assert.equal(isRealSafari(LINE_WITH_SAFARI), false);
  const decision = resolveShell({
    ua: LINE_WITH_SAFARI,
    standalone: false,
    pageUrl: PAGE,
  });
  assert.equal(decision.mode, "in-app");
  assert.equal(decision.attemptSafariRedirect, true);
});

test("detects other in-app browsers and generic iOS webviews", () => {
  assert.equal(isInAppBrowser(DISCORD), true);
  assert.equal(isInAppBrowser(GENERIC_WEBVIEW), true);
  assert.equal(isInAppBrowser("Instagram 300.0.0 iPhone"), true);
  assert.equal(isInAppBrowser("MicroMessenger iPhone"), true);
  assert.equal(isInAppBrowser("FBAN iPhone"), true);
  assert.equal(isInAppBrowser(ANDROID_WEBVIEW), true);
});

test("iPhone Safari shows the home-screen steps and does not redirect", () => {
  assert.equal(isRealSafari(IPHONE_SAFARI), true);
  assert.equal(isInAppBrowser(IPHONE_SAFARI), false);
  const decision = resolveShell({
    ua: IPHONE_SAFARI,
    standalone: false,
    pageUrl: PAGE,
  });
  assert.deepEqual(decision, {
    mode: "safari",
    showAddToHome: true,
    attemptSafariRedirect: false,
    showSafariHelp: false,
    safariUrl: null,
  });
});

test("home-screen standalone hides the button and does not redirect", () => {
  const fromNavigator = resolveShell({
    ua: IPHONE_SAFARI,
    standalone: detectStandalone({ standalone: true }, () => ({ matches: false })),
    pageUrl: PAGE,
  });
  const fromDisplayMode = resolveShell({
    ua: IPHONE_SAFARI,
    standalone: detectStandalone({ standalone: false }, (query) => ({
      matches: query === "(display-mode: standalone)",
    })),
    pageUrl: PAGE,
  });
  for (const decision of [fromNavigator, fromDisplayMode]) {
    assert.equal(decision.mode, "standalone");
    assert.equal(decision.showAddToHome, false);
    assert.equal(decision.attemptSafariRedirect, false);
    assert.equal(decision.showSafariHelp, false);
    assert.equal(decision.safariUrl, null);
  }
  assert.equal(detectStandalone({}, () => { throw new Error("no media"); }), false);
});

test("does not redirect iOS Chrome, desktop Chrome, or Mac Safari", () => {
  const crios = resolveShell({ ua: CRIOS, standalone: false, pageUrl: PAGE });
  const desktop = resolveShell({ ua: DESKTOP_CHROME, standalone: false, pageUrl: PAGE });
  const mac = resolveShell({ ua: MAC_SAFARI, standalone: false, pageUrl: PAGE });
  assert.equal(crios.mode, "other");
  assert.equal(crios.attemptSafariRedirect, false);
  assert.equal(crios.showAddToHome, false);
  assert.equal(desktop.mode, "other");
  assert.equal(desktop.attemptSafariRedirect, false);
  assert.equal(mac.mode, "safari");
  assert.equal(mac.showAddToHome, false);
  assert.equal(mac.attemptSafariRedirect, false);
});

test("non-iOS in-app browsers get instructions without the Safari scheme", () => {
  const line = resolveShell({ ua: ANDROID_LINE, standalone: false, pageUrl: PAGE });
  const webview = resolveShell({ ua: ANDROID_WEBVIEW, standalone: false, pageUrl: PAGE });
  assert.equal(line.mode, "in-app");
  assert.equal(line.attemptSafariRedirect, false);
  assert.equal(line.showSafariHelp, true);
  assert.equal(line.safariUrl, null);
  assert.equal(webview.showSafariHelp, true);
  assert.equal(webview.safariUrl, null);
});

test("a failed handoff stays on the page and a hidden page does not show the fallback", () => {
  const blocked = trackHandoff();
  blocked.win.timer();
  assert.equal(blocked.events.blocked, 1);
  assert.equal(blocked.events.left, 0);
  assert.equal(blocked.iframe.removed, true);
  assert.equal(blocked.iframe.src, "x-safari-https://shawshank1029.github.io/trip-ledger/");

  const left = trackHandoff();
  left.doc.visibilityState = "hidden";
  left.doc.listeners.visibilitychange();
  left.win.timer?.();
  assert.equal(left.events.blocked, 0);
  assert.equal(left.events.left, 1);
  assert.equal(left.iframe.removed, true);
});

function trackHandoff() {
  const iframe = {
    style: {},
    attrs: {},
    removed: false,
    src: "",
    tabIndex: 0,
    title: "pending",
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    remove() {
      this.removed = true;
    },
  };
  const doc = {
    visibilityState: "visible",
    iframe,
    body: { appendChild(node) { this.node = node; } },
    listeners: {},
    createElement(tag) {
      assert.equal(tag, "iframe");
      return iframe;
    },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
  };
  const win = {
    timer: null,
    listeners: {},
    setTimeout(fn) {
      this.timer = fn;
      return 1;
    },
    clearTimeout() {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
  };
  const events = { blocked: 0, left: 0 };
  attemptSafariHandoff("x-safari-https://shawshank1029.github.io/trip-ledger/", {
    document: doc,
    window: win,
    timeoutMs: 25,
    onBlocked() { events.blocked += 1; },
    onLeft() { events.left += 1; },
  });
  return { doc, win, iframe, events };
}

test("resolves the ledger URL from trips by slug", () => {
  const trips = [
    { slug: "2026-01-other", ledgerUrl: "https://example.com/other" },
    {
      slug: "2026-12-hakuba",
      ledgerUrl:
        "https://script.google.com/macros/s/AKfycbzlb2RkqSPSajVsRmzDP_BO7n4NN5J8_hES9FTNTRbaNt3khM_NF7Ji-8ThyetdKqfK/exec",
    },
  ];
  assert.equal(
    resolveLedgerUrl({
      trips,
      slug: "2026-12-hakuba",
      fallback: "https://example.com/fallback",
    }),
    trips[1].ledgerUrl,
  );
});

test("uses the data-attribute fallback when trips do not name the slug", async () => {
  assert.equal(
    resolveLedgerUrl({
      trips: [],
      slug: "2026-12-hakuba",
      fallback: "https://example.com/from-data",
    }),
    "https://example.com/from-data",
  );
  assert.equal(
    resolveLedgerUrl({
      trips: [{ slug: "2026-12-hakuba", ledgerUrl: "http://example.com/insecure" }],
      slug: "2026-12-hakuba",
      fallback: "https://example.com/from-data",
    }),
    "https://example.com/from-data",
  );
  assert.equal(resolveLedgerUrl({ fallback: "http://example.com/nope" }), null);
  assert.equal(resolveLedgerUrl({ fallback: "javascript:alert(1)" }), null);
  assert.equal(resolveLedgerUrl({ fallback: "https://user:secret@example.com/a" }), null);

  const offline = await loadLedgerUrl({
    slug: "2026-12-hakuba",
    tripsUrl: "../trips.json",
    fallback: "https://example.com/from-data",
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(offline, "https://example.com/from-data");

  const missing = await loadLedgerUrl({
    slug: "2026-12-hakuba",
    tripsUrl: "../trips.json",
    fallback: "https://example.com/from-data",
    fetchImpl: async () => ({ ok: false, json: async () => [] }),
  });
  assert.equal(missing, "https://example.com/from-data");
});

test("prefers the trips.json ledger URL over a different data attribute", async () => {
  const url = await loadLedgerUrl({
    slug: "2026-12-hakuba",
    tripsUrl: "../trips.json",
    fallback: "https://example.com/from-data",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [{ slug: "2026-12-hakuba", ledgerUrl: "https://example.com/from-trips" }],
    }),
  });
  assert.equal(url, "https://example.com/from-trips");
});
