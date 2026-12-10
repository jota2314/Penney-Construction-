import type { SupabaseClient } from "@supabase/supabase-js";
import { emailBodyToText } from "@/lib/email/body-text";
import { townKey, type PermitPortal } from "./towns";

// Town portal notices → permit status on the job. No AI: the notices are
// machine-written, so plain parsing is exact and free.
//
//   OpenGov    noreply@opengov.com             record number in every notice
//   PermitLink donotreply@permitlinkonline.com address in most, record number
//                                              only once the permit is approved
//
// Each notice becomes one project_permit_events row (unique per email, so a
// re-run never double counts) and moves its permit forward. A notice that
// needs a person (fee due, a reviewer wrote, book the inspection) also drops
// a to-do on the office list. Nobody is asked anything.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any, any, any>;

const OPENGOV = "noreply@opengov.com";
const PERMITLINK = "donotreply@permitlinkonline.com";
const OFFICE_EMAIL = "lrueda@penneyconstructioninc.com";
const OFFICE_NAME = "Luis Rueda";
const PAGE = 500;
/** Older notices still update the record, but no longer raise a to-do. */
const TODO_WINDOW_MS = 48 * 60 * 60 * 1000;

export type PermitEvent =
  | "submitted"
  | "message"
  | "attachment"
  | "payment_due"
  | "paid"
  | "issued"
  | "schedule_inspection"
  | "inspection_scheduled"
  | "inspection_done";

interface Notice {
  portal: PermitPortal;
  event: PermitEvent;
  municipality: string | null;
  recordNumber: string | null;
  address: string | null;
  permitType: string | null;
  detail: string | null;
}

interface PermitRow {
  id: string;
  project_id: string | null;
  municipality: string | null;
  portal: PermitPortal;
  record_number: string | null;
  address: string | null;
  status: string;
  needs_action: boolean;
  action_note: string | null;
  submitted_at: string | null;
  issued_at: string | null;
  last_event_at: string | null;
}

