"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAssignProjectManager, canBeProjectManager, isExtraLogin } from "@/lib/auth/team-access";
import { notifyProjectManagerAssigned } from "@/lib/notifications/pm-assignment-notify";

export async function assignProjectManager(
  projectId: string,
  profileId: string | null,
): Promise<{ error: string | null; emailed?: boolean }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  const { data: actor } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!canAssignProjectManager(actor?.role)) return { error: "You cannot change project manager assignments." };
  if (profileId) {
    const { data: manager } = await supabase.from("profiles").select("role, email").eq("id", profileId).maybeSingle();
    if (!canBeProjectManager(manager?.role) || isExtraLogin(manager?.email)) {
      return { error: "Choose a project manager, owner, or preconstruction manager." };
    }
  }
  const { data: before } = await supabase.from("projects").select("assigned_pm").eq("id", projectId).maybeSingle();
  const { data, error } = await supabase.from("projects").update({ assigned_pm: profileId }).eq("id", projectId).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Project not found or access denied." };
  // Email the newly assigned PM a rundown of the job. Best-effort: never throws.
  let emailed: boolean | undefined;
  if (profileId && profileId !== before?.assigned_pm) {
    const sent = await notifyProjectManagerAssigned({ projectId, pmProfileId: profileId, actorId: user.id });
    emailed = sent.emailed;
  }
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/team", "layout");
  revalidatePath("/board");
  return { error: null, emailed };
}

/** How many open jobs each project manager has now, for the picker. Null when it can't be read. */
export async function getProjectManagerWorkload(): Promise<{ me: string; openJobs: Record<string, number> } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: actor } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!canAssignProjectManager(actor?.role)) return null;
  const { data, error } = await createAdminClient()
    .from("projects")
    .select("assigned_pm")
    .in("status", ["contracted", "in_progress"])
    .not("assigned_pm", "is", null);
  if (error) return null;
  const openJobs: Record<string, number> = {};
  for (const row of data ?? []) if (row.assigned_pm) openJobs[row.assigned_pm] = (openJobs[row.assigned_pm] ?? 0) + 1;
  return { me: user.id, openJobs };
}
