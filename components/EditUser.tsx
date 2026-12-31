import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PASSWORD_HINT, passwordError } from "@/lib/validation";
import { apiFetch } from "@/lib/supabase/browser";
import { requestLoginEmail } from "./TeamEmail";
import { Icon } from "./Icon";
import { PasswordField } from "./PasswordControls";

type Member = { user_id: string; name: string; email: string; role: "owner" | "staff"; disabled: boolean };
type Action = "name" | "email" | "password" | "role" | "login";

export function EditUser({ user, isMe, isLastOwner, onClose, onSaved }: {
  user: Member; isMe: boolean; isLastOwner: boolean; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [proof, setProof] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [value, setValue] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const owner = user.role === "owner";
  const labels = {
    name: "Change name", email: "Change email ID", password: "Reset staff password",
    role: owner ? "Remove owner rights" : "Make owner",
    login: user.disabled ? "Enable login" : "Disable login",
  };
  const next = action === "email" ? value.trim().toLowerCase() : value.trim();
  const role = owner ? "staff" : "owner";
  const warning = action === "role" && owner || action === "login" && !user.disabled;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!proof) return;
    const timeout = window.setTimeout(() => {
      setProof("");
      setAction(null);
      setReview(false);
      setValue("");
      setError("Verification expired. Verify your password again.");
    }, 300_000);
    return () => clearTimeout(timeout);
  }, [proof]);
  function select(choice: Action | null) {
    setAction(choice);
    setValue(choice === "name" ? user.name : choice === "email" ? user.email : "");
    setError("");
    setReview(false);
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (proof && action && !review) {
      if (action === "name" && (!next || next === user.name)) return setError("Enter a different name.");
      if (action === "email" && (!next || next === user.email.toLowerCase())) return setError("Enter a different email address.");
      if (action === "password") {
        const issue = passwordError(value);
        if (issue) return setError(issue);
      }
      setReview(true);
      return;
    }
    setBusy(true);
    try {
      if (!proof) {
        const currentPassword = value;
        setValue("");
        const res = await apiFetch("/api/users/verify", { method: "POST",
          body: JSON.stringify({ user_id: user.user_id, currentPassword }) });
        const data = await res.json();
        if (!res.ok || !data.proof) return setError(data.error || "Could not verify your password.");
        setProof(data.proof);
        return;
      }
      if (!action || !review) return;
      const changes = { name: { name: next }, email: { email: next }, password: { password: value },
        role: { role }, login: { disabled: !user.disabled } };
      const res = await apiFetch(action === "role" ? "/api/users/role" : "/api/users", {
        method: action === "role" ? "POST" : "PATCH",
        body: JSON.stringify({ user_id: user.user_id, proof, ...changes[action] }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (res.status === 403) { setProof(""); select(null); }
        return setError(data.error || "Could not save changes.");
      }
      if (action === "email" && isMe) {
        const issue = await requestLoginEmail(user.user_id, user.email, next);
        if (issue) return setError(issue);
        return onSaved("Check your current and new inboxes for email confirmation links.");
      }
      onSaved(action === "email" ? "Ask " + user.name + " to open Security within 24 hours and approve the email change."
        : action === "role" ? user.name + " is now " + role + "." : "Saved changes for " + user.name + ".");
      if (isMe && (action === "role" || action === "name")) window.location.reload();
    } catch {
      setError(proof ? "Could not confirm the change. Check the account before retrying." : "Could not verify. Check your connection.");
    } finally { setBusy(false); }
  }

  function tile(key: Action, icon: "edit" | "shield" | "crown" | "mail" | "lock", disabled = false) {
    const ownPassword = key === "password" && isMe;
    const style = "flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left text-sm font-semibold hover:bg-emerald-50 disabled:opacity-50";
    const content = <>
      <Icon name={icon} className="text-emerald-700" size={20} />
      <span className="flex-1">{ownPassword ? "Change password" : labels[key]}</span><span aria-hidden="true">›</span>
    </>;
    return ownPassword
      ? <Link className={style} href="/security#password" onClick={onClose}>{content}</Link>
      : <button className={style} type="button" disabled={disabled} onClick={() => select(key)}>{content}</button>;
  }

  return <dialog ref={dialog} aria-labelledby="edit-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/40">
    <form onSubmit={submit} className="space-y-5">
      {proof ? <header>
        <h2 id="edit-title" className="text-xl font-bold">Edit details</h2>
        <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2">
          <p className="break-words font-semibold">{user.name}{isMe && " (you)"}</p>
          <p className="break-all text-sm text-slate-600">{owner ? "Owner" : "Staff"} · {user.email}</p>
        </div>
      </header> : <header className="flex items-start gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700">
          <Icon name="shield" size={23} />
        </span>
        <div className="min-w-0">
          <h2 id="edit-title" className="text-lg font-semibold leading-6">Verify your identity</h2>
          <p className="mt-1 break-words text-sm leading-5 text-slate-600">
            Enter your password to edit {isMe ? "your account" : <><bdi className="font-medium text-slate-900">{user.name}</bdi>’s account</>}.
          </p>
        </div>
      </header>}
      {!proof ? <div className="text-sm">
        <PasswordField key={busy ? "checking" : "verify"} label="Password" current
          value={value} onChange={setValue} busy={busy} />
      </div> : !action ? <div className="space-y-2">
        {tile("name", "edit")}
        {tile("email", "mail")}
        {tile("role", "crown", isLastOwner || user.disabled)}
        {isLastOwner && <p className="text-xs text-slate-600">Make another owner first. The shop needs at least one owner.</p>}
        {!owner && tile("login", "shield")}
        {(isMe || !owner) && tile("password", "lock")}
      </div> : <section className="space-y-2 text-sm">
        <h3 className="font-semibold">{review ? "Confirm changes" : labels[action]}</h3>
        {review && <p className="break-words">{labels[action]}{(action === "name" || action === "email") && <> to <b>{next}</b></>}?</p>}
        {!review && (action === "name" || action === "email" || action === "password") &&
          <label className="block">{action === "name" ? "New name" : action === "email" ? "New email ID" : "New staff password"}
            <input key={action} required className="input mt-1" maxLength={action === "name" ? 60 : action === "email" ? 254 : 256}
              type={action === "name" ? "text" : action} autoComplete={action === "password" ? "new-password" : "off"}
              value={value} onChange={e => setValue(e.target.value)} />
          </label>}
        {action === "password" && !review && <p>{PASSWORD_HINT}</p>}
        {action === "email" && <p>{isMe ? "Check both inboxes for confirmation links." :
          "They must approve this request in Security within 24 hours and confirm by email. Their login stays unchanged until then."}</p>}
        {action === "role" && <p>{owner ? "This account will become staff and lose access to owner tools." :
          "This account will be able to manage logins, change prices and view the dashboard."} The user must sign in again on all devices.</p>}
        {action === "login" && <p>{user.disabled ? "This account can sign in again." : "This account will lose access. Past bills stay in history."}</p>}
      </section>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-secondary flex-1" disabled={busy}
          onClick={() => { if (review) { setReview(false); setError(""); } else if (action) select(null); else onClose(); }}>
          {action ? "Back" : "Cancel"}
        </button>
        {(!proof || action) && <button type="submit" disabled={busy} className={(review && warning ? "btn-danger" : "btn-primary") + " flex-1"}>
          {busy ? (proof ? "Saving…" : "Verifying…") : !proof ? "Verify" : review ? "Confirm" : "Save"}
        </button>}
      </div>
    </form>
  </dialog>;
}
