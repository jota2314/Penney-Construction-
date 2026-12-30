import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { cleanSchema } from "../../src/lib/robot/connector";
import { isScreen, placeOf } from "../../src/lib/robot/own-tools";
import { effectOf, isListed } from "../../src/lib/robot/policy";
import { aloud, asks } from "../../src/lib/robot/aloud";
import { canUseRobot } from "../../src/lib/robot/access";
import { robot } from "../../src/lib/robot/run";
import type { RobotAsk, RobotEvent } from "../../src/lib/robot/types";

const JOB = "11111111-1111-4111-8111-111111111111", DRAFT = "22222222-2222-4222-8222-222222222222";
type Call = { name: string; arguments: Record<string, unknown> };
let calls: Call[] = [], logs: Record<string, unknown>[] = [], url = "";
const free = { type: "object", properties: Object.fromEntries(["authorized", "project_id", "invoice_id", "type", "id", "to", "subject", "body", "draft_id", "query", "milestones", "preview_code", "lines", "estimate_id", "allow_sent"].map((k) => [k, {}])) };
const TOOLS = ["find_project", "delete_record", "send_email", "set_payment_schedule", "send_client_invoice", "brand_new_tool", "mark_triaged", "add_estimate_lines", "record_client_payment"];
const server = createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const { method, params } = JSON.parse(raw);
  let result: unknown = { tools: TOOLS.map((name) => ({ name, description: name, inputSchema: free })) };
  if (method === "tools/call") {
    calls.push(params);
    const text = params.name === "send_client_invoice" ? { preview_code: "NOW", total: 100 } : params.name === "delete_record" ? { preview: true, record: { name: "Old lead" } } : params.name === "record_client_payment" ? { preview: true, amount: 5806.66, job: "Turner" } : { ok: true };
    result = { content: [{ type: "text", text: JSON.stringify(text) }] };
  }
  res.setHeader("content-type", "text/event-stream");
  res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`);
});
before(() => new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => { url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`; ok(); })));
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { calls = []; logs = []; });

const ROWS: Record<string, Record<string, unknown>[]> = {
  projects: [{ id: JOB, project_number: "PC-1", name: "Test job" }],
  email_drafts: [{ id: DRAFT, status: "draft", to_emails: ["a@b.c"], cc_emails: ["r@p.c"], subject: "Hi", body: "The whole message" }],
};
const db = { from: (t: string) => ({
  insert: async (r: Record<string, unknown>) => { logs.push(r); return { error: null }; },
  select: () => ({ in: async (_: string, ids: string[]) => ({ data: (ROWS[t] ?? []).filter((r) => ids.includes(String(r.id))), error: null }), eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: (ROWS[t] ?? []).find((r) => r.id === id) ?? null }) }) }),
}) } as never;

type Turn = { use?: [string, Record<string, unknown>][]; text?: string; stop?: string };
async function talk(ask: RobotAsk, turns: Turn[]) {
  const events: RobotEvent[] = [], sent: unknown[] = [];
  let n = 0;
  const client = { messages: { stream: (p: { messages: unknown }) => {
    sent.push(structuredClone(p.messages));
    const t = turns[n++] ?? { text: "Done." };
    return { on() {}, finalMessage: async () => ({ stop_reason: t.stop ?? (t.use ? "tool_use" : "end_turn"), usage: { input_tokens: 1, output_tokens: 1 }, content: [...(t.text ? [{ type: "text", text: t.text }] : []), ...(t.use ?? []).map(([name, input], i) => ({ type: "tool_use", id: `u${n}${i}`, name, input }))] }) };
  } } } as never;
  await robot(ask, (e) => events.push(e), { client, connector: { url, token: "t" }, db, app: {} as never, who: { id: "me", name: "Me", role: "owner" }, usage: async () => {} });
  const cards = events.flatMap((e) => (e.type === "ask" ? e.cards : []));
  const history = [...ask.messages, ...events.flatMap((e) => (e.type === "push" ? e.messages : []))];
  const ready = events.flatMap((e) => (e.type === "ask" ? e.ready : []));
  return { events, cards, history, ready, sent };
}
const start = (...turns: Turn[]) => talk({ messages: [], said: "do it" }, turns);

