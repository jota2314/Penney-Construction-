import type { createAdminClient } from "@/lib/supabase/admin";
import { pickCurrentEstimate } from "@/lib/estimates/current";

type Admin = ReturnType<typeof createAdminClient>;

export type PmJobDetails = {
  /** Permit, subs, change orders and selections: the quick facts. */
  facts: string[];
  /** The full scope, line by line. Empty when the job has no estimate lines. */
  scope: string[];
};

/** Project managers get the work, not the money: amounts typed into scope text are masked. */
export function maskAmounts(text: string): string {
  return text.replace(/\$\s?\d[\d,]*(?:\.\d+)?(?:\s?[kK]\b)?/g, "[amount in the app]");
}

/** Office notes mix the work with billing; drop the sentences about money. */
export function dropMoneySentences(text: string): string {
  return text.split(/(?<=[.;!?])\s+|\n+/).filter((part) => !/\$\s?\d|\b(invoices?|deposits?|payments?)\b/i.test(part)).join(" ").trim();
}

const words = (value: string) => value.replace(/_/g, " ");

function rowsOf<T>(label: string, result: { data: unknown; error: { message: string } | null }): T[] {
  // One unreadable table must not cost the PM the rest of the email.
  if (result.error) console.error(`[pm-job-details] Could not read ${label}`, { error: result.error.message });
  return (result.data ?? []) as T[];
}

type Estimate = { id: string; status: string | null; is_option: boolean | null };
type Line = {
  description: string | null;
  proposal_description: string | null;
  is_section_header: boolean | null;
  is_allowance: boolean | null;
  awarded_subcontractor_id: string | null;
};
type Permit = { permit_type: string | null; municipality: string | null; record_number: string | null; status: string | null; needs_action: boolean | null; action_note: string | null };
type ChangeOrder = { change_order_number: string | number | null; title: string | null; status: string };
type Selection = { section: string | null; name: string; brand_model: string | null; stage: string; vendor: string | null };
type Sub = { id: string; company_name: string | null; contact_name: string | null; phone: string | null; email: string | null; trades: string[] | null };

/** Everything the job's records hold that a new PM needs, as plain text lines. */
export async function loadPmJobDetails(
  admin: Admin,
  projectId: string,
  contractEstimateId: string | null,
): Promise<PmJobDetails> {
  const [estimateRes, permitRes, coRes, selectionRes, phaseRes, rosterRes] = await Promise.all([
    admin.from("estimates").select("id, status, is_option").eq("project_id", projectId).order("version", { ascending: false }),
    admin.from("project_permits").select("permit_type, municipality, record_number, status, needs_action, action_note").eq("project_id", projectId).order("created_at", { ascending: true }),
    admin.from("change_orders").select("change_order_number, title, status").eq("project_id", projectId).in("status", ["approved", "submitted"]).order("created_at", { ascending: true }),
    admin.from("selection_items").select("section, name, brand_model, stage, vendor").eq("project_id", projectId).neq("stage", "removed").order("sort_order", { ascending: true }),
    admin.from("schedule_phases").select("assigned_sub_ids").eq("project_id", projectId),
    admin.from("project_subcontractors").select("subcontractor_id").eq("project_id", projectId).eq("status", "active"),
  ]);

  // An option nobody signed is not the job, so it only counts when stamped.
  const estimates = rowsOf<Estimate>("estimates", estimateRes)
    .filter((e) => !e.is_option || e.id === contractEstimateId);
  const estimate = pickCurrentEstimate(estimates, contractEstimateId);
  const lines = estimate
    ? rowsOf<Line>(
        "estimate lines",
        await admin
          .from("estimate_line_items")
          .select("description, proposal_description, is_section_header, is_allowance, awarded_subcontractor_id")
          .eq("estimate_id", estimate.id)
          .eq("is_visible_on_proposal", true)
          .order("sort_order", { ascending: true }),
      )
    : [];

  const facts: string[] = [];

  const permits = rowsOf<Permit>("permits", permitRes);
  if (permits.length) {
    facts.push("", "Permit:");
    for (const p of permits) {
      const title = [p.permit_type || "Permit", p.municipality, p.record_number && `#${p.record_number}`].filter(Boolean).join(", ");
      facts.push(`- ${title}: ${words(p.status ?? "no status")}${p.needs_action && p.action_note ? `. ${maskAmounts(p.action_note)}` : ""}`);
    }
  } else {
    facts.push("", "Permit: none on file in the app.");
  }

  const subIds = [
    ...new Set([
      ...rowsOf<{ subcontractor_id: string }>("job subs", rosterRes).map((s) => s.subcontractor_id),
      ...rowsOf<{ assigned_sub_ids: string[] | null }>("schedule subs", phaseRes).flatMap((p) => p.assigned_sub_ids ?? []),
      ...lines.map((l) => l.awarded_subcontractor_id).filter((id): id is string => !!id),
    ]),
  ];
  if (subIds.length) {
    const subs = rowsOf<Sub>(
      "subs",
      await admin.from("subcontractors").select("id, company_name, contact_name, phone, email, trades").in("id", subIds).order("company_name"),
    );
    if (subs.length) facts.push("", "Subs on the job:");
    for (const s of subs) {
      const contact = [s.contact_name !== s.company_name && s.contact_name, s.phone, s.email].filter(Boolean).join(", ");
      const trades = (s.trades ?? []).map(words).join(", ");
      facts.push(`- ${s.company_name || s.contact_name || "Sub"}${trades ? ` (${trades})` : ""}${contact ? `: ${contact}` : ""}`);
    }
  } else {
    facts.push("", "Subs: none assigned yet.");
  }

  const orders = rowsOf<ChangeOrder>("change orders", coRes);
  for (const [status, heading] of [
    ["approved", "Approved change orders:"],
    ["submitted", "Change orders waiting on the client (not approved yet):"],
  ] as const) {
    const group = orders.filter((o) => o.status === status);
    if (!group.length) continue;
    facts.push("", heading);
    for (const o of group) facts.push(`- ${maskAmounts(o.title || `Change order ${o.change_order_number ?? ""}`.trim())}`);
  }

  const selections = rowsOf<Selection>("selections", selectionRes);
  if (selections.length) {
    facts.push("", "Selections:");
    for (const s of selections) {
      const product = [s.brand_model, s.vendor && `from ${s.vendor}`].filter(Boolean).join(", ");
      facts.push(`- ${[s.section, s.name].filter(Boolean).join(", ")}${product ? `: ${maskAmounts(product)}` : ""} (${words(s.stage)})`);
    }
  }

  const scope: string[] = [];
  const work = lines
    .filter((l) => l.is_section_header || l.description || l.proposal_description)
    // A price adjustment is money, not work.
    .filter((l) => !/\b(price|pricing) adjustment\b|\bdiscount\b/i.test(l.description ?? ""))
    // A heading with nothing left under it goes too.
    .filter((l, i, all) => !l.is_section_header || (all[i + 1] !== undefined && !all[i + 1].is_section_header));
  if (work.some((l) => !l.is_section_header)) {
    scope.push("", estimate?.id === contractEstimateId ? "FULL SCOPE (from the contract):" : "FULL SCOPE (from the current estimate, no contract on file):");
    for (const l of work) {
      const title = maskAmounts(l.description ?? "");
      if (l.is_section_header) {
        scope.push("", title.toUpperCase());
        continue;
      }
      scope.push("", `${title}${l.is_allowance ? " (allowance)" : ""}`);
      if (l.proposal_description) scope.push(maskAmounts(l.proposal_description.trim()));
    }
  }

  return { facts, scope };
}
