import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callTool, failed, type Connector, type Result } from "./connector";

/** Two things only the assistant inside the app can do: move the screen, and file something the person just added. */
export const OPEN_SCREEN = "open_screen";
export const SAVE_FILE = "save_file_to_job";

const ID = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const LISTS = "command-center|command-center/emails|command-center/inquiries|command-center/todos|command-center/my-time|board|week|schedule|projects|estimates|proposals|bids|crm/leads|customers|subcontractors|vendors|finances|payments|invoices|money|overhead|warehouse|warehouse/orders|warehouse/run|walkthroughs|meetings|design|cost-book|team|guides|marketing";
/** Parts of a job's Money tab it can scroll to: the ids in project-finances-tab.tsx. */
const MONEY = "#fin-(?:change-orders|invoices|contract|budget|labor|committed)";
/** The app's own screens and nothing else. */
const SCREEN = new RegExp(`^/(?:projects/${ID}(?:\\?tab=(?:overview|schedule|finances(?:${MONEY})?|emails|subs|invoices|files|portal|punch-list)|/estimates/${ID}|/estimates/drawings/takeoff|/contract|/budget)?|(?:command-center/inquiries|crm/leads|warehouse/orders|walkthroughs|design)/${ID}|${LISTS})$`, "i");
export const isScreen = (path: unknown): path is string => typeof path === "string" && SCREEN.test(path);

const CATEGORIES = ["construction_drawings", "specs", "pricing", "contracts", "permits", "photos", "invoices", "estimates", "other"];
export const OWN_TOOLS: Anthropic.Tool[] = [
  {
    name: OPEN_SCREEN,
    description: `Open a screen of the app for the person. A job: /projects/PROJECT_ID, or one part of it with ?tab=schedule, finances (money), emails, subs (quotes and work orders), invoices (vendor and sub bills), files, portal (client page and selections) or punch-list. Go right to a part of the money with ?tab=finances#fin-change-orders, #fin-invoices (client invoices and payments), #fin-contract, #fin-budget, #fin-labor or #fin-committed. An estimate: /projects/PROJECT_ID/estimates/ESTIMATE_ID. A takeoff: /projects/PROJECT_ID/estimates/drawings/takeoff. A lead: /crm/leads/ID. A website inquiry: /command-center/inquiries/ID. Lists: ${LISTS.split("|").map((l) => `/${l}`).join(", ")} (/board is the job schedule board). Use it as soon as you know what they are talking about, before you ask or answer, and whenever they ask to open, show or go to something. What you make or change opens by itself.`,
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
  },
  {
    name: SAVE_FILE,
    description: "Save a file the person just added to this talk into a job's Files. path is the one given with the file. Up to 3 MB. For a vendor or sub bill use preview_bill with upload_path instead.",
    input_schema: { type: "object", properties: { path: { type: "string" }, project_id: { type: "string" }, filename: { type: "string" }, category: { type: "string", enum: CATEGORIES }, description: { type: "string" } }, required: ["path", "project_id", "filename", "category"], additionalProperties: false },
  },
];
export const UPLOAD_PATH = /^uploads\/adhoc\/\d+_[0-9a-f]{12}_[A-Za-z0-9._-]{1,200}$/;

export async function runOwn(name: string, args: Record<string, unknown>, c: Connector, db: SupabaseClient): Promise<Result> {
  if (name === OPEN_SCREEN) return isScreen(args.path) ? { ok: true, text: "", content: "It is open on their screen now." } : failed("That is not a screen of the app.");
  if (!UPLOAD_PATH.test(String(args.path))) return failed("That is not a file from this talk.");
  const { data, error } = await db.storage.from("email-attachments").download(String(args.path));
  if (error || !data) return failed("The added file could not be opened.");
  if (data.size > 3_000_000) return failed("That file is over 3 MB. Add it on the job's Files tab instead.");
  const { path: _path, ...rest } = args;
  return callTool(c, "attach_to_project", { ...rest, content_base64: Buffer.from(await data.arrayBuffer()).toString("base64"), ...(data.type ? { mime_type: data.type } : {}) });
}

/** Where to look after something was made or changed, and the words to light up there. */
export function placeOf(name: string, args: Record<string, unknown>, answer: string): { href: string; words: string[] } | null {
  let out: Record<string, unknown> = {};
  try { out = JSON.parse(answer) ?? {}; } catch { /* plain words */ }
  const found = (key: string, inside: string): string | null => {
    const nested = out[inside] as Record<string, unknown> | undefined;
    const v = args[key] ?? out[key] ?? nested?.[key] ?? nested?.id;
    return typeof v === "string" && new RegExp(`^${ID}$`, "i").test(v) ? v : null;
  };
  const project = found("project_id", "project"), estimate = found("estimate_id", "estimate");
  const lines = (Array.isArray(args.lines) ? args.lines : Array.isArray(args.items) ? args.items : []) as Record<string, unknown>[];
  const words = [args.name, args.title, ...lines.map((l) => l?.description ?? l?.name)].filter((w): w is string => typeof w === "string" && w.length > 2).slice(0, 40);
  if (name === "create_material_order" || name === "update_material_order") return { href: "/warehouse/orders", words };
  if (!project) return null;
  if (/estimate/.test(name) && estimate) return { href: `/projects/${project}/estimates/${estimate}`, words };
  const tab = /schedule_item|inspection/.test(name) ? "schedule" : /bill/.test(name) ? "invoices" : /invoice|receipt|payment/.test(name) ? "finances#fin-invoices"
    : /file|extract/.test(name) ? "files"
    : /sub_change_order|work_order|bid/.test(name) ? "subs" : /change_order/.test(name) ? "finances#fin-change-orders" : /selection/.test(name) ? "portal" : null;
  if (/takeoff/.test(name)) return { href: `/projects/${project}/estimates/drawings/takeoff`, words: [] };
  if (tab) return { href: `/projects/${project}?tab=${tab}`, words };
  return /project/.test(name) ? { href: `/projects/${project}`, words } : null;
}
