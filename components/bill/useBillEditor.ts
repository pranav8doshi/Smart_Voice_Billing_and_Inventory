"use client";
// All billing state + logic, shared by the phone view and the laptop (desktop) view.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MOBILE_HINT, mobileNumber, needsMobile, validAmount } from "@/lib/validation";
import { validateBillLines } from "@/lib/billing";
import { formatDate, isoDate } from "@/lib/format";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import type { ReviewGroup, ReviewLine } from "@/lib/matching/resolve";
import { toItemInfo, type ItemInfo } from "@/components/ItemSearch";
import { useAuth } from "@/components/AuthProvider";
import { customerLookupKey, customerNameKey, discountedPrice, paymentSummary } from "@/lib/payments";
import { discountFor } from "@/lib/billEdit";
import type { CustomerOption } from "./CustomerSearchField";

export type EditorLine = {
  key: string;
  item_id: number | null;
  qty: number;
  unit_price: number | null; // null = use the item's MRP
  rateText?: string;
  priceText?: string;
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

export type SessionRow = {
  id: string;
  status: string;
  transcript: string | null;
  ai_items: ReviewLine[] | null;
  error: string | null;
  audio_path: string | null;
};

export type PaymentMode = "cash" | "upi" | "credit";

export const GROUP_META: Record<EditorLine["group"], { title: string; tone: string; row: string }> = {
  sure: { title: "Sure", tone: "border-l-emerald-500", row: "" },
  check: { title: "Check these", tone: "border-l-amber-500", row: "bg-amber-50" },
  out_of_stock: { title: "Out of stock", tone: "border-l-red-500", row: "bg-red-50" },
  unmatched: { title: "Not found in catalog — pick the part", tone: "border-l-red-300", row: "bg-red-50" },
  maybe: { title: "Maybe (asked price / said no)", tone: "border-l-slate-300", row: "bg-slate-50 text-slate-500" },
  added: { title: "Added by you", tone: "border-l-sky-500", row: "" },
};
export const GROUP_ORDER: EditorLine["group"][] = ["sure", "check", "added", "unmatched", "out_of_stock", "maybe"];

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

// ───────── line pricing: Rate → Disc % → Net rate (all per piece) ─────────

/** Current pricing of a line (rate defaults to MRP, else catalog price). */
export function linePricing(line: EditorLine, item: ItemInfo) {
  const catalogRate = Number(item.mrp ?? 0);
  const rate = line.rate ?? catalogRate;
  const price = line.unit_price ?? catalogRate;
  const derived = discountFor(rate, price);
  const discText = line.disc ?? (derived ? String(derived) : "");
  return { rate, price, derived, discText, amount: price * line.qty };
}

/** Patch when the owner edits the rate: keep the discount %, recalculate the net rate. */
export function patchRate(line: EditorLine, item: ItemInfo, text: string): Partial<EditorLine> {
  if (!validAmount(text, false, 8)) return { rateText: text };
  const r = Number(text);
  const disc = linePricing(line, item).discText;
  if (disc && (!validAmount(disc) || Number(disc) > 100)) return { rateText: text, rate: r };
  return { rateText: text, priceText: undefined, rate: r, disc, unit_price: discountedPrice(r, Number(disc)) };
}

/** Patch when the owner edits the discount %: net rate = rate − discount. */
export function patchDisc(line: EditorLine, item: ItemInfo, text: string): Partial<EditorLine> {
  if (text && (!validAmount(text) || Number(text) > 100)) return { disc: text };
  return { disc: text, priceText: undefined, unit_price: discountedPrice(linePricing(line, item).rate, Number(text)) };
}

/** Patch when the owner edits the net rate directly: discount % follows. */
export function patchPrice(text: string): Partial<EditorLine> {
  if (!validAmount(text, false, 8)) return { priceText: text };
  return { disc: null, priceText: text, unit_price: Number(text) };
}

// ───────── the hook ─────────

export function useBillEditor(sessionId?: string) {
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const isOwner = useAuth().profile.role === "owner"; // only the owner may change prices (DB enforces too)
  const [session, setSession] = useState<SessionRow | null>(null);
  const [lines, setLines] = useState<EditorLine[]>([]);
  const [items, setItems] = useState<Map<number, ItemInfo>>(new Map());
  const [payment, setPayment] = useState<PaymentMode>("cash");
  const [receivedOverride, setReceivedOverride] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [pkgFwd, setPkgFwd] = useState("");
  // Round off, e.g. "-0.23" (added to the bill total). Applied before calculating payment defaults.
  const [roundOff, setRoundOff] = useState("");
  const [prevOverride, setPrevOverride] = useState<string | null>(null); // owner-typed previous balance (null = automatic)
  // Bill number: shows the next free number; typing one overrides it (null = automatic, assigned when saving).
  const [billNo, setBillNo] = useState<string | null>(null);
  const [suggestedBillNo, setSuggestedBillNo] = useState("");
  const [billDate, setBillDate] = useState(() => formatDate(new Date()));
  const [stock, setStock] = useState<{ query: string; item?: ItemInfo; lineKey?: string | null } | null>(null);
  const [picker, setPicker] = useState<{ lineKey: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  const fetchNextBillNo = useCallback(() => {
    supabaseBrowser().rpc("next_bill_no").then(({ data, error: err }) => {
      setSuggestedBillNo(err || data == null ? "Automatic" : String(data));
    });
  }, []);
  useEffect(() => {
    fetchNextBillNo();
  }, [fetchNextBillNo]);

  /**
   * Clear the whole form after Save / Cancel. Next.js keeps visited pages alive (Activity), so without this
   * the old customer, items, bill number and date would still be there when the page is shown again.
   */
  function resetForm() {
    requestId.current = null;
    setLines([]);
    setPayment("cash");
    setReceivedOverride(null);
    setLookup(null);
    setCustomerId(null);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setPkgFwd("");
    setRoundOff("");
    setPrevOverride(null);
    setBillNo(null);
    setBillDate(formatDate(new Date()));
    setPicker(null);
    setError(null);
    setSuggestedBillNo("");
    fetchNextBillNo();
  }

  const [lookup, setLookup] = useState<{ key: number | string; customer: CustomerOption | null; failed: boolean } | null>(null);
  const custName = customerName.trim();
  const custPhone = mobileNumber(customerPhone) ?? "";
  const target = customerLookupKey(customerId, custPhone);
  const result = target && lookup?.key === target.value ? lookup : null;
  const saved = result?.customer;
  const mismatch = saved && (customerNameKey(saved.name) !== customerNameKey(custName)
    || (saved.phone ?? "") !== customerPhone && mobileNumber(saved.phone ?? "") !== mobileNumber(customerPhone)) ? saved : null;
  const prevBalance = !result || result.failed || mismatch ? null : Number(saved?.balance ?? 0);
  const incompleteMobile = customerId !== null && !custPhone;

  function selectCustomer(c: CustomerOption) {
    if (custPhone && custPhone !== mobileNumber(c.phone ?? "")) setReceivedOverride(null);
    setCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerPhone(c.phone ?? "");
    setCustomerAddress(c.address ?? "");
    setPrevOverride(null);
    setLookup({ key: c.id, customer: c, failed: false });
  }

  function clearCustomer() {
    setCustomerId(null);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setPrevOverride(null);
    setLookup(null);
    setReceivedOverride(null);
  }

  function onCustomerNameChange(name: string) {
    setPrevOverride(null);
    if (customerId !== null) setCustomerId(null);
    setCustomerName(name);
  }

  function onCustomerPhoneChange(phone: string) {
    setPrevOverride(null);
    if (customerId !== null) setCustomerId(null);
    if (custPhone && custPhone !== mobileNumber(phone)) setReceivedOverride(null);
    setLookup(null);
    setCustomerPhone(phone);
  }

  useEffect(() => {
    const key = customerLookupKey(customerId, custPhone);
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    supabaseBrowser().from("customers").select("id,name,phone,address,balance")
      .eq(key.column, key.value).abortSignal(signal).maybeSingle()
      .then(({ data, error }) => {
        if (!signal.aborted) setLookup({ key: key.value, customer: data, failed: !!error || (customerId !== null && !data) });
      });
    return () => controller.abort();
  }, [custPhone, customerId, customerPhone]);

  const loadItems = useCallback(async (ids: number[]) => {
    const missing = Array.from(new Set(ids)).filter((id) => !items.has(id));
    if (missing.length === 0) return;
    const { data } = await supabaseBrowser()
      .from("items")
      .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty")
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
    l.unit_price ?? (l.item_id ? items.get(l.item_id)?.mrp ?? 0 : 0);

  const billLines = lines.filter((l) => l.checked && l.item_id);
  const total = billLines.reduce((s, l) => s + priceOf(l) * l.qty, 0);
  const totalQty = billLines.reduce((s, l) => s + l.qty, 0);
  // Bottom of the bill: Pkg.&Fwd. (owner only), round off, and the customer's running balance.
  const pkgNum = isOwner ? Number(pkgFwd) || 0 : 0;
  const roundNum = Math.round((Number(roundOff) || 0) * 100) / 100;
  const grand = Math.max(0, total + pkgNum + roundNum);
  // Owner can type the previous balance (e.g. old udhaar from the paper book); otherwise it's looked up.
  const prevUsed = isOwner && prevOverride !== null && prevOverride !== "" ? Number(prevOverride) || 0 : prevBalance ?? 0;
  const { payable, received, balanceAfter } = paymentSummary(prevUsed, grand, receivedOverride);
  const lookupMessage = mismatch ? "Confirm the saved customer or correct the mobile number."
    : result?.failed ? "Customer lookup failed. Clear and reselect the customer."
    : target && !result ? "Checking customer…" : "";

  const grouped = useMemo(() => {
    const g = new Map<EditorLine["group"], EditorLine[]>();
    for (const line of lines) {
      const group = g.get(line.group);
      if (group) group.push(line);
      else g.set(line.group, [line]);
    }
    return GROUP_ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [lines]);

  function update(key: string, patch: Partial<EditorLine>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  /** Add an item (or +1 if it's already on the bill), or put it on the line being changed. Returns the line key. */
  function pickItem(item: ItemInfo, targetKey: string | null = picker?.lineKey ?? null): string {
    setItems((prev) => new Map(prev).set(item.id, { ...(prev.get(item.id) ?? {}), ...item }));
    setPicker(null);
    if (targetKey) {
      update(targetKey, { item_id: item.id, unit_price: null, disc: null, rate: null, priceText: undefined, rateText: undefined, checked: true, group: "added" });
      return targetKey;
    }
    const existing = lines.find((l) => l.item_id === item.id);
    if (existing) {
      if (existing.checked) update(existing.key, { qty: existing.qty + 1 });
      else include(existing.key);
      return existing.key;
    }
    const key = `add${Date.now()}`;
    setLines((ls) => [...ls, {
      key, item_id: item.id, qty: 1, unit_price: null, checked: true,
      group: "added", heard_text: "", heard_key: "", english_name: "", status: "requested",
      ai_item_id: null, ai_qty: null, alternatives: [], from_alias: false,
    }]);
    return key;
  }

  function applyStock(item: ItemInfo, quantity: number, pricing: Pick<Partial<EditorLine>, "disc" | "unit_price">) {
    if (!isOwner || !stock) return;
    const target = lines.find(l => l.key === stock.lineKey);
    if (target?.item_id === item.id) {
      // Keep negotiated prices and voice metadata on a correction.
      setItems(prev => new Map(prev).set(item.id, item));
      update(target.key, { qty: quantity, checked: true });
      setPicker(null);
    } else {
      const key = pickItem(item, stock.lineKey ?? null);
      const existing = !stock.lineKey && lines.find(l => l.key === key && l.checked);
      update(key, { ...pricing, qty: quantity + (existing ? existing.qty : 0) });
    }
    setStock(null);
  }

  /** Swap a line to one of the AI's alternatives. */
  function chooseAlternative(line: EditorLine, altId: number) {
    const alt = items.get(altId);
    if (!alt) return;
    update(line.key, {
      item_id: altId, unit_price: null, disc: null, rate: null, priceText: undefined, rateText: undefined, checked: true, group: "added",
      alternatives: line.item_id ? [line.item_id, ...line.alternatives.filter((x) => x !== altId)] : line.alternatives.filter((x) => x !== altId),
    });
  }

  /** Put a suggested-but-not-included line (voice: maybe / low confidence) on the bill. */
  function include(key: string) {
    update(key, { checked: true, group: "added" });
  }

  function removeLine(key: string) {
    setLines((ls) => ls.filter((l) => l.key !== key));
  }

  /** Throw this bill away without saving (a recording is marked discarded so it leaves "Waiting for review"). */
  async function cancelBill() {
    if (lines.length > 0 && !window.confirm("Cancel this bill? No sale will be recorded. Stock changes already saved will remain.")) return;
    setBusy(true);
    if (sessionId) {
      const res = await apiFetch(`/api/sessions/${sessionId}/discard`, { method: "POST" }).catch(() => null);
      if (!res?.ok) {
        const body = await res?.json().catch(() => null);
        setBusy(false);
        return setError(body?.error ?? "Could not cancel the bill. Please retry.");
      }
    }
    resetForm();
    setBusy(false);
    router.replace("/");
  }

  async function retry() {
    if (!sessionId) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/sessions/${sessionId}/process`, { method: "POST" }).catch(() => null);
    if (!res) {
      setBusy(false);
      return setError("Connection lost. Refresh to check the recording.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? "Processing failed");
    const { data } = await supabaseBrowser()
      .from("recording_sessions").select("id, status, transcript, ai_items, error, audio_path")
      .eq("id", sessionId).maybeSingle();
    if (data) applySession(data as SessionRow);
    setBusy(false);
  }

  async function submit() {
    if (busy) return;
    setError(null);
    const problem = validateBillLines(billLines, items);
    if (problem) return setError(problem);
    if (billNo && (!/^\d+$/.test(billNo) || !Number.isSafeInteger(Number(billNo)) || Number(billNo) <= 0)) return setError("Enter a positive whole bill number.");
    if (!isoDate(billDate)) return setError("Enter a valid bill date in DD/MM/YYYY format.");
    if (roundOff && (!validAmount(roundOff, true) || (!isOwner && Math.abs(roundNum) > 1))) {
      return setError("Check the round off amount. Staff can adjust by up to one rupee.");
    }
    if (isOwner && ((pkgFwd && !validAmount(pkgFwd)) || (prevOverride && !validAmount(prevOverride, true)))) {
      return setError("Check packaging charges and previous balance. Use up to two decimal places.");
    }
    if (total >= 1e10 || total + pkgNum + roundNum >= 1e10) return setError("Bill total exceeds the supported amount.");
    if (total + pkgNum + roundNum < 0) return setError("Bill total cannot be negative.");
    if (lookupMessage) return setError(lookupMessage);
    if (incompleteMobile) return setError("Update this customer's mobile number in Customers, then reselect them.");
    if (balanceAfter === null) return setError("Enter a non-negative amount received with up to two decimal places.");
    if ((balanceAfter !== 0 || prevUsed !== 0 || payment === "credit") && (!custName || !custPhone)) {
      return setError("Enter the customer name and 10-digit mobile number for credit, dues or advances.");
    }
    if (!custPhone && (customerPhone.trim() || customerId || needsMobile(payment, customerName, customerAddress))) {
      return setError(MOBILE_HINT + " Only anonymous cash or UPI bills can omit it.");
    }
    setBusy(true);
    requestId.current ??= crypto.randomUUID();
    const payload = {
      request_id: requestId.current,
      session_id: sessionId ?? null,
      payment_mode: payment,
      received: Number(received),
      customer_id: customerId,
      customer_name: customerName,
      customer_phone: custPhone,
      customer_address: customerAddress,
      pkg_fwd: pkgNum,
      round_off: roundNum,
      previous_balance: isOwner && prevOverride !== null && prevOverride !== "" ? prevUsed : null,
      // Only send a typed number; otherwise the server takes the next free one (safe with two counters billing at once).
      bill_no: billNo !== null && billNo !== "" && billNo !== suggestedBillNo ? Number(billNo) : null,
      bill_date: isoDate(billDate),
      lines: billLines.map((l) => {
        const catalogPrice = items.get(l.item_id!)?.mrp ?? 0;
        const unchanged = l.item_id === l.ai_item_id && l.qty === l.ai_qty
          && (l.unit_price == null || l.unit_price === catalogPrice);
        const source = l.ai_item_id == null ? "manual" : unchanged ? "ai_correct" : "ai_edited";
        return {
          item_id: l.item_id,
          qty: l.qty,
          unit_price: priceOf(l),
          discount_pct: isOwner && l.disc ? Number(l.disc) : null,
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
    if (sessionId && session?.status === "failed") {
      const res = await apiFetch(`/api/sessions/${sessionId}/manual`, { method: "POST" }).catch(() => null);
      if (!res?.ok) {
        const body = await res?.json().catch(() => null);
        setBusy(false);
        return setError(body?.error ?? "Could not prepare the manual bill. Please retry.");
      }
      setSession({ ...session, status: "review", error: null });
    }
    try {
      const { data, error: err } = await supabaseBrowser().rpc("submit_bill", { payload });
      if (err) return setError(err.message);
      if (!data) throw new Error();
      resetForm();
      router.replace(`/bills/${data}`);
    } catch {
      setError("Save not confirmed. Check Past Bills or retry this same bill when connected.");
    } finally { setBusy(false); }
  }

  const processing = !!session && (session.status === "processing" || session.status === "uploaded");
  const submitted = session?.status === "submitted";
  const loading = !!sessionId && !session && !error;

  return {
    sessionId, isOwner, session, lines, items, grouped, loading, processing, submitted,
    payment, setPayment, customerId, selectCustomer, clearCustomer, onCustomerNameChange, onCustomerPhoneChange,
    customerName, setCustomerName, customerPhone, setCustomerPhone,
    customerAddress, setCustomerAddress, pkgFwd, setPkgFwd, roundOff, setRoundOff, roundNum,
    prevOverride, setPrevOverride, prevBalance, prevUsed,
    payable, received, setReceivedOverride, lookupMessage, mismatch, incompleteMobile,
    billNo, setBillNo, suggestedBillNo, billDate, setBillDate,
    stock, setStock, applyStock, picker, setPicker, busy, error, showTranscript, setShowTranscript,
    billLines, total, totalQty, grand, balanceAfter,
    include, update, pickItem, chooseAlternative, removeLine, cancelBill, retry, submit,
  };
}

export type BillState = ReturnType<typeof useBillEditor>;
