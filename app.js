import {
  HANDOFF_STORAGE_KEY,
  LEDGER_URL,
  attemptSafariHandoff,
  detectStandalone,
  resolveShell,
} from "./shell.js";

const installBar = document.querySelector("#install-bar");
const safariBar = document.querySelector("#safari-bar");
const addButton = document.querySelector("#add-home");
const dialog = document.querySelector("#add-dialog");
const closeDialog = document.querySelector("#close-dialog");
const openSafari = document.querySelector("#open-safari");
const safariStatus = document.querySelector("#safari-status");
const loading = document.querySelector("#loading");
const ledger = document.querySelector("#ledger");

if (ledger.getAttribute("src") !== LEDGER_URL) ledger.src = LEDGER_URL;

const decision = resolveShell({
  ua: navigator.userAgent,
  standalone: detectStandalone(navigator, window.matchMedia.bind(window)),
  pageUrl: window.location.href,
});

document.body.dataset.mode = decision.mode;
document.body.dataset.handoff = "idle";
document.body.dataset.attempted = "0";

addButton.addEventListener("click", () => {
  dialog.showModal();
});

closeDialog.addEventListener("click", () => {
  dialog.close();
});

dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

if (decision.showAddToHome) installBar.hidden = false;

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

ledger.addEventListener("load", hideLoading);
ledger.addEventListener("error", hideLoading);
window.setTimeout(hideLoading, 12000);

function showSafariHelp(phase, safariUrl) {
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

openSafari.addEventListener("click", (event) => {
  if (!openSafari.hasAttribute("href")) event.preventDefault();
});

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
  loading.hidden = true;
}
