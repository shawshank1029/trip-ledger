// Decisions for the 旅帳 home-screen shell.
// x-safari-https is an undocumented iOS handoff and may be blocked.
// There is one page URL: the Safari scheme is that same URL, not a second share link.

export const LEDGER_URL =
  "https://script.google.com/macros/s/AKfycbzlb2RkqSPSajVsRmzDP_BO7n4NN5J8_hES9FTNTRbaNt3khM_NF7Ji-8ThyetdKqfK/exec";

export const HANDOFF_STORAGE_KEY = "trip-ledger-safari-handoff";

const IN_APP_PATTERN =
  /Line\/|Discord\/|FBAN|FBAV|FB_IAB|FBIOS|Instagram|MicroMessenger|\bTwitter\b|TikTok|musical_ly|BytedanceWebview|Snapchat|LinkedInApp|Pinterest|Telegram|WhatsApp|KAKAOTALK|NAVER|GSA\/|Slack\/|\bwv\b|; wv\)/i;

const OTHER_BROWSER_PATTERN =
  /Chrome\/|Chromium\/|CriOS\/|FxiOS\/|EdgiOS\/|OPiOS\/|Edg\/|OPR\/|OPT\/|DuckDuckGo\/|Android/i;

export function detectStandalone(nav, matchMediaFn) {
  if (nav && nav.standalone === true) return true;
  if (typeof matchMediaFn !== "function") return false;
  try {
    return matchMediaFn("(display-mode: standalone)").matches === true;
  } catch {
    return false;
  }
}

export function isInAppBrowser(ua) {
  const value = String(ua || "");
  if (IN_APP_PATTERN.test(value)) return true;
  const ios = /iPhone|iPad|iPod/i.test(value);
  const namedBrowser = /Safari\/|CriOS\/|FxiOS\/|EdgiOS\/|OPiOS\/|DuckDuckGo\/|OPT\//i.test(value);
  return ios && !namedBrowser;
}

export function isRealSafari(ua) {
  const value = String(ua || "");
  if (isInAppBrowser(value)) return false;
  if (!/Safari\//i.test(value)) return false;
  if (OTHER_BROWSER_PATTERN.test(value)) return false;
  return /iPhone|iPad|iPod|Macintosh/i.test(value);
}

export function toSafariUrl(pageUrl) {
  let url;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return `x-safari-https://${url.host}${url.pathname}${url.search}${url.hash}`;
}

export function resolveShell({ ua = "", standalone = false, pageUrl = "" } = {}) {
  const safariUrl = toSafariUrl(pageUrl);
  const ios = /iPhone|iPad|iPod/i.test(String(ua || ""));

  if (standalone) {
    return {
      mode: "standalone",
      showAddToHome: false,
      attemptSafariRedirect: false,
      showSafariHelp: false,
      safariUrl: null,
    };
  }

  if (isRealSafari(ua)) {
    return {
      mode: "safari",
      showAddToHome: ios,
      attemptSafariRedirect: false,
      showSafariHelp: false,
      safariUrl: null,
    };
  }

  if (isInAppBrowser(ua)) {
    const canAttempt = ios && safariUrl !== null;
    return {
      mode: "in-app",
      showAddToHome: false,
      attemptSafariRedirect: canAttempt,
      showSafariHelp: !canAttempt,
      safariUrl: canAttempt ? safariUrl : null,
    };
  }

  return {
    mode: "other",
    showAddToHome: false,
    attemptSafariRedirect: false,
    showSafariHelp: false,
    safariUrl: null,
  };
}

export function attemptSafariHandoff(safariUrl, hooks) {
  const doc = hooks.document;
  const win = hooks.window;
  const timeoutMs = hooks.timeoutMs ?? 1400;
  let settled = false;

  const iframe = doc.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.title = "";
  iframe.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  iframe.src = safariUrl;
  doc.body.appendChild(iframe);

  const finish = (left) => {
    if (settled) return;
    settled = true;
    win.clearTimeout(timer);
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pagehide", onHide);
    iframe.remove();
    if (left) hooks.onLeft?.();
    else hooks.onBlocked?.();
  };

  const onVisibility = () => {
    if (doc.visibilityState === "hidden") finish(true);
  };
  const onHide = () => finish(true);

  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pagehide", onHide);
  let timer = 0;
  timer = win.setTimeout(() => finish(false), timeoutMs);
}
