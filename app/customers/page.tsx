"use client";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";

type Customer = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  updated_at: string;
};

type FormState = {
  id: number | null;
  name: string;
  phone: string;
  address: string;
  balance: string;
};

const EMPTY_FORM: FormState = { id: null, name: "", phone: "", address: "", balance: "0" };

function makeCustomerKey(name: string, phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length >= 6) return `p:${digits.slice(-10)}`;
  const clean = name.trim().toLowerCase().replace(/\s+/g, " ");
  return clean ? `n:${clean}` : null;
}

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [q, setQ] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const load = useCallback(async (search: string) => {
    const term = search.trim().replace(/[,()%]/g, " ").trim();
    const digits = term.replace(/\D/g, "");
    let query = supabaseBrowser()
      .from("customers")
      .select("id, name, phone, address, balance, updated_at")
      .order("updated_at", { ascending: false })
      .limit(200);
    if (term) {
      const filters = [`name.ilike.%${term}%`, `phone.ilike.%${term}%`, `address.ilike.%${term}%`];
      if (digits.length >= 3) filters.push(`customer_key.ilike.%${digits}%`);
      query = query.or(filters.join(","));
    }
    const { data, error: err } = await query;
    if (err) {
      setPageError(err.message);
      setCustomers([]);
      return;
    }
    setPageError(null);
    setCustomers(
      (data ?? []).map((r) => ({
        id: Number(r.id),
        name: String(r.name ?? ""),
        phone: r.phone ? String(r.phone) : null,
        address: r.address ? String(r.address) : null,
        balance: Number(r.balance ?? 0),
        updated_at: String(r.updated_at ?? ""),
      }))
    );
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      load(q);
    }, 150);
    return () => window.clearTimeout(t);
  }, [q, load]);

  function openAdd() {
    setError(null);
    setForm(EMPTY_FORM);
  }

  function openEdit(c: Customer) {
    setError(null);
    setForm({
      id: c.id,
      name: c.name,
      phone: c.phone ?? "",
      address: c.address ?? "",
      balance: String(c.balance ?? 0),
    });
  }

  async function saveCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    const name = form.name.trim();
    const phone = form.phone.trim();
    const address = form.address.trim();
    const bal = Number(form.balance || 0);

    if (!name) return setError("Customer name is required.");
    if (Number.isNaN(bal)) return setError("Previous balance must be a valid number.");

    setBusy(true);
    setError(null);

    const payload = {
      name,
      phone: phone || null,
      address: address || null,
      customer_key: makeCustomerKey(name, phone),
      balance: Math.round(bal * 100) / 100,
      updated_at: new Date().toISOString(),
    };

    const sb = supabaseBrowser();
    const { error: err } = form.id
      ? await sb.from("customers").update(payload).eq("id", form.id)
      : await sb.from("customers").insert(payload);

    setBusy(false);
    if (err) {
      if (err.code === "23505") {
        setError("A customer with this phone number or name already exists.");
      } else {
        setError(err.message);
      }
      return;
    }

    setForm(null);
    load(q);
  }

  async function deleteCustomer(c: Customer) {
    if (!window.confirm(`Delete customer "${c.name}"? Their past bills will remain untouched.`)) return;
    setPageError(null);
    const { error: err } = await supabaseBrowser().from("customers").delete().eq("id", c.id);
    if (err) return setPageError(err.message);
    load(q);
  }

  const renderBalance = (bal: number) => {
    if (bal > 0) {
      return <span className="font-semibold text-amber-700">{rupees(bal)} <span className="text-[11px] font-normal">due</span></span>;
    }
    if (bal < 0) {
      return <span className="font-semibold text-emerald-700">{rupees(Math.abs(bal))} <span className="text-[11px] font-normal">adv</span></span>;
    }
    return <span className="text-slate-400">₹ 0.00</span>;
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h1 className="page-title !p-0">Customers</h1>
        <button type="button" className="btn-primary !min-h-10 gap-1.5 px-4 text-sm" onClick={openAdd}>
          <Icon name="plus" size={18} /> Add Customer
        </button>
      </div>

      <div className="px-4 pb-8">
        <input
          className="input"
          placeholder="Search by customer name, phone number or address…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        {pageError && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{pageError}</p>
        )}

        {!customers ? (
          <p className="py-8 text-center text-slate-500">Loading…</p>
        ) : customers.length === 0 ? (
          <p className="py-8 text-center text-slate-500">
            {q.trim() ? "No matching customers found." : "No customers yet. Add one above or create a bill."}
          </p>
        ) : (
          <>
            {/* Desktop / laptop table */}
            <div className="mt-3 hidden overflow-x-auto rounded-xl border border-slate-200 bg-white lg:block">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 text-left text-xs text-slate-600 uppercase">
                  <tr>
                    <th className="w-12 px-3 py-2.5 text-center">#</th>
                    <th className="px-3 py-2.5">Customer Name</th>
                    <th className="w-40 px-3 py-2.5">Mobile Number</th>
                    <th className="px-3 py-2.5">Address</th>
                    <th className="w-40 px-3 py-2.5 text-right">Previous Balance</th>
                    <th className="w-40 px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c, idx) => (
                    <tr key={c.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 text-center text-slate-400 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">{c.name}</td>
                      <td className="px-3 py-2.5 text-slate-700 tabular-nums">{c.phone || "—"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{c.address || "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{renderBalance(c.balance)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            onClick={() => openEdit(c)}
                          >
                            <Icon name="edit" size={14} /> Edit
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                            onClick={() => deleteCustomer(c)}
                          >
                            <Icon name="trash" size={14} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile / tablet cards */}
            <ul className="mt-3 space-y-2 lg:hidden">
              {customers.map((c) => (
                <li key={c.id} className="card space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">{c.name}</p>
                      <p className="text-sm text-slate-600 tabular-nums">{c.phone || "No mobile number"}</p>
                      {c.address && <p className="text-xs text-slate-500">{c.address}</p>}
                    </div>
                    <div className="shrink-0 text-right text-sm tabular-nums">{renderBalance(c.balance)}</div>
                  </div>
                  <div className="flex gap-2 border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      className="btn-secondary !min-h-9 flex-1 gap-1.5 text-xs"
                      onClick={() => openEdit(c)}
                    >
                      <Icon name="edit" size={14} /> Edit
                    </button>
                    <button
                      type="button"
                      className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                      onClick={() => deleteCustomer(c)}
                    >
                      <Icon name="trash" size={14} /> Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Add / Edit modal */}
      {form && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !busy && setForm(null)}
        >
          <form
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onSubmit={saveCustomer}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{form.id ? "Edit Customer" : "Add Customer"}</h2>
              <button
                type="button"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                onClick={() => setForm(null)}
                disabled={busy}
              >
                <Icon name="x" size={18} />
              </button>
            </div>

            <label className="block text-sm font-medium text-slate-700">
              Customer Name <span className="text-red-600">*</span>
              <input
                className="input mt-1"
                required
                autoFocus
                placeholder="e.g. Rajesh Patil"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Mobile Number
              <input
                className="input mt-1"
                inputMode="tel"
                placeholder="e.g. 9876543210"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Address <span className="text-xs font-normal text-slate-400">(optional)</span>
              <textarea
                className="input mt-1 min-h-20 py-2"
                placeholder="Customer address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Previous Balance ₹ <span className="text-xs font-normal text-slate-400">(negative for advance)</span>
              <input
                className="input mt-1"
                inputMode="decimal"
                placeholder="0"
                value={form.balance}
                onChange={(e) => setForm({ ...form, balance: e.target.value.replace(/[^\d.-]/g, "") })}
              />
            </label>

            {error && <p className="text-sm text-red-700">{error}</p>}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                className="btn-secondary flex-1"
                onClick={() => setForm(null)}
                disabled={busy}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary flex-1" disabled={busy}>
                {busy ? "Saving…" : form.id ? "Save Changes" : "Add Customer"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
