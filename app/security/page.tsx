"use client";

import { AccountSecurity } from "@/components/AccountSecurity";
import { SecurityAlerts } from "@/components/SecurityAlerts";
import { useAuth } from "@/components/AuthProvider";
import { Icon } from "@/components/Icon";
import { PasswordForm } from "@/components/PasswordControls";
import { TeamEmail } from "@/components/TeamEmail";

export default function SecurityPage(){
  const {profile}=useAuth();
  const owner=profile.role==="owner";
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title flex items-center gap-2 !px-0"><Icon name="shield" className="text-emerald-700"/> Security</h1>
        <span className="text-sm text-slate-600">{profile.name} · {owner?"Owner":"Staff"}</span>
      </div>
      <TeamEmail key={profile.user_id} userId={profile.user_id} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <AccountSecurity key={profile.user_id} staff={!owner} />
        <PasswordForm key={"password-"+profile.user_id} userId={profile.user_id}/>
        <section className="card space-y-2 text-sm">
          <h2 className="font-semibold text-base">Offline receipts</h2>
          <p>New pending bills are encrypted on this device. Only the original operator can sync them. Synced receipts are removed automatically.</p>
          <p className="text-slate-600">Before clearing browser data, reconnect and check that no bills are pending. Sign out on shared devices.</p>
          <button className="btn-secondary" onClick={()=>window.dispatchEvent(new Event("shop-counter"))}>Check pending bills</button>
        </section>
      </div>
      {owner && <SecurityAlerts history />}
    </div>
  );
}
