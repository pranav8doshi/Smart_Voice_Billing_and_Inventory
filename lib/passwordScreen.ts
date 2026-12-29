import { createHash } from "node:crypto";

// Server and recovery CLI only. The range API receives five hex characters,
// never the password or its complete digest. Do not log the request URL.
export async function screenPassword(password: string): Promise<string | null> {
  const digest = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const unavailable = "Password safety check unavailable. Please retry shortly.";
  try {
    const response = await fetch("https://api.pwnedpasswords.com/range/" + digest.slice(0, 5), {
      headers: { "Add-Padding": "true", "User-Agent": "ShopPasswordCheck" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return unavailable;
    const rows = (await response.text()).trim().split(/\r?\n/);
    if (!rows.every(row => /^[0-9A-F]{35}:\d+$/i.test(row))) return unavailable;
    return rows.some(row => row.slice(0,35).toUpperCase() === digest.slice(5) && Number(row.slice(36)) > 0)
      ? "This password appears in known breaches. Choose a different, unique password." : null;
  } catch { return unavailable; }
}
