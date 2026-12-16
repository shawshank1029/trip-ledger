import {
  HANDOFF_STORAGE_KEY,
  attemptSafariHandoff,
  detectStandalone,
  loadLedgerUrl,
  resolveShell,
} from "./shell.js?v=20261217-1";
import { formatDateRange, isEnded, isValidSlug, resolveToday, sortTrips } from "./trips.js?v=20261217-1";

const installBar = document.querySelector("#install-bar");
const safariBar = document.querySelector("#safari-bar");
const addButton = document.querySelector("#add-home");
const dialog = document.querySelector("#add-dialog");
const closeDialog = document.querySelector("#close-dialog");
const openSafari = document.querySelector("#open-safari");
const safariStatus = document.querySelector("#safari-status");
const loading = document.querySelector("#loading");
const ledger = document.querySelector("#ledger");
const tripList = document.querySelector("#trip-list");

const decision = resolveShell({
  ua: navigator.userAgent,
  standalone: detectStandalone(navigator, window.matchMedia.bind(window)),
  pageUrl: window.location.href,
});

document.body.dataset.mode = decision.mode;
document.body.dataset.handoff = "idle";
document.body.dataset.attempted = "0";

try {
  if (addButton && dialog) {
    addButton.addEventListener("click", () => {
      dialog.showModal();
    });
  }

  if (closeDialog && dialog) {
    closeDialog.addEventListener("click", () => {
      dialog.close();
    });
  }

  if (dialog) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  if (decision.showAddToHome && installBar) installBar.hidden = false;

if (decision.attemptSafariRedirect && decision.safariUrl) {
  if (readAttempted()) {
    showSafariHelp("blocked", decision.safariUrl);
  } else {
    markAttempted();
    document.body.dataset.attempted = "1";
    showSafariHelp("trying", decision.safariUrl);
    try {
      attemptSafariHandoff(decision.safariUrl, {
        document,
        window,
        timeoutMs: handoffTimeout(),
        onBlocked() {
          showSafariHelp("blocked", decision.safariUrl);
        },
      });
    } catch {
      showSafariHelp("blocked", decision.safariUrl);
    }
  }
} else if (decision.showSafariHelp) {
  showSafariHelp("blocked", decision.safariUrl);
}

  if (openSafari) {
    openSafari.addEventListener("click", (event) => {
      if (!openSafari.hasAttribute("href")) event.preventDefault();
    });
  }

  if (ledger) initLedger(ledger);
  if (tripList) initTripList(tripList);
} catch {
  if (tripList) showListFailure(tripList);
}

function initLedger(frame) {
  frame.addEventListener("load", hideLoading);
  frame.addEventListener("error", hideLoading);
  window.setTimeout(hideLoading, 12000);
  const fallback = frame.getAttribute("data-ledger-url") || frame.getAttribute("src") || "";
  const slug = document.body.dataset.slug || "";
  const tripsUrl = document.body.dataset.trips || "../trips.json";
  loadLedgerUrl({ slug, tripsUrl, fallback }).then((url) => {
    if (url && frame.getAttribute("src") !== url) frame.src = url;
  });
}

function initTripList(container) {
  fetch("./trips.json", { cache: "no-store" })
    .then((response) => {
      if (!response.ok) throw new Error("trips");
      return response.json();
    })
    .then((trips) => {
      if (!Array.isArray(trips)) throw new Error("trips");
      renderTripList(container, trips);
    })
    .catch(() => {
      showListFailure(container);
    });
}

function renderTripList(container, trips) {
  const today = resolveToday(document.documentElement.dataset.today);
  const sorted = sortTrips(trips, today);
  if (sorted.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "還沒有旅帳。";
    container.replaceChildren(empty);
    return;
  }
  const list = document.createElement("ul");
  list.className = "cards";
  for (const trip of sorted) list.append(renderTripCard(trip, today));
  container.replaceChildren(list);
}

function renderTripCard(trip, today) {
  const item = document.createElement("li");
  const card = document.createElement(isValidSlug(trip?.slug) ? "a" : "div");
  card.className = "trip-card";
  if (isEnded(trip, today)) card.classList.add("ended");
  if (card.tagName === "A") card.href = `./${trip.slug}/`;
  const name = document.createElement("span");
  name.className = "trip-name";
  name.textContent = String(trip?.name ?? "");
  const dates = document.createElement("span");
  dates.className = "trip-dates";
  dates.textContent = formatDateRange(trip?.start, trip?.end);
  card.append(name, dates);
  if (isEnded(trip, today)) {
    const badge = document.createElement("span");
    badge.className = "ended-label";
    badge.textContent = "已結束";
    card.append(badge);
  }
  item.append(card);
  return item;
}

function showListFailure(container) {
  const message = document.createElement("p");
  message.id = "list-status";
  message.className = "list-error";
  message.setAttribute("role", "status");
  message.textContent = "載入失敗，請重新整理";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action";
  button.textContent = "重新整理";
  button.addEventListener("click", () => {
    window.location.reload();
  });
  container.replaceChildren(message, button);
}

function showSafariHelp(phase, safariUrl) {
  if (!safariBar || !safariStatus || !openSafari) return;
  safariBar.hidden = false;
  document.body.dataset.handoff = phase;
  safariStatus.textContent =
    phase === "trying"
      ? "正在把這個連結交給 Safari…"
      : "沒有打開 Safari。這個方式不一定會成功，請再試一次，或照下面的步驟。";
  if (safariUrl) {
    openSafari.href = safariUrl;
    openSafari.rel = "noopener";
    openSafari.removeAttribute("role");
  } else {
    openSafari.removeAttribute("href");
    openSafari.setAttribute("role", "button");
  }
}

function readAttempted() {
  try {
    return window.sessionStorage.getItem(HANDOFF_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function markAttempted() {
  try {
    window.sessionStorage.setItem(HANDOFF_STORAGE_KEY, "1");
  } catch {
    // Private mode can reject storage. The in-page button still works.
  }
}

function handoffTimeout() {
  const value = Number(window.__TRIP_LEDGER_HANDOFF_MS);
  if (Number.isFinite(value) && value >= 0) return value;
  return 1400;
}

function hideLoading() {
  if (loading) loading.hidden = true;
}
