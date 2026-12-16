// Trip list rules. Dates are YYYY-MM-DD strings, compared in calendar order.
// Ended trips stay in the list; callers dim them instead of removing them.

export const SLUG_PATTERN = /^\d{4}-\d{2}-[a-z0-9-]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidSlug(slug) {
  return SLUG_PATTERN.test(String(slug ?? ""));
}

export function isHttpsUrl(value) {
  if (typeof value !== "string" || value === "" || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

function formatMonthDay(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  if (!match) return String(iso ?? "");
  return `${Number(match[2])}/${Number(match[3])}`;
}

export function formatDateRange(start, end) {
  return `${formatMonthDay(start)}\u2013${formatMonthDay(end)}`;
}

export function todayISO(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// `data-today` on <html> lets tests pin the calendar day without mocking timers.
export function resolveToday(override, now = new Date()) {
  const value = String(override ?? "");
  if (ISO_DATE.test(value)) return value;
  return todayISO(now);
}

export function isEnded(trip, today) {
  const end = String(trip?.end ?? "");
  const day = String(today ?? "");
  if (!ISO_DATE.test(end) || !ISO_DATE.test(day)) return false;
  return end < day;
}

export function sortTrips(trips, today) {
  const list = Array.isArray(trips) ? [...trips] : [];
  list.sort((a, b) => {
    const group = Number(isEnded(a, today)) - Number(isEnded(b, today));
    if (group !== 0) return group;
    const startA = String(a?.start ?? "");
    const startB = String(b?.start ?? "");
    if (startA !== startB) return startA < startB ? -1 : 1;
    const slugA = String(a?.slug ?? "");
    const slugB = String(b?.slug ?? "");
    if (slugA !== slugB) return slugA < slugB ? -1 : 1;
    return 0;
  });
  return list;
}
