"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel, rupees, stockLabel } from "@/lib/format";
import type { ReviewGroup, ReviewLine } from "@/lib/matching/resolve";
import { ItemSearch, toItemInfo, type ItemInfo } from "./ItemSearch";
import { useAuth } from "./AuthProvider";

type EditorLine = {
  key: string;
  item_id: number | null;
  qty: number;
  unit_price: number | null; // null = use catalog customer_price
  disc?: string | null; // owner-typed discount % (kept as typed; null = derived from price)
  rate?: number | null; // owner-set rate for this line (null = item MRP, or catalog price if no MRP)
  checked: boolean;
  group: ReviewGroup | "added";
  heard_text: string;
  heard_key: string;
  english_name: string;
  status: ReviewLine["status"] | "requested";
  // the AI's original proposal (for learning + accuracy)
  ai_item_id: number | null;
  ai_qty: number | null;
  alternatives: number[];
  from_alias: boolean;
};

type SessionRow = {
  id: string;
  status: string;
  transcript: string | null;
  ai_items: ReviewLine[] | null;
  error: string | null;
  audio_path: string | null;
};

const GROUP_META: Record<EditorLine["group"], { title: string; tone: string }> = {
  sure: { title: "Sure", tone: "border-l-emerald-500" },
  check: { title: "Check these", tone: "border-l-amber-500" },
  out_of_stock: { title: "Out of stock", tone: "border-l-red-500" },
  unmatched: { title: "Not found in catalog — pick the part", tone: "border-l-red-300" },
  maybe: { title: "Maybe (asked price / said no)", tone: "border-l-slate-300" },
  added: { title: "Added by you", tone: "border-l-sky-500" },
};
const GROUP_ORDER: EditorLine["group"][] = ["sure", "check", "added", "unmatched", "out_of_stock", "maybe"];

function seedLines(ai: ReviewLine[]): EditorLine[] {
  return ai.map((l) => ({
    key: l.key,
    item_id: l.item_id,
    qty: l.qty,
    unit_price: null,
    checked: l.checked,
    group: l.group,
    heard_text: l.heard_text,
    heard_key: l.heard_key,
    english_name: l.english_name,
    status: l.status,
    ai_item_id: l.item_id,
    ai_qty: l.qty,
    alternatives: l.alternatives,
    from_alias: l.source === "alias",
  }));
}