test("looking up runs at once", async () => {
  await start({ use: [["find_project", { query: "x" }]] });
  assert.equal(calls.length, 1);
});
test("deleting: only the preview runs, then the tap does it once", async () => {
  const a = await start({ use: [["delete_record", { type: "lead", id: JOB, authorized: true }]] });
  assert.deepEqual(calls.map((c) => c.arguments.authorized), [undefined]);
  assert.match(JSON.stringify(a.cards[0].rows), /Old lead/);
  calls = [];
  await talk({ messages: a.history, answers: { ready: a.ready, yes: [a.cards[0].id] } }, []);
  assert.deepEqual(calls.map((c) => c.arguments.authorized), [true]);
  assert.ok(logs.some((l) => l.kind === "did" && l.tapped === true));
});
test("cancel, or talking on, never runs it", async () => {
  const a = await start({ use: [["record_client_payment", { project_id: JOB, authorized: true }]] });
  assert.match(JSON.stringify(a.cards[0].rows), /\$5,806\.66/);
  assert.match(JSON.stringify(a.cards[0].rows), /PC-1 Test job/);
  calls = [];
  await talk({ messages: a.history, answers: { ready: a.ready, yes: [] } }, []);
  await talk({ messages: a.history, said: "never mind" }, []);
  assert.equal(calls.length, 0);
});
test("email: writing it down is free, sending shows the whole message first", async () => {
  await start({ use: [["send_email", { to: ["a@b.c"], subject: "Hi", body: "x" }]] });
  assert.equal(calls.length, 1);
  calls = [];
  const a = await start({ use: [["send_email", { draft_id: DRAFT }]] });
  assert.equal(calls.length, 0);
  assert.deepEqual(a.cards[0].rows.map((r) => r.value), ["a@b.c", "r@p.c", "Hi", "The whole message"]);
  assert.equal((await start({ use: [["send_email", { draft_id: JOB }]] })).cards.length, 0);
});
test("a first payment schedule saves without authorized, so it is never previewed", async () => {
  const a = await start({ use: [["set_payment_schedule", { project_id: JOB, milestones: [{ name: "Deposit", amount: 100 }] }]] });
  assert.equal(calls.length, 0);
  assert.equal(a.cards.length, 1);
});
test("invoice: an old preview code gets no card", async () => {
  assert.equal((await start({ use: [["send_client_invoice", { preview_code: "OLD", authorized: true }]] })).cards.length, 0);
  assert.equal((await start({ use: [["send_client_invoice", { preview_code: "NOW", authorized: true }]] })).cards.length, 1);
  assert.ok(calls.every((c) => c.arguments.authorized === undefined));
});
test("a tool nobody listed needs a tap; one left out cannot run", async () => {
  assert.equal((await start({ use: [["brand_new_tool", { query: "x" }]] })).cards.length, 1);
  await start({ use: [["mark_triaged", {}]] });
  assert.equal(calls.length, 0);
});
test("cut off halfway: nothing runs", async () => {
  await start({ stop: "max_tokens", use: [["add_estimate_lines", { project_id: JOB }]] });
  assert.equal(calls.length, 0);
});
test("two asks and one yes: only that one runs, and every request has one answer", async () => {
  const a = await start({ use: [["find_project", { query: "x" }], ["delete_record", { type: "a", authorized: true }], ["brand_new_tool", { query: "y" }]] });
  assert.equal(a.cards.length, 2);
  calls = [];
  const b = await talk({ messages: a.history, answers: { ready: a.ready, yes: [a.cards[1].id] } }, []);
  assert.deepEqual(calls.map((c) => c.name), ["brand_new_tool"]);
  const answers = b.history[a.history.length].content as { tool_use_id: string }[];
  assert.equal(new Set(answers.map((r) => r.tool_use_id)).size, 3);
  // Earlier turns go back exactly as they were.
  assert.deepEqual((b.sent[0] as unknown[]).slice(0, a.history.length), a.history);
});
test("prices that are out, and people's records, need a tap", () => {
  assert.equal(effectOf("update_estimate_lines", { estimate_id: JOB }), "do");
  assert.equal(effectOf("update_estimate_lines", { allow_sent: true }), "ask");
  assert.equal(effectOf("save_record", { type: "todo" }), "do");
  assert.equal(effectOf("save_record", { type: "price_book" }), "ask");
  assert.equal(effectOf("update_project", { contract_value: 1 }), "ask");
});
test("screens: the app's own only", () => {
  for (const p of [`/projects/${JOB}?tab=invoices`, `/projects/${JOB}?tab=finances#fin-change-orders`, "/board", `/projects/${JOB}/estimates/${DRAFT}`]) assert.ok(isScreen(p), p);
  for (const p of ["https://x.y", "//x.y", "/api/robot", `/projects/${JOB}?tab=x&u=1`, `/projects/${JOB}?tab=finances#x`, `/projects/${JOB}?tab=files#fin-labor`, "/settings"]) assert.ok(!isScreen(p), p);
  assert.equal(placeOf("create_estimate", { project_id: JOB }, JSON.stringify({ estimate: { id: DRAFT } }))?.href, `/projects/${JOB}/estimates/${DRAFT}`);
  const money = readFileSync("src/components/projects/project-finances-tab.tsx", "utf8");
  for (const [tool, tab] of [["create_change_order", "finances#fin-change-orders"], ["create_client_invoice", "finances#fin-invoices"], ["record_client_payment", "finances#fin-invoices"], ["file_bill", "invoices"], ["draft_sub_change_order", "subs"], ["add_schedule_items", "schedule"]]) {
    const href = placeOf(tool, { project_id: JOB }, "{}")?.href ?? "";
    assert.equal(href, `/projects/${JOB}?tab=${tab}`);
    assert.ok(isScreen(href), href);
  }
  for (const id of ["change-orders", "invoices", "contract", "budget", "labor", "committed"]) assert.ok(money.includes(`id="fin-${id}"`), id);
});
test("read out loud: names not links, short, and the question is always said", () => {
  assert.equal(aloud(`What's it for on [Frechette](/projects/${JOB})?`), "What's it for on Frechette?");
  const long = aloud(`Nine jobs owe us $106,924.67:\n\n${"- [Breen](/projects/x): $24,343.45, sent Dec 15\n".repeat(12)}`);
  assert.ok(long.length < 330 && long.startsWith("Nine jobs owe us $106,924.67") && long.endsWith("The rest is on your screen."), long);
  assert.ok(aloud(`${"This is one sentence about it. ".repeat(20)}Should I send it?`).endsWith("Should I send it?"));
  assert.ok(asks("What is it for? ") && !asks("Is it? Yes."));
});
test("who has it", () => {
  assert.ok(canUseRobot({ email: "JBetancur@penneyconstructioninc.com", role: "precon_manager" }));
  assert.ok(!canUseRobot({ email: "jbetancur@penneyconstructioninc.com", role: "precon_manager", isImpersonating: true }));
  for (const role of ["owner", "office_admin", "project_manager"]) assert.ok(canUseRobot({ email: "someone@penneyconstructioninc.com", role }));
  for (const role of ["field", "", null]) assert.ok(!canUseRobot({ email: "someone@penneyconstructioninc.com", role }));
  assert.ok(!canUseRobot({ email: "jbetancur@penneyconstructioninc.com", role: "field" }));
});
const list = process.argv[2];
test("every connector tool is listed and its schema is one the AI takes", { skip: !list }, () => {
  const tools = JSON.parse(readFileSync(list, "utf8")) as { name: string; inputSchema: unknown }[];
  assert.deepEqual(tools.filter((t) => !isListed(t.name)).map((t) => t.name), []);
  const bad = (n: unknown): boolean => !!n && typeof n === "object" && (Array.isArray((n as { items?: unknown }).items) || Object.values(n).some(bad));
  assert.deepEqual(tools.filter((t) => bad(cleanSchema(t.inputSchema))).map((t) => t.name), []);
});
