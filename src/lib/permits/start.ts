import type { SupabaseClient } from "@supabase/supabase-js";
import { estimatePermitFee, portalForTown } from "./towns";

// The moment a contract locks, the job gets a permit row (status to_file) with
// the cost of construction and the town's fee already worked out, and the
// office gets the to-do. No one is asked whether to start: a job that needs no
// permit is closed with one tap on the Permit card.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any, any, any>;

const OFFICE_EMAIL = "lrueda@penneyconstructioninc.com";
const OFFICE_NAME = "Luis Rueda";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export async function startPermitForProject(supabase: DB, projectId: string): Promise<{ started: boolean }> {
  const { count } = await supabase
    .from("project_permits")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId);
  if ((count ?? 0) > 0) return { started: false };

  const { data: project } = await supabase
    .from("projects")
    .select("name, project_number, address, city, contract_locked_amount, contract_value")
    .eq("id", projectId)
    .single();
  if (!project) return { started: false };

  const cost = Number(project.contract_locked_amount ?? project.contract_value ?? 0);
  const fee = estimatePermitFee(project.city, cost);

  const { error } = await supabase.from("project_permits").insert({
    project_id: projectId,
    municipality: project.city,
    portal: portalForTown(project.city),
    address: project.address,
    status: "to_file",
    needs_action: true,
    action_note: "File the building permit application.",
    estimated_cost: cost > 0 ? cost : null,
    fee_estimate: fee?.fee ?? null,
    fee_basis: fee?.basis ?? null,
  });
  if (error) throw new Error(error.message);

  const { data: office } = await supabase.from("profiles").select("id").eq("email", OFFICE_EMAIL).maybeSingle();
  if (office?.id) {
    const feeText = fee ? ` Fee about ${money(fee.fee)} (${fee.basis}).` : "";
    await supabase.from("todos").insert({
      project_id: projectId,
      project_name: project.name,
      contact_name: project.city ? `${project.city} Building Department` : "Building department",
      contact_type: "internal",
      description:
        `File the building permit: ${project.name}, ${[project.address, project.city].filter(Boolean).join(", ")}. ` +
        `Cost of construction ${money(cost)}.${feeText} The answers are on the job's Finances tab under Permit.`,
      category: "permits_inspections",
      priority: "high",
      source: "permit_sync",
      assignee: OFFICE_NAME,
      created_by: office.id,
    });
  }
  return { started: true };
}
