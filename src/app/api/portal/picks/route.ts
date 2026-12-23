import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAnswered, pickedValue } from "@/lib/precon/picks";
import type { SelectionOption } from "@/lib/portal/types";

export const runtime = "nodejs";

const NOTE_MAX = 600;
const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, NOTE_MAX) : "");
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * POST /api/portal/picks: the client's pre-construction picks.
 *   { token, id, action: "pick", optionId, variant? }  choose one of our options, and its color
 *   { token, id, action: "own", value }      describe something else
 *   { token, id, action: "help" }            ask us to recommend
 *   { token, id, action: "note", value }     note on this choice ("" clears it)
 *   { token, id, action: "clear" }           start this choice over
 *   { token, action: "submit" }              send them all; locks the picks
 *
 * Only published pre-construction rows of the token's own project can change,
 * and none after submit until the office reopens them. Single picks don't
 * notify anyone (a client taps dozens); submit puts one to-do on the list.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const token = text(body?.token);
  const action = text(body?.action);
  if (!body || !token || !action) return fail("Missing or invalid request", 400);

  const sb = createAdminClient();
  const { data: portal } = await sb
    .from("client_portal_access")
    .select("id, project_id, client_name, enabled, created_by, picks_submitted_at")
    .eq("token", token)
    .maybeSingle();
  if (!portal) return fail("Invalid link", 404);
  if (!portal.enabled) return fail("Portal access is turned off", 403);
  if (portal.picks_submitted_at) return fail("Your selections were already sent. Email us and we'll reopen them.", 409);

  const who = portal.client_name || "Client";
  const now = new Date().toISOString();

  if (action === "submit") return submit(sb, portal, who, now);

  const { data: row } = await sb
    .from("client_selections")
    .select("id, options, selected_option_id")
    .eq("id", text(body.id))
    .eq("project_id", portal.project_id)
    .eq("is_precon", true)
    .eq("client_visible", true)
    .maybeSingle();
  if (!row) return fail("That choice is no longer available. Refresh the page.", 404);

  const picked = (label: string, optionId: string | null) => ({
    status: "selected", selected_option_id: optionId, selected_value: label,
    selected_at: now, selected_by: who, help_requested_at: null,
  });
  const unpicked = { status: "pending", selected_option_id: null, selected_value: null, selected_at: null, selected_by: null };

  let patch: Record<string, unknown>;
  switch (action) {
    case "pick": {
      const chosen = ((row.options as SelectionOption[]) || []).find((o) => o.id === body.optionId);
      if (!chosen) return fail("That option is no longer available. Refresh the page.", 400);
      const variant = text(body.variant);
      if (variant && !chosen.variant?.values.includes(variant)) return fail("That color is no longer available. Refresh the page.", 400);
      patch = picked(pickedValue(chosen, variant), chosen.id);
      break;
    }
    case "own": {
      const value = text(body.value);
      if (!value) return fail("Tell us what you have in mind first.", 400);
      patch = picked(value, null);
      break;
    }
    case "help": patch = { ...unpicked, help_requested_at: now }; break;
    case "note": patch = { client_note: text(body.value) || null }; break;
    case "clear": patch = { ...unpicked, help_requested_at: null }; break;
    default: return fail("Missing or invalid request", 400);
  }

  const { error } = await sb.from("client_selections").update({ ...patch, updated_at: now }).eq("id", row.id);
  if (error) return fail("Could not save. Please try again.", 500);
  return NextResponse.json({ success: true });
}

async function submit(
  sb: ReturnType<typeof createAdminClient>,
  portal: { id: string; project_id: string; created_by: string | null },
  who: string,
  now: string,
) {
  const { data: rows, error: readErr } = await sb
    .from("client_selections")
    .select("category, status, help_requested_at")
    .eq("project_id", portal.project_id)
    .eq("is_precon", true)
    .eq("client_visible", true);
  if (readErr || !rows) return fail("Could not send. Please try again.", 500);
  if (rows.length === 0) return fail("There is nothing to send yet.", 400);
  const open = rows.filter((r) => !isAnswered(r));
  if (open.length) return fail(`Still to choose: ${open.map((r) => r.category).join(", ")}`, 400);

  // Only the first submit wins, so a double tap can't create two to-dos.
  const { data: locked, error } = await sb
    .from("client_portal_access")
    .update({ picks_submitted_at: now, picks_submitted_by: who, updated_at: now })
    .eq("id", portal.id)
    .is("picks_submitted_at", null)
    .select("id");
  if (error) return fail("Could not send. Please try again.", 500);

  if (locked?.length && portal.created_by) {
    const help = rows.filter((r) => r.help_requested_at).map((r) => r.category);
    const { data: proj } = await sb.from("projects").select("name").eq("id", portal.project_id).maybeSingle();
    const { error: todoErr } = await sb.from("todos").insert({
      project_id: portal.project_id,
      project_name: proj?.name || null,
      contact_name: who,
      contact_type: "client",
      description: `Client sent their selections (${rows.length}). Ready to price.${help.length ? ` Wants our recommendation on: ${help.join(", ")}.` : ""}`,
      category: "follow_up_clients",
      priority: "high",
      source: "client_portal",
      created_by: portal.created_by,
    });
    // The picks are saved either way; the Portal tab shows them as sent.
    if (todoErr) console.error("[portal/picks] to-do failed", todoErr.message);
  }
  return NextResponse.json({ success: true });
}
