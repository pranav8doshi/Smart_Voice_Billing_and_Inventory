import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./supabase";

// A short-lived proof for this access token and team member only. Never retain the password.
function signature(req: Request, actor: string, target: string, expires: number) {
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bearer = req.headers.get("authorization");
  if (!key || !bearer) throw new HttpError(403, "Verify your password again.");
  return createHmac("sha256", key)
    .update(JSON.stringify(["team-edit-v1", actor, target, bearer, expires])).digest("base64url");
}

export function issueEditProof(req: Request, actor: string, target: string) {
  const expires = Date.now() + 300_000;
  return expires + "." + signature(req, actor, target, expires);
}

export function requireEditProof(req: Request, actor: string, target: string, proof: string) {
  const expires = Number(proof.split(".")[0]);
  const expected = Buffer.from(expires + "." + signature(req, actor, target, expires));
  const received = Buffer.from(proof);
  if (!Number.isSafeInteger(expires) || expires <= Date.now() || expected.length !== received.length ||
      !timingSafeEqual(expected, received)) {
    throw new HttpError(403, "Verification expired. Verify your password again.");
  }
}
