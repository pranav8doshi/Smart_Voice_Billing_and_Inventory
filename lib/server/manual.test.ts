import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/sessions/[id]/manual/route";
import { getSession, transition } from "./sessions";

vi.mock("server-only", () => ({}));
vi.mock("./supabase", async importOriginal => ({
  ...await importOriginal<typeof import("./supabase")>(),
  requireCaller: async () => ({ id: "staff", role: "staff" }),
}));
vi.mock("./sessions", () => ({ getSession: vi.fn(), transition: vi.fn() }));

it.each(["failed", "review", "submitted", "discarded", "processing", "uploaded"])(
  "prepares manual checkout safely from %s", async status => {
    vi.clearAllMocks();
    vi.mocked(getSession).mockResolvedValue({ status, staff_id: "staff", audio_path: null, audio_mime: null });
    const res = await POST(new Request("https://example.test", { method: "POST" }), {
      params: Promise.resolve({ id: "recording" }),
    });
    expect(res.status).toBe(["failed", "review"].includes(status) ? 200 : 409);
    if (status === "failed") {
      expect(transition).toHaveBeenCalledWith("recording", ["failed"], { status: "review", error: null });
    } else {
      expect(transition).not.toHaveBeenCalled();
    }
  },
);