interface ProjectRow {
  id: string;
  name: string | null;
  address: string | null;
  city: string | null;
  contract_locked_at: string | null;
  created_at: string | null;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const normalizeAddress = (s: string | null | undefined) =>
  squash((s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, ""));

function openGovEvent(subject: string): PermitEvent | null {
  const s = subject.toLowerCase();
  if (s.startsWith("application submitted")) return "submitted";
  if (s.startsWith("payment due")) return "payment_due";
  if (s.startsWith("payment received")) return "paid";
  if (s.startsWith("document issued")) return "issued";
  if (s.startsWith("schedule an inspection")) return "schedule_inspection";
  if (s.startsWith("inspection scheduled")) return "inspection_scheduled";
  if (s.startsWith("inspection completed")) return "inspection_done";
  if (s.startsWith("message received")) return "message";
  if (s.startsWith("attachment")) return "attachment";
  return null;
}

export function parseOpenGov(subject: string, text: string): Notice | null {
  const event = openGovEvent(subject);
  if (!event) return null;
  const recordNumber = text.match(/\*?Number:\*?\s*([A-Z0-9-]+)/)?.[1] ?? null;
  // "Payment Received" carries no record number, so it cannot be tied to a permit.
  if (!recordNumber) return null;
  const who = text.match(/MA\s+(.+?) commented on (.+?):/);
  const message = text.match(/\*?Message:\*?\s*"?\s*(.+?)\s*"?\s*\*?Where:/)?.[1] ?? null;
  const document = text.match(/Document (.+?) was issued/)?.[1] ?? null;
  let detail: string | null = null;
  if (event === "message" && message) detail = who ? `${who[1]} (${who[2].trim()}): ${message}` : message;
  if (event === "issued" && document) detail = document;
  const when = text.match(/\*?When:\*?\s*(.+?)\s*\*?Number:/)?.[1] ?? null;
  if (event === "inspection_scheduled" && when) detail = when;
  return {
    portal: "opengov",
    event,
    municipality: text.match(/((?:City|Town) of [A-Za-z ]+?), MA/)?.[1] ?? null,
    recordNumber,
    address: text.match(/\*?Where:\*?\s*(.+?)\s*,?\s*\*?(?:Type|When):/)?.[1]?.trim() ?? null,
    permitType: text.match(/\*?Type:\*?\s*(.+?)\s*\*?Number:/)?.[1] ?? null,
    detail,
  };
}

export function parsePermitLink(subject: string, text: string): Notice | null {
  const town =
    (subject + " " + text).match(/Town of ([A-Za-z ]+?),? MA/)?.[1] ??
    text.match(/@([a-z]+)ma\.gov/i)?.[1] ??
    null;
  const municipality = town ? `Town of ${town.charAt(0).toUpperCase()}${town.slice(1)}` : null;
  const address = text.match(/located at(?: this address:)?\s+(\d[A-Za-z0-9 .'-]*?)(?:\s+is being|\s*$)/)?.[1]?.trim() ?? null;
  const base = { portal: "permitlink" as const, municipality, address, permitType: "Residential Building Permit" };

  const approved = subject.match(/^([A-Z]+)\s*-\s*([0-9A-Z-]+) has been Approved/i);
  if (approved) return { ...base, event: "issued", recordNumber: approved[2], detail: "Permit approved" };
  if (/payment confirmation/i.test(subject)) {
    const amount = text.match(/amount of \$([\d,.]+\d)/)?.[1];
    return { ...base, event: "paid", recordNumber: null, detail: amount ? `Paid $${amount}` : null };
  }
  if (/is being processed/i.test(text)) {
    const message = text.match(/action needed:\s*(.+?)\s*\*\*ALL\*\*/)?.[1] ?? null;
    return { ...base, event: "message", recordNumber: null, detail: message };
  }
  return null;
}

/** Which job a notice belongs to. Null when nothing fits; never a guess across streets. */
export function matchProject(
  projects: ProjectRow[],
  address: string | null,
  municipality: string | null,
  at: string,
): ProjectRow | null {
  const norm = normalizeAddress(address);
  const [number, street] = norm.split(" ");
  if (!number || !street || !/^\d/.test(number)) return null;
  const town = townKey(municipality);
  let hits = projects.filter((p) => {
    const a = normalizeAddress(p.address);
    if (!(a === `${number} ${street}` || a.startsWith(`${number} ${street} `))) return false;
    const pTown = townKey(p.city);
    return !town || !pTown || town === pTown;
  });
  if (hits.length === 0) return null;
  const unit = norm.match(/\bU(?:NIT)?\s?(\d+)\b/)?.[1];
  if (unit) {
    const sameUnit = hits.filter((p) => normalizeAddress(p.address).match(/\b(?:UNIT|APT)\s?(\d+)\b/)?.[1] === unit);
    if (sameUnit.length > 0) hits = sameUnit;
  }
  // Two jobs at one house (a bath, then an addition): the notice belongs to
  // the job signed most recently before it. 30 days of slack covers a permit
  // filed while the contract was still out for signature.
  const cutoff = new Date(at).getTime() + 30 * 86_400_000;
  const signed = hits
    .filter((p) => p.contract_locked_at && new Date(p.contract_locked_at).getTime() <= cutoff)
    .sort((a, b) => (b.contract_locked_at ?? "").localeCompare(a.contract_locked_at ?? ""));
  if (signed[0]) return signed[0];
  return [...hits].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];
}

/** How one notice moves a permit. Pure, so the rules are easy to read and test. */
export function applyEvent(permit: PermitRow, event: PermitEvent, at: string, detail: string | null) {
  const next = {
    status: permit.status === "to_file" || permit.status === "not_required" ? "submitted" : permit.status,
    needs_action: permit.needs_action,
    action_note: permit.action_note,
    submitted_at: permit.submitted_at ?? at,
    issued_at: permit.issued_at,
  };
  const done = next.status === "issued" || next.status === "inspections";
  switch (event) {
    case "submitted":
      next.submitted_at = at;
      next.needs_action = false;
      next.action_note = null;
      break;
    case "message":
      if (!done) next.status = "in_review";
      next.needs_action = true;
      next.action_note = detail ?? "The town sent a message. Read it on the portal.";
      break;
    case "payment_due":
      if (!done) next.status = "payment_due";
      next.needs_action = true;
      next.action_note = "The permit fee is due. Pay it on the portal.";
      break;
    case "paid":
      if (next.status === "payment_due") next.status = "in_review";
      next.needs_action = false;
      next.action_note = null;
      break;
    case "issued":
      if (next.status !== "inspections") next.status = "issued";
      next.issued_at = permit.issued_at ?? at;
      next.needs_action = false;
      next.action_note = null;
      break;
    case "schedule_inspection":
      next.needs_action = true;
      next.action_note = "Book the inspection on the portal.";
      break;
    case "inspection_scheduled":
    case "inspection_done":
      next.status = "inspections";
      next.issued_at = permit.issued_at ?? null;
      next.needs_action = false;
      next.action_note = null;
      break;
    case "attachment":
      break;
  }
  return next;
}

const PERMIT_COLUMNS =
  "id, project_id, municipality, portal, record_number, address, status, needs_action, action_note, submitted_at, issued_at, last_event_at";

async function findOrCreatePermit(
  supabase: DB,
  notice: Notice,
  projects: ProjectRow[],
  at: string,
): Promise<PermitRow | null> {
  if (notice.recordNumber) {
    const { data } = await supabase
      .from("project_permits")
      .select(PERMIT_COLUMNS)
      .eq("portal", notice.portal)
      .eq("record_number", notice.recordNumber)
      .maybeSingle();
    if (data) {
      const found = data as PermitRow;
      // The first notice seen for a record can lack the address; a later one fills it in.
      if ((!found.address && notice.address) || (!found.project_id && notice.address)) {
        const patch = {
          address: found.address ?? notice.address,
          project_id: found.project_id ?? matchProject(projects, notice.address, notice.municipality, at)?.id ?? null,
        };
        await supabase.from("project_permits").update(patch).eq("id", found.id);
        return { ...found, ...patch };
      }
      return found;
    }
  }

  const project = matchProject(projects, notice.address, notice.municipality, at);
  const town = townKey(notice.municipality);

  // A permit this notice can adopt: the row opened at signing (no record
  // number yet), or for PermitLink the open permit at the same address/town.
  const { data: open } = await supabase
    .from("project_permits")
    .select(PERMIT_COLUMNS)
    .is("record_number", null)
    .neq("status", "not_required")
    .order("created_at", { ascending: false })
    .limit(200);
  const candidates = ((open ?? []) as PermitRow[]).filter((p) => p.portal === notice.portal || p.portal === "manual" || p.status === "to_file");
  let adopt: PermitRow | undefined;
  if (project) adopt = candidates.find((p) => p.project_id === project.id);
  if (!adopt && notice.address) {
    const key = normalizeAddress(notice.address).split(" ").slice(0, 2).join(" ");
    adopt = candidates.find((p) => p.portal === notice.portal && normalizeAddress(p.address).startsWith(key));
  }
  if (!adopt && !notice.address && notice.portal === "permitlink" && town) {
    // "RB - 26-147RB has been Approved" names no address. Safe only when the
    // town has exactly one PermitLink permit still waiting.
    const waiting = candidates.filter(
      (p) => p.portal === "permitlink" && townKey(p.municipality) === town && !p.issued_at,
    );
    if (waiting.length === 1) adopt = waiting[0];
  }

  if (adopt) {
    const patch = {
      portal: notice.portal,
      record_number: notice.recordNumber ?? adopt.record_number,
      municipality: notice.municipality ?? adopt.municipality,
      address: notice.address ?? adopt.address,
      permit_type: notice.permitType,
      project_id: adopt.project_id ?? project?.id ?? null,
      updated_at: new Date().toISOString(),
    };
    await supabase.from("project_permits").update(patch).eq("id", adopt.id);
    return { ...adopt, ...patch };
  }

  // Nothing to hang it on and no way to name it: skip rather than invent a permit.
  if (!notice.address && (notice.portal === "permitlink" || !notice.recordNumber)) return null;

  const { data: created, error } = await supabase
    .from("project_permits")
    .insert({
      project_id: project?.id ?? null,
      municipality: notice.municipality,
      portal: notice.portal,
      record_number: notice.recordNumber,
      permit_type: notice.permitType,
      address: notice.address,
      status: "submitted",
    })
    .select(PERMIT_COLUMNS)
    .single();
  if (error) throw new Error(`permit insert: ${error.message}`);
  return created as PermitRow;
}

async function raiseTodo(
  supabase: DB,
  permit: PermitRow,
  notice: Notice,
  note: string,
  projects: ProjectRow[],
  officeProfileId: string | null,
) {
  if (!officeProfileId) return;
  const project = projects.find((p) => p.id === permit.project_id);
  const where = project?.name ?? permit.address ?? "a job";
  const record = permit.record_number ? ` (${permit.record_number})` : "";
  await supabase.from("todos").insert({
    project_id: permit.project_id,
    project_name: project?.name ?? null,
    contact_name: notice.municipality ?? "Building department",
    contact_type: "internal",
    description: `Permit${record}, ${where}: ${note}`.slice(0, 900),
    category: "permits_inspections",
    priority: notice.event === "payment_due" ? "high" : "medium",
    source: "permit_sync",
    assignee: OFFICE_NAME,
    created_by: officeProfileId,
  });
}

export interface PermitSyncResult {
  scanned: number;
  recorded: number;
  skipped: number;
  permitsTouched: number;
  todos: number;
  errors: string[];
}

export async function runPermitSync(supabase: DB, opts: { days?: number } = {}): Promise<PermitSyncResult> {
  const result: PermitSyncResult = { scanned: 0, recorded: 0, skipped: 0, permitsTouched: 0, todos: 0, errors: [] };
  const since = new Date(Date.now() - (opts.days ?? 14) * 86_400_000).toISOString();

  const { data: projectRows } = await supabase
    .from("projects")
    .select("id, name, address, city, contract_locked_at, created_at")
    .not("address", "is", null)
    .order("created_at", { ascending: false })
    .limit(1000);
  const projects = (projectRows ?? []) as ProjectRow[];

  const { data: office } = await supabase.from("profiles").select("id").eq("email", OFFICE_EMAIL).maybeSingle();
  const officeProfileId = (office?.id as string | undefined) ?? null;

  const touched = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data: emails, error } = await supabase
      .from("inbox_emails")
      .select("id, subject, body, snippet, from_email, date")
      .in("from_email", [OPENGOV, PERMITLINK])
      .gte("date", since)
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`inbox read: ${error.message}`);
    if (!emails || emails.length === 0) break;

    const { data: seen } = await supabase
      .from("project_permit_events")
      .select("inbox_email_id")
      .in("inbox_email_id", emails.map((e) => e.id));
    const done = new Set((seen ?? []).map((r) => r.inbox_email_id as string));

    for (const email of emails) {
      if (done.has(email.id)) continue;
      result.scanned += 1;
      try {
        const subject = squash(String(email.subject ?? ""));
        const text = squash(emailBodyToText(email.body ?? email.snippet ?? ""));
        const at = String(email.date);
        const notice =
          String(email.from_email).toLowerCase() === OPENGOV ? parseOpenGov(subject, text) : parsePermitLink(subject, text);
        if (!notice) {
          result.skipped += 1;
          continue;
        }
        const permit = await findOrCreatePermit(supabase, notice, projects, at);
        if (!permit) {
          result.skipped += 1;
          continue;
        }

        const { error: evErr } = await supabase.from("project_permit_events").insert({
          permit_id: permit.id,
          inbox_email_id: email.id,
          event: notice.event,
          detail: notice.detail,
          occurred_at: at,
        });
        if (evErr) {
          // Unique violation = another run recorded it first. Anything else is real.
          if (evErr.code !== "23505") result.errors.push(`event ${email.id}: ${evErr.message}`);
          continue;
        }
        result.recorded += 1;

        // Only the newest notice sets the state; an old one arriving late is history.
        if (!permit.last_event_at || at >= permit.last_event_at) {
          const next = applyEvent(permit, notice.event, at, notice.detail);
          await supabase
            .from("project_permits")
            .update({ ...next, last_event: notice.event, last_event_at: at, updated_at: new Date().toISOString() })
            .eq("id", permit.id);
          touched.add(permit.id);

          const fresh = Date.now() - new Date(at).getTime() < TODO_WINDOW_MS;
          if (fresh && next.needs_action && next.action_note && ["message", "payment_due", "schedule_inspection"].includes(notice.event)) {
            await raiseTodo(supabase, permit, notice, next.action_note, projects, officeProfileId);
            result.todos += 1;
          }
        }
      } catch (e) {
        result.errors.push(`${email.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (emails.length < PAGE) break;
  }
  // A flag nobody has cleared in 45 days is history, not a task. The to-do it
  // raised is still on the office list if the work is really open.
  await supabase
    .from("project_permits")
    .update({ needs_action: false, action_note: null })
    .eq("needs_action", true)
    .neq("status", "to_file")
    .lt("last_event_at", new Date(Date.now() - 45 * 86_400_000).toISOString());

  result.permitsTouched = touched.size;
  return result;
}
