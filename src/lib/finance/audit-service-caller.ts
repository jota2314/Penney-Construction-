import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AuthUser, UserProfile } from "@/types/auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The person the Penney MCP verified, or null. Same key and headers as /api/job-review. */
export async function serviceCaller(request: NextRequest): Promise<AuthUser | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("app_settings").select("value").eq("key", "proposal_pdf_service_key").single();
  const expected = Buffer.from(String(data?.value ?? ""));
  const actual = Buffer.from(request.headers.get("x-service-key") ?? "");
  if (error || !expected.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const id = request.headers.get("x-penney-actor") ?? "";
  if (!UUID.test(id)) return null;
  const { data: profile } = await admin.from("profiles").select("*").eq("id", id).maybeSingle();
  if (!profile) return null;
  return { id, email: String(profile.email ?? ""), profile: profile as UserProfile, isImpersonating: false };
}
