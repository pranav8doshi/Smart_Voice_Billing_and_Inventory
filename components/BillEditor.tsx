"use client";
import { PaymentSummary } from "@/components/bill/PaymentSummary";
import { needsMobile } from "@/lib/validation";
import { Icon } from "@/components/Icon";
import { itemLabel, rupees, stockLabel, voiceOptionLabel } from "@/lib/format";
import { useBillGrid } from "@/lib/useIsDesktop";
import { ItemSearch, type ItemInfo } from "./ItemSearch";
import { DesktopBillView } from "./bill/DesktopBillView";
import { CustomerSearchField } from "./bill/CustomerSearchField";
import {
  GROUP_META, linePricing, patchDisc, patchPrice, patchRate, useBillEditor,
  type BillState, type EditorLine,
} from "./bill/useBillEditor";

/** Bill / voice-review screen. Tablets and laptops share the billing grid. */
export function BillEditor({ sessionId }: { sessionId?: string }) {
  const bill = useBillEditor(sessionId);
  const grid = useBillGrid();
  if (sessionId && !bill.loading && !bill.session) return <p role="alert" className="p-6">{bill.error ?? "Session not found"}</p>;
  if (bill.session?.status === "discarded") return <p className="p-6">This recording was discarded.</p>;
  if (bill.loading) return <p className="p-6 text-center">Loading…</p>;
  return grid ? <DesktopBillView bill={bill} /> : <MobileBillView bill={bill} />;
}

