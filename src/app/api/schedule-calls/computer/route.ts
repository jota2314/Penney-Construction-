import { after, NextResponse } from "next/server";
import { computerCallBack, studyCall } from "@/lib/calls/orders";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/** Jorge's computer says it finished something. The id only points at the record: what is said, who is called and whether at all is read from our own database. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; study?: unknown } | null, id = body?.study ?? body?.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  after(async () => {
    try { console.log("[calls] computer", await (body?.study ? studyCall : computerCallBack)(createAdminClient(), id)); }
    catch (e) { console.error("[calls] computer call back failed", e instanceof Error ? e.message.slice(0, 200) : "unknown"); }
  });
  return NextResponse.json({ ok: true });
}
