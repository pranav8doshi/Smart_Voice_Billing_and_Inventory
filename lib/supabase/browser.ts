"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

// Keep caller cancellation and bound a stalled connection. Writes are never automatically replayed here.
export function boundedFetch(input: RequestInfo | URL, init?: RequestInit, timeout = 45000) {
  const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  // Native signals stay attached to streamed bodies after headers arrive.
  if (typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function") {
    const deadline = AbortSignal.timeout(timeout);
    return fetch(input,{...init,signal:upstream ? AbortSignal.any([upstream,deadline]) : deadline});
  }
  // Older mobile browsers lack signal composition. Bound the listener lifetime too.
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort,timeout);
  controller.signal.addEventListener("abort",()=>{
    clearTimeout(timer);
    upstream?.removeEventListener("abort",abort);
  },{once:true});
  if(upstream?.aborted) abort();
  else upstream?.addEventListener("abort",abort,{once:true});
  return fetch(input,{...init,signal:controller.signal});
}

/** Browser Supabase client (anon key, user session in localStorage; RLS enforces access). */
export function supabaseBrowser(): SupabaseClient {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Publishable key (sb_publishable_…); legacy anon key still accepted until Supabase retires it.
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    client = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl:false },
      global: {fetch: (input,init)=>boundedFetch(input,init,90000)} });
  }
  return client;
}

// Only the PKCE verifier crosses tabs. Neither recovery nor password confirmation
// may replace the shop login, even if a different operator is already signed in.
export function passwordClient(recovery:boolean|"link") {
  const legacy=recovery===true;
  const memory=new Map<string,string>();
  const storage={
    getItem:(k:string)=>k.endsWith("-code-verifier")?localStorage.getItem(k):memory.get(k)??null,
    setItem:(k:string,v:string)=>{
      if(k.endsWith("-code-verifier"))localStorage.setItem(k,v);
      else memory.set(k,v);
    },
    removeItem:(k:string)=>{
      if(k.endsWith("-code-verifier"))localStorage.removeItem(k);
      else memory.delete(k);
    },
  };
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
    {auth:{flowType:legacy?"pkce":"implicit",storageKey:legacy?"shop-recovery":recovery?"shop-link":"shop-confirm",storage,
      persistSession:legacy,autoRefreshToken:false,detectSessionInUrl:false},
      global:{fetch:boundedFetch}});
}

/** fetch() to our API routes with the user's access token attached. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabaseBrowser().auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session) headers.set("Authorization", `Bearer ${data.session.access_token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const longRunning = path.endsWith("/process") || path.endsWith("/scan");
  return boundedFetch(path, { ...init, headers }, longRunning ? 135000 : 45000);
}
