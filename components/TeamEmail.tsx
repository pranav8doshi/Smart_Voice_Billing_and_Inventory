import { useEffect, useState } from "react";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";

type Suggestion = { from: string; to: string; expires: number };

export async function requestLoginEmail(userId: string, from: string, email: string) {
  const auth = supabaseBrowser().auth;
  const { data } = await auth.getUser();
  if (data.user?.id !== userId || data.user.email !== from) return "Account changed. Refresh and try again.";
  const { error } = await auth.updateUser({ email }, { emailRedirectTo: window.location.origin + "/security" });
  if (error?.status === 429) return "Email sending limit reached. Check both inboxes before trying again later.";
  return error ? "Could not start the change. Check the address and try again." : null;
}

export function TeamEmail({ userId }: { userId: string }) {
  const [request, setRequest] = useState<Suggestion>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabaseBrowser().auth.getUser();
      if (error) throw error;
      const pending = data.user?.app_metadata?.team_email_request;
      if (active && data.user?.id === userId && pending?.expires > Date.now() &&
          pending.from === data.user.email && typeof pending.to === "string") setRequest(pending);
    }
    load().catch(() => { if (active) setMessage("Could not check email requests. Refresh to try again."); });
    return () => { active = false; };
  }, [userId]);

  async function respond(approve: boolean) {
    if (!request || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch("/api/users/email-request", {
        method: "POST", body: JSON.stringify({ expires: request.expires, email: request.to }),
      });
      if (!res.ok) return setMessage("Could not verify the request. Refresh Security.");
      setRequest(undefined);
      if (!approve) return setMessage("Email change declined.");
      const issue = await requestLoginEmail(userId, request.from, request.to);
      setMessage(issue ? issue + " Ask an owner for a new request." : "Check both inboxes for email confirmation links.");
    } catch {
      setMessage("Could not confirm the result. Refresh Security and check both inboxes.");
    } finally { setBusy(false); }
  }

  if (!request && !message && !busy) return null;
  return <section className="card space-y-3 text-sm">
    <h2 className="font-semibold">Email change request</h2>
    {request && <>
      <p className="break-words">An owner requested changing your login from <b>{request.from}</b> to <b>{request.to}</b>.</p>
      <p>Approve only if you control the new inbox. It will receive your password reset links.</p>
      <div className="flex gap-2">
        <button className="btn-secondary" disabled={busy} onClick={() => respond(false)}>Decline</button>
        <button className="btn-primary" disabled={busy} onClick={() => respond(true)}>Send confirmation links</button>
      </div>
    </>}
    <p role="status">{busy ? "Checking request…" : message}</p>
  </section>;
}
