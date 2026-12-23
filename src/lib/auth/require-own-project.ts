import { redirect } from "next/navigation";
import { requireAuth } from "./require-auth";
import { isProjectScopedRole } from "./role-access";
import { createClient } from "@/lib/supabase/server";

/**
 * Estimate and bid pages carry company pricing, so a PM opens them only on a
 * job assigned to them. Middleware already kept out PMs who don't run jobs.
 */
export async function requireOwnProject(projectId: string): Promise<void> {
  const user = await requireAuth();
  if (!isProjectScopedRole(user.profile?.role)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("projects").select("assigned_pm").eq("id", projectId).maybeSingle();
  if (!data?.assigned_pm || data.assigned_pm !== user.profile?.id) redirect(`/projects/${projectId}`);
}
