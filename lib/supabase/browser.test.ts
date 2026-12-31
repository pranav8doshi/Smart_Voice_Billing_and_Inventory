import { afterEach, expect, it, vi } from "vitest";
import { boundedFetch, passwordClient } from "./browser";

afterEach(() => {vi.unstubAllGlobals();vi.unstubAllEnvs();});

it("requests a cross-device email link without storing a browser verifier",async()=>{
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY","fixture");
  const request=vi.fn(async (_url:string, init:RequestInit)=>{
    expect(JSON.parse(String(init.body)).code_challenge).toBeNull();
    return Response.json({});
  });
  vi.stubGlobal("fetch",request);
  const result=await passwordClient("link").auth.resetPasswordForEmail("fixture@example.test");
  expect(result.error).toBeNull();
  expect(request).toHaveBeenCalledWith(expect.stringContaining("/recover"),expect.anything());
});

it("uses real SDK PKCE recovery across tabs without persisting the recovery session",async()=>{
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY","fixture");
  const store=new Map<string,string>();
  vi.stubGlobal("localStorage",{
    getItem:(key:string)=>store.get(key)??null,
    setItem:(key:string,value:string)=>store.set(key,value),
    removeItem:(key:string)=>store.delete(key),
  });
  const request=vi.fn(async (url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(url.includes("/recover")){
      expect(body.code_challenge_method).toBe("s256");
      return Response.json({});
    }
    expect(url).toContain("grant_type=pkce");
    expect(body.code_verifier).toBeTruthy();
    return Response.json({access_token:"test-access",refresh_token:"test-refresh",expires_in:3600,user:{id:"test"}});
  });
  vi.stubGlobal("fetch",request);
  const start=passwordClient(true);
  expect((await start.auth.resetPasswordForEmail("fixture@example.test",{redirectTo:"https://example.test/"})).error).toBeNull();
  expect(store.size).toBeGreaterThan(0);
  const finish=passwordClient(true);
  const result=await finish.auth.exchangeCodeForSession("sample");
  expect(result.data).toMatchObject({redirectType:"recovery",session:{user:{id:"test"}}});
  expect((await finish.auth.getSession()).data.session?.user.id).toBe("test");
  expect((await start.auth.getSession()).data.session).toBeNull();
  expect([...store.values()].join("")).not.toContain("test-refresh");
});

it.each(["timeout", "caller"])("keeps %s cancellation after headers without replaying writes", async kind => {
  const request = vi.fn((_url: string, init: RequestInit) => Promise.resolve(new Response(
    new ReadableStream({
      start(stream) {
        const signal = init.signal!;
        signal.addEventListener("abort", () => stream.error(signal.reason), { once: true });
      },
    })
  )));
  vi.stubGlobal("fetch", request);
  const caller = new AbortController();
  const response = await boundedFetch("/test", { method: "POST", signal: caller.signal }, kind === "caller" ? 5000 : 25);
  const result = response.text();
  if (kind === "caller") caller.abort();
  await expect(result).rejects.toMatchObject({ name: kind === "caller" ? "AbortError" : "TimeoutError" });
  expect(request).toHaveBeenCalledTimes(1);
});
