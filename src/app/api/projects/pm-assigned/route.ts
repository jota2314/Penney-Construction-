import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAssignProjectManager } from "@/lib/auth/team-access";
import { notifyProjectManagerAssigned } from "@/lib/notifications/pm-assignment-notify";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/projects/pm-assigned — send the project manager the job email after
 * the Penney MCP assigned them, so a job set through Claude tells the PM the
 * same way the app does. Service key + verified caller only, the same handshake
 * as /api/selections. The recipient is always the job's saved PM; a caller
 * cannot name someone else.
 */
const uuid = z.string().uuid();
const input = z.object({ project_id: uuid, dry_run: z.boolean().optional() }).strict();

export async function POST(request: NextRequest) {
  const admin = createAdminClient();
  const { data: setting, error } = await admin.from("app_settings").select("value").eq("key", "proposal_pdf_service_key").single();
  const expected = Buffer.from(String(setting?.value ?? ""));
  const actual = Buffer.from(request.headers.get("x-service-key") ?? "");
  if (error || !expected.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const actorId = uuid.safeParse(request.headers.get("x-penney-actor"));
  if (!actorId.success) return NextResponse.json({ error: "Verified caller required" }, { status: 401 });
  const { data: actor } = await admin.from("profiles").select("role").eq("id", actorId.data).maybeSingle();
  if (!canAssignProjectManager(actor?.role)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });

  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "project_id is required" }, { status: 400 });

  const { data: project } = await admin.from("projects").select("assigned_pm").eq("id", parsed.data.project_id).maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (!project.assigned_pm) return NextResponse.json({ error: "This job has no project manager." }, { status: 409 });

  return NextResponse.json(
    await notifyProjectManagerAssigned({
      projectId: parsed.data.project_id,
      pmProfileId: project.assigned_pm,
      actorId: actorId.data,
      dryRun: parsed.data.dry_run,
    }),
  );
}
