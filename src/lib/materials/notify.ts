import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushToUser } from "@/lib/push/send";
import { WAREHOUSE_STAFF_TITLE } from "@/lib/auth/role-access";
import { materialAlertUrl } from "./access";
import { applyTestModeRecipients, isNotificationTestMode, testModeSubject } from "@/lib/notifications/test-mode";

const JORGE_EMAIL = "jbetancur@penneyconstructioninc.com";

/**
 * Phone notice for a material order: in the app and as a push, never email.
 * Never throws, because a notice must not break an order.
 */
export async function notifyMaterialOrder(input: {
  to: "warehouse" | "pm" | "requester";
  source: "material_order" | "material_order_ready" | "material_order_out" | "material_order_rejected";
  orderId: string;
  actorId: string;
  title: string;
  body: string;
  url: string;
  /** Set when one order can raise this more than once. Defaults to once per order. */
  noticeKey?: string;
}): Promise<void> {
  // A local run talks to the live database, so it must never reach a real phone.
  if (process.env.NODE_ENV !== "production") return;
  try {
    const admin = createAdminClient();
    const { data: order } = await admin.from("material_orders")
      .select("requested_by, test_for, projects(assigned_pm)").eq("id", input.orderId).maybeSingle();
    let ids: string[] = [];
    // A practice order only ever reaches the person practicing.
    const practice = order?.test_for as string | null | undefined;
    if (practice) {
      ids = [practice];
    } else if (input.to === "warehouse") {
      const { data } = await admin.from("employees").select("profile_id, title").eq("status", "active");
      ids = (data ?? []).filter((e) => e.profile_id && WAREHOUSE_STAFF_TITLE.test(e.title ?? "")).map((e) => e.profile_id);
    } else if (input.to === "requester") {
      ids = order?.requested_by ? [order.requested_by] : [];
    } else {
      const pm = (order?.projects as unknown as { assigned_pm: string | null } | null)?.assigned_pm;
      ids = pm ? [pm] : [];
    }
    let { data: people } = await admin.from("profiles").select("id, email, role").in("id", ids);
    // A job with no PM still needs somebody to see it.
    if (!practice && !people?.length && input.to !== "requester") {
      ({ data: people } = await admin.from("profiles").select("id, email, role").eq("email", JORGE_EMAIL));
    }
    const test = await isNotificationTestMode(admin);
    const recipients = practice ? people ?? [] : applyTestModeRecipients(people ?? [], test).filter((p) => p.id !== input.actorId);
    const title = practice ? `PRACTICE: ${input.title}`.slice(0, 200) : test ? testModeSubject(input.title) : input.title.slice(0, 200);
    const url = practice && input.url === "/warehouse/run" ? "/warehouse/run?practice=1" : input.url;
    if (!recipients.length) return;
    // The crew cannot open office pages; their own orders are on their Order tab.
    const linkFor = new Map(recipients.map((p) => [p.id as string, p.role === "field" ? "/crew/materials?see=orders" : materialAlertUrl(url, input.orderId, p.email)]));
    const { data: added, error } = await admin.from("app_notifications").upsert(
      recipients.map((p) => ({
        recipient_profile_id: p.id, actor_profile_id: input.actorId, kind: "material", title,
        body: input.body.slice(0, 500), url: linkFor.get(p.id), source_type: input.source, source_id: input.noticeKey ?? input.orderId,
      })),
      { onConflict: "recipient_profile_id,source_type,source_id", ignoreDuplicates: true },
    ).select("recipient_profile_id");
    if (error) throw error;
    await Promise.all((added ?? []).map((r) =>
      sendPushToUser(admin, r.recipient_profile_id, { title, body: input.body.slice(0, 180), url: linkFor.get(r.recipient_profile_id), tag: `material-${input.noticeKey ?? input.orderId}` }),
    ));
  } catch (error) {
    console.error("material_order_notify_failed", { orderId: input.orderId, error: error instanceof Error ? error.message : "Unknown" });
  }
}
