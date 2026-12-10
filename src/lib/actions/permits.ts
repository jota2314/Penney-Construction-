"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export interface ProjectPermit {
  id: string;
  municipality: string | null;
  portal: string;
  record_number: string | null;
  permit_type: string | null;
  status: string;
  needs_action: boolean;
  action_note: string | null;
  submitted_at: string | null;
  issued_at: string | null;
  last_event_at: string | null;
  estimated_cost: number | null;
  fee_estimate: number | null;
  fee_basis: string | null;
  events: { event: string; detail: string | null; occurred_at: string }[];
}

export async function getProjectPermits(projectId: string): Promise<ProjectPermit[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data: permits } = await supabase
    .from("project_permits")
    .select("id, municipality, portal, record_number, permit_type, status, needs_action, action_note, submitted_at, issued_at, last_event_at, estimated_cost, fee_estimate, fee_basis")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (!permits?.length) return [];
  const { data: events } = await supabase
    .from("project_permit_events")
    .select("permit_id, event, detail, occurred_at")
    .in("permit_id", permits.map((p) => p.id))
    .order("occurred_at", { ascending: false })
    .limit(200);
  return permits.map((p) => ({
    ...p,
    estimated_cost: p.estimated_cost == null ? null : Number(p.estimated_cost),
    fee_estimate: p.fee_estimate == null ? null : Number(p.fee_estimate),
    events: (events ?? [])
      .filter((e) => e.permit_id === p.id)
      .map((e) => ({ event: e.event, detail: e.detail, occurred_at: e.occurred_at })),
  }));
}

/** The job runs without a permit: close the row so it stops showing as open. */
export async function markPermitNotRequired(permitId: string, projectId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  const { error } = await createAdminClient()
    .from("project_permits")
    .update({ status: "not_required", needs_action: false, action_note: null, updated_at: new Date().toISOString() })
    .eq("id", permitId)
    .eq("project_id", projectId)
    .eq("status", "to_file");
  if (error) return { error: error.message };
  revalidatePath(`/projects/${projectId}`);
  return {};
}
