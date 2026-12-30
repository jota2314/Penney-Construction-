import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth/get-user";
import { createClient } from "@/lib/supabase/server";
import { canUseRobot } from "./access";
import { connectorUrl, type Connector } from "./connector";

/** Who is asking, checked the same way for every robot route. A response back means no. */
export async function robotRequest(request: Request) {
  const no = (error: string, status: number) => ({ no: NextResponse.json({ error }, { status }) });
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return no("Not allowed", 403);
  const user = await getUser();
  if (!user) return no("Sign in first", 401);
  const me = user.realProfile;
  if (!canUseRobot({ email: user.email || me?.email, role: me?.role, isImpersonating: user.isImpersonating })) return no("Not allowed", 403);
  const db = await createClient();
  const { data } = await db.auth.getSession();
  if (!data.session) return no("Sign in first", 401);
  const connector: Connector = { url: connectorUrl(), token: data.session.access_token };
  return { db, connector, who: { id: user.id, name: me?.full_name ?? user.email, role: String(me?.role ?? ""), email: user.email || undefined } };
}
