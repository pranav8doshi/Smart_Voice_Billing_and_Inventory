"use client";
import { PASSWORD_HINT, passwordError } from "@/lib/validation";
import { dateTime, formatDate } from "@/lib/format";
import { Icon } from "@/components/Icon";
import { useEffect, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import Link from "next/link";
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
        <div className="flex items-center justify-between gap-2">
          <h1 className="page-title !px-0">Manage Team</h1>
          <Link href="/security" className="btn-secondary">Security</Link>
        </div>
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

function EditUser({ user, isMe, isLastOwner, onClose, onSaved }: {
  user: User; isMe: boolean; isLastOwner: boolean; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [password, setPassword] = useState("");
  const [confirmRole, setConfirmRole] = useState<null | "owner" | "staff">(null);
  const [myPassword, setMyPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(path: string, method: string, body: Record<string, unknown>, doneText: string) {
    setErr(null);
    setBusy(true);
    if (!myPassword) { setBusy(false); setErr("Enter your own password to confirm."); return false; }
    setMyPassword("");
    setPassword("");
    const confirmation = path === "/api/users/role" ? {} : { currentPassword: myPassword };
    try {
      const error = await saveTeamChange(path, method, { user_id: user.user_id, ...confirmation, ...body });
      if (error) {
        setErr(error);
        return false;
      }
    } catch {
      setErr(uncertainSave);
      return false;
    } finally {
      setBusy(false);
    }
    onSaved(doneText);
    return true;
  }

  function save() {
    const body: Record<string, unknown> = {};
    if (!name.trim()) return setErr("Enter a name.");
    if (name.trim() !== user.name) body.name = name.trim();
    if (user.role === "staff" && password) {
      const issue = passwordError(password);
      if (issue) return setErr(issue);
      body.password = password;
    }
    if (Object.keys(body).length === 0) return onClose();
    call("/api/users", "PATCH", body, `Saved changes for ${name.trim() || user.name}.`);
  }

  function changeRole() {
    if (!confirmRole) return;
    if (!myPassword) return setErr("Enter your own password to confirm.");
    call("/api/users/role", "POST", { role: confirmRole, password: myPassword },
      confirmRole === "owner" ? `${user.name} is now an owner.` : `${user.name} is now staff.`)
      .then((ok) => { if (ok && isMe) window.location.reload(); }); // you just became staff → reload into staff view
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-black/40 lg:items-center lg:justify-center" onClick={onClose}>
      <div className="max-h-[92dvh] w-full space-y-3 overflow-y-auto rounded-t-3xl bg-white lg:max-w-2xl lg:rounded-3xl p-5 pb-8" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold">Edit {user.role} · {user.email}</h2>
        <label className="block text-sm">Name
          <input className="input mt-1" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {isMe && <Link href="/security#password" onClick={onClose} className="inline-flex min-h-12 items-center text-sm font-semibold text-emerald-800 underline underline-offset-4">Change your password in Security</Link>}
        {user.role === "staff" && <label className="block text-sm">New password (leave empty to keep)
          <input className="input mt-1" type="password" autoComplete="new-password" minLength={15} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" />
          <span className="text-xs text-slate-600">{PASSWORD_HINT}</span>
        </label>}
        <label className="block text-sm">Your current password to confirm changes
          <input className="input mt-1" type="password" autoComplete="current-password"
            value={myPassword} onChange={e => setMyPassword(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <button className="btn-secondary flex-1" onClick={onClose}>Cancel</button>
          <button className="btn-primary flex-1" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>

        {/* Role: make owner / remove owner rights (password-confirmed) */}
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {confirmRole ? (
            <div className="space-y-2 rounded-xl bg-amber-50 p-3">
              <p className="text-sm">
                {confirmRole === "owner"
                  ? <>Make <b>{user.name}</b> an <b>owner</b>? They will be able to change prices and stock, see the Dashboard and manage logins. You stay an owner.</>
                  : <>Remove owner rights from <b>{user.name}</b>{isMe ? " (yourself)" : ""}? They become staff.</>}
                {" "}This account must sign in again on all devices after the change.
              </p>
              <div className="flex gap-2">
                <button className="btn-secondary flex-1" onClick={() => { setConfirmRole(null); setMyPassword(""); setErr(null); }}>Back</button>
                <button className={`${confirmRole === "owner" ? "btn-primary" : "btn-danger"} flex-1`} onClick={changeRole} disabled={busy}>
                  {busy ? "Saving…" : "Confirm"}
                </button>
              </div>
            </div>
          ) : user.role === "staff" ? (
            <button className="btn-secondary w-full" disabled={busy || user.disabled} onClick={() => setConfirmRole("owner")}>
              <Icon name="crown" size={18} /> Make owner
            </button>
          ) : (
            <>
              <button className="btn-secondary w-full" disabled={busy || isLastOwner} onClick={() => setConfirmRole("staff")}>
                Remove owner rights (make staff)
              </button>
              {isLastOwner && <p className="text-xs text-slate-500">This is the only owner. Make someone else owner first.</p>}
            </>
          )}
        </div>

        {/* Disable / enable: staff only */}
        {user.role === "staff" && !confirmRole && (
          user.disabled ? (
            <button className="btn-secondary w-full" disabled={busy}
              onClick={() => call("/api/users", "PATCH", { disabled: false }, `${user.name} can log in again.`)}>
              Enable login
            </button>
          ) : (
            <button className="btn-danger w-full" disabled={busy}
              onClick={() => window.confirm(`Disable ${user.name}? They will not be able to log in or make bills.`)
                && call("/api/users", "PATCH", { disabled: true }, `${user.name} is disabled.`)}>
              Disable login
            </button>
          )
        )}
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        {user.role === "staff" && <p className="text-xs text-slate-500">Disabled staff keep their past bills in history.</p>}
      </div>
    </div>
  );
}