function MobileBillView({ bill }: { bill: BillState }) {
  const {
    sessionId, isOwner, session, items, grouped, processing, submitted, payment, setPayment,
    customerId, selectCustomer, clearCustomer, onCustomerNameChange, onCustomerPhoneChange,
    customerName, customerPhone, customerAddress, setCustomerAddress,
    pkgFwd, setPkgFwd, roundOff, setRoundOff, prevOverride, setPrevOverride,
    prevBalance, billNo, setBillNo, suggestedBillNo, billDate, setBillDate, dbOutdated,
    picker, setPicker, busy, error, showTranscript, setShowTranscript, billLines, total, grand,
    include, update, pickItem, chooseAlternative, removeLine, cancelBill, retry, submit,
  } = bill;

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
            <button className="btn-secondary" onClick={() => setPicker({ lineKey: null })}>Search parts manually</button>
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
              const name = item ? (l.heard_text ? voiceOptionLabel(item) : itemLabel(item)) : l.english_name || l.heard_text || "Unknown part";
              const lowStock = l.checked && item && item.qty < l.qty;
              return (
                <li key={l.key} className={`card border-l-4 ${GROUP_META[group].tone}`}>
                  <div className={`flex gap-3 ${l.checked ? "" : "opacity-70"}`}>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {!l.checked && item && !processing && !submitted ? (
                          <button type="button" className="min-h-10 text-left font-semibold text-emerald-800 underline underline-offset-2"
                            onClick={() => include(l.key)}>{name}</button>
                        ) : name}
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
                            onClick={() => removeLine(l.key)}><Icon name="trash" size={20} /></button>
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
                              onClick={() => chooseAlternative(l, a)}>
                              ↔ {voiceOptionLabel(alt)}
                            </button>
                          ) : null;
                        })}
                        <button className="rounded-lg border border-slate-300 px-2 py-1 text-xs active:bg-slate-100"
                          onClick={() => setPicker({ lineKey: l.key })}>
                          <Icon name="search" size={14} className="inline" /> {l.item_id ? "Change part" : "Find part"}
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
          <button className="btn-secondary w-full" onClick={() => setPicker({ lineKey: null })}>Search parts</button>

          <div className="card mt-4 space-y-3">
            {dbOutdated && (
              <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">
                ⚠ Database update missing: Bill No, Date, Address, Previous balance and Pkg.&amp;Fwd. won&apos;t be saved.
                {isOwner ? " Run supabase/migrations/0010_bill_print_and_balance.sql in the Supabase SQL Editor." : " Please tell the owner."}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">Bill No
                <input className="input mt-1" inputMode="numeric" value={billNo ?? ""}
                  placeholder={suggestedBillNo}
                  onChange={(e) => setBillNo(e.target.value)} />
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
            <CustomerSearchField
              className="input"
              value={customerName}
              selectedCustomerId={customerId}
              disabled={processing || submitted}
              placeholder="Search name or phone"
              onChangeName={onCustomerNameChange}
              onSelectCustomer={selectCustomer}
              onClearCustomer={clearCustomer}
            />
            <CustomerSearchField
              className="input"
              inputMode="tel"
              value={customerPhone}
              selectedCustomerId={customerId}
              disabled={processing || submitted}
              placeholder={needsMobile(payment, customerName, customerAddress) ? "10-digit mobile required" : "Search mobile (optional)"}
              onChangeName={onCustomerPhoneChange}
              onSelectCustomer={selectCustomer}
            />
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
            <h3 className="text-xs font-semibold text-slate-500 uppercase">Bill Breakdown</h3>
            <div className="flex justify-between"><span>Gross amount</span><span>{rupees(total)}</span></div>
            {isOwner ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">Pkg.&amp;Fwd. ₹
                  <input className="input mt-1 !min-h-10" inputMode="decimal" value={pkgFwd} placeholder="0"
                    onChange={(e) => setPkgFwd(e.target.value)} />
                </label>
              </div>
            ) : null}
            <label className="flex items-center justify-between gap-3">
              <span>Round off ₹ <span className="text-xs text-slate-500">(e.g. -0.23)</span></span>
              <input className="input !min-h-10 w-32 text-right" inputMode="decimal" value={roundOff} placeholder="0.00"
                onChange={(e) => setRoundOff(e.target.value)} />
            </label>
            <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Current Bill Total</span><span>{rupees(grand)}</span></div>
          </div>
          <div className="card mt-4 space-y-2 text-sm">
            <h3 className="text-xs font-semibold text-slate-500 uppercase">Payment Summary</h3>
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
                  onChange={(e) => setPrevOverride(e.target.value)} />
              </label>
            ) : (prevBalance ?? 0) !== 0 && (
              <div className="flex justify-between"><span>Previous balance</span><span>{rupees(prevBalance ?? 0)}</span></div>
            )}
            <PaymentSummary bill={bill} />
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
            <ItemSearch autoFocus onPick={(it) => pickItem(it)} />
          </div>
        </div>
      )}

      {!processing && !submitted && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 lg:left-(--sidebar-width) z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <div className="mx-auto max-w-xl">
            {error && <p className="mb-2 text-sm text-red-700">{error}</p>}
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <p className="text-xs text-slate-500">{billLines.length} item(s)</p>
                <p className="text-2xl font-bold">{rupees(grand)}</p>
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

/** Phone: one item's Rate → Disc % → Price, and Total = Price × Qty below. Owner edits; staff read-only. */
function LinePricing({ line, item, isOwner, onChange }: {
  line: EditorLine;
  item: ItemInfo;
  isOwner: boolean;
  onChange: (patch: Partial<EditorLine>) => void;
}) {
  const { rate, price, derived, discText } = linePricing(line, item);
  const box = "input !min-h-10 w-full !px-2 text-sm text-slate-900";
  const label = "flex flex-col gap-1 text-xs text-slate-500";

  return (
    <div className="mt-2 space-y-1">
      <div className="grid grid-cols-3 gap-2">
        <label className={label}>Rate ₹
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Rate" value={line.rateText ?? rate}
              onChange={(e) => onChange(patchRate(line, item, e.target.value))} />
          ) : <span className="py-2 text-sm text-slate-900">{rupees(rate)}</span>}
        </label>
        <label className={label}>Disc %
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Discount percent" value={discText} placeholder="0"
              onChange={(e) => onChange(patchDisc(line, item, e.target.value))} />
          ) : <span className="py-2 text-sm text-slate-900">{derived ? `${derived}%` : "—"}</span>}
        </label>
        <label className={label}>Price ₹
          {isOwner ? (
            <input className={box} inputMode="decimal" aria-label="Price" value={line.priceText ?? price}
              onChange={(e) => onChange(patchPrice(e.target.value))} />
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