export function BillEditor({ sessionId }: { sessionId?: string }) {
  const router = useRouter();
  const isOwner = useAuth().profile.role === "owner"; // only the owner may change prices (DB enforces too)
  const [session, setSession] = useState<SessionRow | null>(null);
  const [lines, setLines] = useState<EditorLine[]>([]);
  const [items, setItems] = useState<Map<number, ItemInfo>>(new Map());
  const [payment, setPayment] = useState<"cash" | "upi" | "credit">("cash");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [pkgFwd, setPkgFwd] = useState("");
  const [scheme, setScheme] = useState("");
  const [received, setReceived] = useState<string | null>(null); // null = automatic (full amount, or 0 on credit)
  const [prevOverride, setPrevOverride] = useState<string | null>(null); // owner-typed previous balance (null = automatic)
  // Bill number: shows the next free number; typing one overrides it (null = automatic, assigned when saving).
  const [billNo, setBillNo] = useState<string | null>(null);
  const [suggestedBillNo, setSuggestedBillNo] = useState("");
  const [billDate, setBillDate] = useState(() => new Date().toLocaleDateString("en-CA")); // YYYY-MM-DD, local day

  const [dbOutdated, setDbOutdated] = useState(false); // migration 0010 not installed in Supabase yet
  useEffect(() => {
    supabaseBrowser().rpc("next_bill_no").then(({ data, error }) => {
      if (error) setDbOutdated(true);
      else if (data != null) setSuggestedBillNo(String(data));
    });
  }, []);
  // Balance is remembered together with the customer it belongs to, so editing the name/phone never shows a stale one.
  const [balanceFor, setBalanceFor] = useState<{ key: string; value: number } | null>(null);
  const custName = customerName.trim();
  const custPhone = customerPhone.replace(/\D/g, "");
  const custKey = custPhone.length >= 6 ? `p:${custPhone.slice(-10)}` : custName.length >= 2 ? `n:${custName.toLowerCase()}` : "";
  const prevBalance = balanceFor && balanceFor.key === custKey ? balanceFor.value : null;

  // Look up this customer's running balance once a phone or name is entered.
  useEffect(() => {
    if (!custKey) return;
    const t = window.setTimeout(() => {
      supabaseBrowser().rpc("customer_balance", { p_name: custName || null, p_phone: custPhone.length >= 6 ? custPhone : null })
        .then(({ data, error }) => { if (!error) setBalanceFor({ key: custKey, value: Number(data) }); });
    }, 400);
    return () => window.clearTimeout(t);
  }, [custKey, custName, custPhone]);
  const [picker, setPicker] = useState<{ lineKey: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  const loadItems = useCallback(async (ids: number[]) => {
    const missing = Array.from(new Set(ids)).filter((id) => !items.has(id));
    if (missing.length === 0) return;
    const { data } = await supabaseBrowser()
      .from("items")
      .select("id, brand, description, vehicle_models, part_number, customer_price, mrp, qty, min_qty")
      .in("id", missing);
    setItems((prev) => {
      const next = new Map(prev);
      (data ?? []).forEach((r) => next.set(Number(r.id), toItemInfo(r as ItemInfo)));
      return next;
    });
  }, [items]);

  /** Store a freshly loaded session and seed editable lines from its AI proposal. */
  const applySession = useCallback((data: SessionRow) => {
    setSession(data);
    if (!data.ai_items) return;
    const seeded = seedLines(data.ai_items);
    setLines(seeded);
    loadItems(seeded.flatMap((l) => [...(l.item_id ? [l.item_id] : []), ...l.alternatives]));
  }, [loadItems]);

  // Load the session (and poll while processing).
  useEffect(() => {
    if (!sessionId) return;
    let stop = false;
    let timer: number | undefined;
    const load = async () => {
      const { data, error: err } = await supabaseBrowser()
        .from("recording_sessions")
        .select("id, status, transcript, ai_items, error, audio_path")
        .eq("id", sessionId)
        .maybeSingle();
      if (stop) return;
      if (err || !data) {
        setError(err?.message ?? "Session not found");
        return;
      }
      applySession(data as SessionRow);
      if (data.status === "processing" || data.status === "uploaded") timer = window.setTimeout(load, 2000);
    };
    load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per session id; applySession changes as items load
  }, [sessionId]);

  const priceOf = (l: EditorLine) =>
    l.unit_price ?? (l.item_id ? items.get(l.item_id)?.customer_price ?? 0 : 0);

  const billLines = lines.filter((l) => l.checked && l.item_id);
  const total = billLines.reduce((s, l) => s + priceOf(l) * l.qty, 0);
  // Bottom of the bill: Pkg/Scheme (owner only), receipts and the customer's running balance.
  const pkgNum = isOwner ? Number(pkgFwd) || 0 : 0;
  const schemeNum = isOwner ? Number(scheme) || 0 : 0;
  const grand = Math.max(0, total + pkgNum - schemeNum);
  const defaultReceived = payment === "credit" ? 0 : grand;
  const receivedNum = received === null ? defaultReceived : Number(received) || 0;
  const receivedShown = received === null ? String(Math.round(defaultReceived * 100) / 100) : received;
  // Owner can type the previous balance (e.g. old udhaar from the paper book); otherwise it's looked up.
  const prevUsed = isOwner && prevOverride !== null && prevOverride !== "" ? Number(prevOverride) || 0 : prevBalance ?? 0;
  const balanceAfter = prevUsed + grand - receivedNum;
  const stockProblems = billLines.filter((l) => (items.get(l.item_id!)?.qty ?? 0) < l.qty);

  const grouped = useMemo(() => {
    const g = new Map<EditorLine["group"], EditorLine[]>();
    for (const l of lines) g.set(l.group, [...(g.get(l.group) ?? []), l]);
    return GROUP_ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [lines]);

  function update(key: string, patch: Partial<EditorLine>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function pickItem(item: ItemInfo) {
    setItems((prev) => new Map(prev).set(item.id, item));
    // Search results don't carry MRP; fetch it so the owner's Disc % works from MRP.
    if (isOwner && item.mrp === undefined) {
      supabaseBrowser().from("items").select("mrp").eq("id", item.id).maybeSingle().then(({ data }) => {
        if (data) setItems((prev) => new Map(prev).set(item.id, { ...(prev.get(item.id) ?? item), mrp: data.mrp == null ? null : Number(data.mrp) }));
      });
    }
    const target = picker?.lineKey;
    if (target) {
      update(target, { item_id: item.id, unit_price: null, disc: null, rate: null, checked: item.qty > 0 });
    } else {
      const existing = lines.find((l) => l.item_id === item.id);
      if (existing) update(existing.key, { checked: true, qty: existing.qty + 1 });
      else
        setLines((ls) => [...ls, {
          key: `add${Date.now()}`, item_id: item.id, qty: 1, unit_price: null, checked: item.qty > 0,
          group: "added", heard_text: "", heard_key: "", english_name: "", status: "requested",
          ai_item_id: null, ai_qty: null, alternatives: [], from_alias: false,
        }]);
    }
    setPicker(null);
  }

  /** "−" at quantity 1: take the item off this bill. */
  function removeLine(key: string) {
    setLines((ls) => ls.filter((l) => l.key !== key));
  }

  /** Throw this bill away without saving (a recording is marked discarded so it leaves "Waiting for review"). */
  async function cancelBill() {
    const hasItems = lines.length > 0;
    if (hasItems && !window.confirm("Cancel this bill? Nothing will be saved and stock won't change.")) return;
    setBusy(true);
    if (sessionId) {
      await apiFetch(`/api/sessions/${sessionId}/discard`, { method: "POST" }).catch(() => null);
    }
    router.replace("/");
  }

  async function retry() {
    if (!sessionId) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/sessions/${sessionId}/process`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? "Processing failed");
    const { data } = await supabaseBrowser()
      .from("recording_sessions").select("id, status, transcript, ai_items, error, audio_path")
      .eq("id", sessionId).maybeSingle();
    if (data) applySession(data as SessionRow);
    setBusy(false);
  }

  async function submit() {
    setError(null);
    if (billLines.length === 0) return setError("Tick at least one item.");
    if (stockProblems.length) return setError("Some items don't have enough stock. Untick them or fix stock first.");
    if (payment === "credit" && !customerName.trim() && !customerPhone.trim()) {
      return setError("Credit bill needs a customer name or phone.");
    }
    setBusy(true);
    const payload = {
      session_id: sessionId ?? null,
      payment_mode: payment,
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_address: customerAddress,
      pkg_fwd: pkgNum,
      scheme: schemeNum,
      received: receivedNum,
      previous_balance: isOwner && prevOverride !== null && prevOverride !== "" ? prevUsed : null,
      // Only send a typed number; otherwise the server takes the next free one (safe with two counters billing at once).
      bill_no: billNo !== null && billNo !== "" && billNo !== suggestedBillNo ? Number(billNo) : null,
      bill_date: billDate,
      lines: billLines.map((l) => {
        const catalogPrice = items.get(l.item_id!)?.customer_price ?? 0;
        const unchanged = l.item_id === l.ai_item_id && l.qty === l.ai_qty
          && (l.unit_price == null || l.unit_price === catalogPrice);
        const source = l.ai_item_id == null ? "manual" : unchanged ? "ai_correct" : "ai_edited";
        return {
          item_id: l.item_id,
          qty: l.qty,
          unit_price: priceOf(l),
          rate: l.rate ?? null, // owner-set rate (printed in the MRP column); null = item MRP
          source,
          heard_text: l.heard_text,
          heard_key: l.heard_key, // alias learning: heard phrase → final item
        };
      }),
      lost: lines
        .filter((l) => !l.checked && l.status === "requested" && (l.group === "out_of_stock" || l.group === "unmatched"))
        .map((l) => ({
          mention: l.heard_text || l.english_name,
          item_id: l.item_id,
          reason: l.item_id ? "out_of_stock" : "not_carried",
        })),
    };
    const { data, error: err } = await supabaseBrowser().rpc("submit_bill", { payload });
    setBusy(false);
    if (err) return setError(err.message);
    router.replace(`/bills/${data}`);
  }

  // ───────── render ─────────
  if (sessionId && !session && !error) return <p className="p-6 text-center">Loading…</p>;
  const processing = session && (session.status === "processing" || session.status === "uploaded");
  const submitted = session?.status === "submitted";

  return (
    <div className="pb-44">
      <h1 className="page-title">{sessionId ? "Review items" : "New bill"}</h1>

      {processing && (
        <div className="card mx-4 mb-3 flex items-center gap-3">
          <div className="h-6 w-6 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
          Finding parts in the recording…
        </div>
      )}
      {session?.status === "failed" && (
        <div className="card mx-4 mb-3 border-red-200 bg-red-50">
          <p className="text-sm text-red-800">AI could not process this recording: {session.error}</p>
          <div className="mt-3 flex gap-2">
            <button className="btn-secondary" onClick={retry} disabled={busy || !session.audio_path}>Retry</button>
            <button className="btn-secondary" onClick={() => setPicker({ lineKey: null })}>Add items manually</button>
          </div>
        </div>
      )}
      {submitted && <p className="card mx-4 mb-3">This recording was already billed.</p>}

      {session?.transcript && (
        <div className="mx-4 mb-3">
          <button className="text-sm text-slate-500 underline" onClick={() => setShowTranscript((v) => !v)}>
            {showTranscript ? "Hide" : "Show"} what was heard
          </button>
          {showTranscript && <p className="card mt-2 whitespace-pre-wrap text-sm">{session.transcript}</p>}
        </div>
      )}

      {grouped.map(([group, gl]) => (
        <section key={group} className="mb-4 px-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-600">{GROUP_META[group].title}</h2>
          <ul className="space-y-2">
            {gl.map((l) => {
              const item = l.item_id ? items.get(l.item_id) : undefined;
              const lowStock = l.checked && item && item.qty < l.qty;
              return (
                <li key={l.key} className={`card border-l-4 ${GROUP_META[group].tone}`}>
                  <div className="flex gap-3">
                    <input type="checkbox" className="mt-1 h-7 w-7 shrink-0 accent-emerald-700"
                      checked={l.checked} disabled={!l.item_id}
                      onChange={(e) => update(l.key, { checked: e.target.checked })}
                      aria-label="Include in bill" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {item ? itemLabel(item) : l.english_name || l.heard_text || "Unknown part"}
                        {l.from_alias && <span className="ml-2 rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">learned</span>}
                      </p>
                      {l.heard_text && <p className="truncate text-xs text-slate-500">heard: “{l.heard_text}”</p>}
                      {item && (
                        <p className={`text-xs ${item.qty > 0 ? "text-slate-500" : "text-red-600"}`}>
                          {stockLabel(item.qty)}
                          {lowStock && <span className="ml-1 font-semibold text-red-600">· not enough stock</span>}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {l.qty > 1 ? (
                          <button className="stepper" aria-label="Less" onClick={() => update(l.key, { qty: l.qty - 1 })}>−</button>
                        ) : (
                          <button className="stepper !border-red-300 !text-red-600" aria-label="Remove item" title="Remove item"
                            onClick={() => removeLine(l.key)}>🗑</button>
                        )}
                        <span className="w-8 text-center text-lg font-semibold">{l.qty}</span>
                        <button className="stepper" aria-label="More" onClick={() => update(l.key, { qty: l.qty + 1 })}>+</button>
                      </div>
                      {item && <LinePricing line={l} item={item} isOwner={isOwner} onChange={(patch) => update(l.key, patch)} />}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {l.alternatives.filter((a) => a !== l.item_id).slice(0, 3).map((a) => {
                          const alt = items.get(a);
                          return alt ? (
                            <button key={a} className="rounded-lg border border-slate-300 px-2 py-1 text-xs active:bg-slate-100"
                              onClick={() => update(l.key, { item_id: a, unit_price: null, disc: null, rate: null, checked: alt.qty > 0, alternatives: l.item_id ? [l.item_id, ...l.alternatives.filter((x) => x !== a)] : l.alternatives.filter((x) => x !== a) })}>
                              ↔ {itemLabel(alt)}
                            </button>
                          ) : null;
                        })}
                        <button className="rounded-lg border border-slate-300 px-2 py-1 text-xs active:bg-slate-100"
                          onClick={() => setPicker({ lineKey: l.key })}>
                          🔍 {l.item_id ? "Change part" : "Find part"}
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {!processing && !submitted && (
        <div className="px-4">
          <button className="btn-secondary w-full" onClick={() => setPicker({ lineKey: null })}>+ Add item</button>

          <div className="card mt-4 space-y-3">
            {dbOutdated && (
              <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">
                ⚠ Database update missing: Bill No, Date, Address, Previous balance, Pkg/Scheme and Receipts won&apos;t be saved.
                {isOwner ? " Run supabase/migrations/0010_bill_print_and_balance.sql in the Supabase SQL Editor." : " Please tell the owner."}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">Bill No
                <input className="input mt-1" inputMode="numeric" value={billNo ?? suggestedBillNo}
                  placeholder={suggestedBillNo || "auto"}
                  onChange={(e) => setBillNo(e.target.value.replace(/\D/g, ""))} />
              </label>
              <label className="block text-sm">Date
                <input className="input mt-1" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["cash", "upi", "credit"] as const).map((p) => (
                <button key={p} onClick={() => setPayment(p)}
                  className={`min-h-12 rounded-xl border font-semibold uppercase ${payment === p ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white"}`}>
                  {p}
                </button>
              ))}
            </div>
            <input className="input" placeholder={`Customer name${payment === "credit" ? "" : " (optional)"}`}
              value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            <input className="input" placeholder="Phone (optional)" inputMode="tel"
              value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            <input className="input" placeholder="Address (optional)"
              value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
            {prevBalance != null && prevBalance !== 0 && (
              <p className={`rounded-lg px-3 py-2 text-sm ${prevBalance > 0 ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
                Previous balance: <b>{rupees(prevBalance)}</b>{prevBalance < 0 ? " (advance)" : " due"}
              </p>
            )}
          </div>

          {/* Bill summary, same as the bottom of the printed bill */}
          <div className="card mt-4 space-y-2 text-sm">
            <div className="flex justify-between"><span>Gross amount</span><span>{rupees(total)}</span></div>
            {isOwner ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">Pkg.&amp;Fwd. ₹
                  <input className="input mt-1 !min-h-10" inputMode="decimal" value={pkgFwd} placeholder="0"
                    onChange={(e) => setPkgFwd(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
                <label className="block">Scheme (discount) ₹
                  <input className="input mt-1 !min-h-10" inputMode="decimal" value={scheme} placeholder="0"
                    onChange={(e) => setScheme(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>This bill</span><span>{rupees(grand)}</span></div>
            {isOwner ? (
              <label className="flex items-center justify-between gap-3">
                <span>Previous balance ₹
                  {prevOverride !== null && prevBalance != null && Number(prevOverride) !== prevBalance && (
                    <button type="button" className="ml-2 text-xs text-emerald-700 underline" onClick={() => setPrevOverride(null)}>
                      use {rupees(prevBalance)}
                    </button>
                  )}
                </span>
                <input className="input !min-h-10 w-32 text-right" inputMode="decimal" placeholder="0"
                  value={prevOverride ?? (prevBalance ? String(prevBalance) : "")}
                  onChange={(e) => setPrevOverride(e.target.value.replace(/[^\d.-]/g, ""))} />
              </label>
            ) : (prevBalance ?? 0) !== 0 && (
              <div className="flex justify-between"><span>Previous balance</span><span>{rupees(prevBalance ?? 0)}</span></div>
            )}
            <div className="flex justify-between"><span>Total amount</span><span>{rupees(prevUsed + grand)}</span></div>
            <label className="flex items-center justify-between gap-3">
              <span>Receipts ₹ <span className="text-xs text-slate-500">(amount received now)</span></span>
              <input className="input !min-h-10 w-32 text-right" inputMode="decimal" value={receivedShown}
                onChange={(e) => setReceived(e.target.value.replace(/[^\d.]/g, ""))} />
            </label>
            <div className={`flex justify-between border-t border-slate-200 pt-2 font-bold ${balanceAfter > 0 ? "text-amber-800" : ""}`}>
              <span>Balance amount</span><span>{rupees(balanceAfter)}</span>
            </div>
          </div>
        </div>
      )}

      {picker && (
        <div className="fixed inset-0 z-30 flex flex-col bg-white">
          <div className="flex items-center justify-between border-b p-4">
            <h2 className="font-semibold">{picker.lineKey ? "Choose the correct part" : "Add item"}</h2>
            <button className="btn-secondary !min-h-10" onClick={() => setPicker(null)}>Close</button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <ItemSearch autoFocus onPick={pickItem} />
          </div>
        </div>
      )}

      {!processing && !submitted && (
        <div className="fixed inset-x-0 bottom-14 z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <div className="mx-auto max-w-xl">
            {error && <p className="mb-2 text-sm text-red-700">{error}</p>}
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <p className="text-xs text-slate-500">{billLines.length} item(s)</p>
                <p className="text-2xl font-bold">{rupees(total)}</p>
              </div>
              <button className="btn-secondary !px-3 text-red-700" onClick={cancelBill} disabled={busy}>Cancel bill</button>
              <button className="btn-primary min-w-32" onClick={submit} disabled={busy || billLines.length === 0}>
                {busy ? "Saving…" : "Submit bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * One item's pricing: Rate → Disc % → Price (per piece), and Total = Price × Qty below.
 * Owner can edit all three (they stay linked); staff see them read-only (the DB ignores staff prices anyway).
 */
function LinePricing({ line, item, isOwner, onChange }: {
  line: EditorLine;
  item: ItemInfo;
  isOwner: boolean;
  onChange: (patch: Partial<EditorLine>) => void;
}) {
  const catalogRate = Number(item.mrp ?? 0) > 0 ? Number(item.mrp) : item.customer_price;
  const rate = line.rate ?? catalogRate;
  const price = line.unit_price ?? item.customer_price;
  const derived = rate > 0 && price < rate ? Math.round((1 - price / rate) * 10000) / 100 : 0;
  const discText = line.disc ?? (derived ? String(derived) : "");
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const num = (t: string) => Number(t.replace(/[^\d.]/g, "")) || 0;

  const box = "input !min-h-10 w-full !px-2 text-sm text-slate-900";
  const label = "flex flex-col gap-1 text-xs text-slate-500";

  return (
    <div className="mt-2 space-y-1">
      <div className="grid grid-cols-3 gap-2">
        <label className={label}>Rate ₹
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Rate" value={rate}
              onChange={(e) => {
                // Keep the discount % and recalculate the price from the new rate.
                const r = num(e.target.value);
                const d = Math.min(100, Number(discText) || 0);
                onChange({ rate: r, unit_price: round2(r * (1 - d / 100)) });
              }} />
          ) : <span className="py-2 text-sm text-slate-900">{rupees(rate)}</span>}
        </label>
        <label className={label}>Disc %
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Discount percent" value={discText} placeholder="0"
              onChange={(e) => {
                const t = e.target.value.replace(/[^\d.]/g, "");
                const d = Math.min(100, Number(t) || 0);
                onChange({ disc: t, unit_price: round2(rate * (1 - d / 100)) });
              }} />
          ) : <span className="py-2 text-sm text-slate-900">{derived ? `${derived}%` : "—"}</span>}
        </label>
        <label className={label}>Price ₹
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Price" value={price}
              onChange={(e) => onChange({ disc: null, unit_price: e.target.value === "" ? null : num(e.target.value) })} />
          ) : <span className="py-2 text-sm text-slate-900">{rupees(price)}</span>}
        </label>
      </div>
      <p className="flex justify-between border-t border-slate-100 pt-1 text-sm">
        <span className="text-slate-500">{rupees(price)} × {line.qty}</span>
        <span className="font-bold">Total {rupees(price * line.qty)}</span>
      </p>
    </div>
  );
}
