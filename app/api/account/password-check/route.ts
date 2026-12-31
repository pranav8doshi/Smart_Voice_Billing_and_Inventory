import { z } from "zod";
import { handle, HttpError, readBody, supabaseAdmin } from "@/lib/server/supabase";
import { passwordError } from "@/lib/validation";
import { screenPassword } from "@/lib/passwordScreen";

// Screening only. Never change a password with admin privileges here.
// A recovery session can precede initial owner enrollment.
export async function POST(req:Request) {
  return handle(async()=>{
    const token=req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if(!token)throw new HttpError(401,"Sign in again or request a new link.");
    const {data,error}=await supabaseAdmin().auth.getUser(token);
    if(error||!data.user)throw new HttpError(401,"Sign in again or request a new link.");
    const {password}=await readBody(req,z.object({password:z.string().max(256)}).strict());
    const issue=passwordError(password) || await screenPassword(password);
    if(issue)throw new HttpError(400,issue);
    return Response.json({ok:true});
  });
}
