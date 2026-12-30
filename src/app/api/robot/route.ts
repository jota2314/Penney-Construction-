import { NextResponse } from "next/server";
import { z } from "zod";
import { getAnthropicClient } from "@/lib/ai/claude";
import { appActions } from "@/lib/robot/app-actions";
import { robotRequest } from "@/lib/robot/request";
import { UPLOAD_PATH } from "@/lib/robot/own-tools";
import { robot } from "@/lib/robot/run";
import type { RobotAsk, RobotEvent } from "@/lib/robot/types";

export const maxDuration = 300;
const PER_DAY = 200;

const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.union([z.string(), z.array(z.record(z.string(), z.unknown()))]) })).max(400),
  said: z.string().max(4000).optional(),
  seen: z.object({
    page: z.string().max(500), title: z.string().max(200),
    marks: z.array(z.object({ name: z.string().max(200), text: z.string().max(1500), links: z.array(z.string().max(300)).max(8) })).max(12),
  }).optional(),
  files: z.array(z.object({ name: z.string().max(255), path: z.string().regex(UPLOAD_PATH), picture: z.string().max(900_000).optional() })).max(5).optional(),
  aloud: z.boolean().optional(),
  answers: z.object({ ready: z.array(z.object({ type: z.literal("tool_result"), tool_use_id: z.string() }).loose()).max(60), yes: z.array(z.string()).max(60) }).optional(),
});

export async function POST(request: Request) {
  const who = await robotRequest(request);
  if ("no" in who) return who.no;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const { count } = await who.db.from("robot_log").select("id", { count: "exact", head: true }).eq("user_id", who.who.id).eq("kind", "said").gte("at", new Date(Date.now() - 86_400_000).toISOString());
  const over = (count ?? 0) >= PER_DAY;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: RobotEvent) => { try { controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`)); } catch { /* they left */ } };
      if (over) emit({ type: "error", text: "That's the limit for today. It opens again tomorrow." });
      else {
        const client = await getAnthropicClient(who.db).catch(() => null);
        if (!client) emit({ type: "error", text: "The assistant is not switched on here." });
        else await robot(body.data as unknown as RobotAsk, emit, { client, connector: who.connector, db: who.db, app: appActions(who.who.id), who: who.who, signal: request.signal });
      }
      try { controller.close(); } catch { /* already closed */ }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
