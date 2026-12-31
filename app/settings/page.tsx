"use client";
import { PASSWORD_HINT, passwordError } from "@/lib/validation";
import { dateTime, formatDate } from "@/lib/format";
import { EditUser } from "@/components/EditUser";
import { useEffect, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch } from "@/lib/supabase/browser";

type User = { user_id: string; name: string; role: "owner" | "staff"; disabled: boolean; email: string; last_sign_in_at: string | null };
type RoleChange = { who: string; by: string; from: string; to: string; at: string };

const uncertainSave = "Could not confirm the change. Check your connection and refresh the team list before trying again.";

async function saveTeamChange(path: string, method: string, body: object) {
  const res = await apiFetch(path, { method, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const result = await res.json();
  if (!res.ok) return result.error || uncertainSave;
  return result.ok === true || result.id ? null : uncertainSave;
}

export default function SettingsPage() {
  return (
    <OwnerOnly>
      <div className="space-y-4 px-4 pb-6">
        <h1 className="page-title !px-0">Manage Team</h1>
        <Users />
      </div>
    </OwnerOnly>
  );
}

function Users() {
  const me = useAuth().profile.user_id;
  const [users, setUsers] = useState<User[] | null>(null);
  const [history, setHistory] = useState<RoleChange[]>([]);
  const [form, setForm] = useState({ name: "", email: "", password: "", currentPassword: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch("/api/users", { signal: AbortSignal.timeout(30000) })
      .then(async (res) => {
        if (!res.ok) throw new Error("Team unavailable");
        return res.json();
      })
      .then((body) => {
        if (!alive) return;
        if (!Array.isArray(body.users)) throw new Error("Invalid team list");
        setLoadFailed(false);
        setUsers(body.users);
        setHistory(body.history ?? []);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [reload]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!form.name.trim()) return setMsg({ ok: false, text: "Enter the staff name." });
    const issue = passwordError(form.password);
    if (issue) return setMsg({ ok: false, text: issue });
    setBusy(true);
    setMsg(null);
    setForm({ ...form, password: "", currentPassword: "" });
    try {
      const error = await saveTeamChange("/api/users", "POST", form);
      if (error) return setMsg({ ok: false, text: error });
    } catch {
      return setMsg({ ok: false, text: uncertainSave });
    } finally {
      setBusy(false);
    }
    setMsg({ ok: true, text: `Staff login ready for ${form.email}. They can log in now.` });
    setForm({ name: "", email: "", password: "", currentPassword: "" });
    setReload((n) => n + 1);
  }

  const owners = (users ?? []).filter((u) => u.role === "owner" && !u.disabled).length;

  return (
    <>
      <section className="card space-y-3">
        <h2 className="font-semibold">Shop logins</h2>
        <p className="text-xs text-slate-500">
          <b>Owners</b> can do everything. <b>Staff</b> record and make bills and can see available stock, but cannot
          change prices or stock, or see the Dashboard.
        </p>
        {loadFailed ? <div role="alert" className="text-sm text-red-700">
          Could not load the team. Check your connection.{" "}
          <button className="underline" onClick={() => { setUsers(null); setLoadFailed(false); setReload(n => n + 1); }}>Retry</button>
        </div> : !users ? <p className="text-sm text-slate-500">Loading…</p> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {users.map((u) => (
              <li key={u.user_id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className={`block font-medium ${u.disabled ? "text-slate-400 line-through" : ""}`}>
                    {u.name}{u.user_id === me && <span className="ml-1 text-xs font-normal text-slate-500">(you)</span>}
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${u.role === "owner" ? "bg-emerald-100 text-emerald-800" : u.disabled ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700"}`}>
                      {u.role === "owner" ? "owner" : u.disabled ? "disabled" : "staff"}
                    </span>
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {u.email}
                    {u.last_sign_in_at ? ` · last login ${formatDate(u.last_sign_in_at)}` : " · never logged in"}
                  </span>
                </span>
                <button className="btn-secondary !min-h-10 shrink-0 !px-3 text-sm" onClick={() => setEditing(u)}>Edit</button>
              </li>
            ))}
          </ul>
        )}
        {msg && <p role="status" className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
        <form onSubmit={add} className="space-y-2 border-t border-slate-100 pt-3">
          <h3 className="text-sm font-semibold">Add staff</h3>
          <input className="input" placeholder="Name" maxLength={60} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" type="email" placeholder="Login email" maxLength={254} required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <input className="input" type="password" autoComplete="new-password" placeholder="New password" required minLength={15} aria-describedby="password-help" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <input className="input" type="password" autoComplete="current-password" placeholder="Your owner password to confirm" required value={form.currentPassword} onChange={e => setForm({ ...form, currentPassword: e.target.value })} />
          <p id="password-help" className="text-xs text-slate-600">{PASSWORD_HINT}</p>
          <button className="btn-primary w-full" disabled={busy}>{busy ? "Creating…" : "Add staff"}</button>
          <p className="text-xs text-slate-500">To add another owner: add them as staff first, then Edit → Make owner.</p>
        </form>
      </section>

      {history.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold">Owner changes</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {history.map((h, i) => (
              <li key={i} className="py-2">
                <b>{h.who}</b> {h.to === "owner" ? "was made owner" : "was changed to staff"} by {h.by}
                <span className="block text-xs text-slate-500">{dateTime(h.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && (
        <EditUser user={editing} isMe={editing.user_id === me} isLastOwner={editing.role === "owner" && owners <= 1}
          onClose={() => setEditing(null)}
          onSaved={(text) => { setEditing(null); setMsg({ ok: true, text }); setReload((n) => n + 1); }} />
      )}
    </>
  );
}
