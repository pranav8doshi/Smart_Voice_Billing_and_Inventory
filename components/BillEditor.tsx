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
  const [picker, setPicker] = useState<{ lineKey: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  const loadItems = useCallback(async (ids: number[]) => {
    const missing = Array.from(new Set(ids)).filter((id) => !items.has(id));
    if (missing.length === 0) return;
    const { data } = await supabaseBrowser()
      .from("items")
      .select("id, brand, description, vehicle_models, part_number, customer_price, qty, min_qty")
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
    const target = picker?.lineKey;
    if (target) {
      update(target, { item_id: item.id, unit_price: null, checked: item.qty > 0 });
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
      lines: billLines.map((l) => {
        const catalogPrice = items.get(l.item_id!)?.customer_price ?? 0;
        const unchanged = l.item_id === l.ai_item_id && l.qty === l.ai_qty
          && (l.unit_price == null || l.unit_price === catalogPrice);
        const source = l.ai_item_id == null ? "manual" : unchanged ? "ai_correct" : "ai_edited";
        return {
          item_id: l.item_id,
          qty: l.qty,
          unit_price: priceOf(l),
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
                        <button className="stepper" aria-label="Less" onClick={() => update(l.key, { qty: Math.max(1, l.qty - 1) })}>−</button>
                        <span className="w-8 text-center text-lg font-semibold">{l.qty}</span>
                        <button className="stepper" aria-label="More" onClick={() => update(l.key, { qty: l.qty + 1 })}>+</button>
                        {item && (isOwner ? (
                          <label className="ml-auto flex items-center gap-1 text-sm">
                            ₹
                            <input className="input !min-h-10 w-24 !px-2" inputMode="decimal" aria-label="Price"
                              value={l.unit_price ?? item.customer_price}
                              onChange={(e) => update(l.key, { unit_price: e.target.value === "" ? null : Number(e.target.value) })} />
                          </label>
                        ) : (
                          <span className="ml-auto text-right text-sm">
                            <span className="block font-semibold">{rupees(item.customer_price * l.qty)}</span>
                            {l.qty > 1 && <span className="text-xs text-slate-500">{rupees(item.customer_price)} each</span>}
                          </span>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {l.alternatives.filter((a) => a !== l.item_id).slice(0, 3).map((a) => {
                          const alt = items.get(a);
                          return alt ? (
                            <button key={a} className="rounded-lg border border-slate-300 px-2 py-1 text-xs active:bg-slate-100"
                              onClick={() => update(l.key, { item_id: a, unit_price: null, checked: alt.qty > 0, alternatives: l.item_id ? [l.item_id, ...l.alternatives.filter((x) => x !== a)] : l.alternatives.filter((x) => x !== a) })}>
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
            <div className="flex items-center gap-3">
              <div className="flex-1">
                <p className="text-xs text-slate-500">{billLines.length} item(s)</p>
                <p className="text-2xl font-bold">{rupees(total)}</p>
              </div>
              <button className="btn-primary min-w-40" onClick={submit} disabled={busy || billLines.length === 0}>
                {busy ? "Saving…" : "Submit bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
