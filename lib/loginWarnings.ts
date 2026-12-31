// This browser only. Never store email addresses, passwords or verification codes.
const key = "shop.failed-logins";
const day = 24 * 60 * 60 * 1000;

export function recentFailures(storage: Pick<Storage, "getItem">, now = Date.now()): number[] {
  try {
    const values: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    if (Array.isArray(values)) return values.filter(t => Number.isSafeInteger(t) && t > now - day && t <= now).slice(-50);
  } catch { /* Storage is optional. */ }
  return [];
}

export function recordFailure() {
  try {
    localStorage.setItem(key, JSON.stringify([...recentFailures(localStorage), Date.now()].slice(-50)));
  } catch { /* Storage restrictions must never prevent login. */ }
}

export function clearFailures() {
  try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}
