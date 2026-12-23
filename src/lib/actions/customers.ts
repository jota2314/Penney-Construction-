"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { canManageClientBilling } from "@/lib/auth/role-access";
import { createClient } from "@/lib/supabase/server";

export async function getCustomers() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .select("id, first_name, last_name, email, phone, address, city, state, zip")
    .order("last_name");

  if (error) return [];
  return data;
}

interface CustomerInput {
  first_name: string;
  last_name: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  notes?: string;
}

export async function createCustomer(input: CustomerInput) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { error: "Not authenticated" };

  const { data, error } = await supabase
    .from("customers")
    .insert({
      first_name: input.first_name,
      last_name: input.last_name,
      email: input.email || null,
      phone: input.phone || null,
      address: input.address || null,
      city: input.city || null,
      state: input.state || null,
      zip: input.zip || null,
      notes: input.notes || null,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error) return { error: error.message };

  revalidatePath("/customers");
  return { error: null, id: data.id };
}

export async function updateCustomer(id: string, input: CustomerInput) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { error: "Not authenticated" };

  const { error } = await supabase
    .from("customers")
    .update({
      first_name: input.first_name,
      last_name: input.last_name,
      email: input.email || null,
      phone: input.phone || null,
      address: input.address || null,
      city: input.city || null,
      state: input.state || null,
      zip: input.zip || null,
      notes: input.notes || null,
    })
    .eq("id", id);

  if (error) return { error: error.message };

  revalidatePath("/customers");
  return { error: null };
}

export async function deleteCustomer(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { error: "Not authenticated" };

  // Check for linked projects
  const { count } = await supabase
    .from("projects")
    .select("*", { count: "exact", head: true })
    .eq("customer_id", id);

  if (count && count > 0) {
    return {
      error: `Cannot delete: ${count} project(s) linked to this customer. Remove the project links first.`,
    };
  }

  const { error } = await supabase.from("customers").delete().eq("id", id);

  if (error) return { error: error.message };

  revalidatePath("/customers");
  return { error: null };
}

// ── Extra clients on a job (spouse, daughter, partner) ──────────────────────

async function requireClientManager() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" as const };
  const { data: profile } = await supabase.from("profiles").select("role, email").eq("id", user.id).single();
  if (!canManageClientBilling(profile)) return { error: "You don't have access to change a job's clients." as const };
  return { supabase, userId: user.id };
}

const projectClientSchema = z.object({
  projectId: z.string().uuid(),
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().trim().max(50).optional(),
  cc_invoices: z.boolean(),
});

/**
 * Add another client to a job. An email already in the customer list links
 * that person instead of making a second record. The main client stays
 * projects.customer_id; this never changes who that is.
 */
export async function addProjectClient(input: z.input<typeof projectClientSchema>) {
  const parsed = projectClientSchema.safeParse(input);
  if (!parsed.success) return { error: "Enter a first name and a valid email." };
  const auth = await requireClientManager();
  if ("error" in auth) return { error: auth.error };
  const { supabase, userId } = auth;
  const v = parsed.data;

  const { data: project } = await supabase.from("projects").select("customer_id").eq("id", v.projectId).single();
  if (!project) return { error: "Job not found." };

  // ilike treats _ and % as wildcards, so compare the exact address after.
  const { data: matches, error: findError } = await supabase
    .from("customers").select("id, first_name, last_name, email")
    .ilike("email", v.email.replace(/[\\%_]/g, "\\$&")).order("created_at").limit(5);
  if (findError) return { error: findError.message };
  const existing = matches?.find((c) => c.id === project.customer_id) ?? matches?.[0];
  if (existing && existing.id === project.customer_id) return { error: "That email is already the main client on this job." };

  let customerId = existing?.id as string | undefined;
  if (!customerId) {
    const created = await createCustomer({ first_name: v.first_name, last_name: v.last_name, email: v.email, phone: v.phone });
    if (created.error || !created.id) return { error: created.error ?? "Could not save the client." };
    customerId = created.id as string;
  }

  const { error } = await supabase.from("project_customers").insert({
    project_id: v.projectId, customer_id: customerId, is_primary: false, cc_invoices: v.cc_invoices, created_by: userId,
  });
  if (error) return { error: error.code === "23505" ? "That person is already on this job." : error.message };
  revalidatePath(`/projects/${v.projectId}`);
  return { error: null, linkedExisting: existing ? `${existing.first_name} ${existing.last_name}`.trim() : null };
}

export async function setProjectClientInvoiceCc(linkId: string, projectId: string, cc: boolean) {
  const auth = await requireClientManager();
  if ("error" in auth) return { error: auth.error };
  const { data, error } = await auth.supabase.from("project_customers")
    .update({ cc_invoices: cc }).eq("id", linkId).eq("project_id", projectId).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "That client is no longer on this job. Refresh the page." };
  revalidatePath(`/projects/${projectId}`);
  return { error: null };
}
