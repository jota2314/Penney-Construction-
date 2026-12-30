import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { WAREHOUSE_STAFF_TITLE } from "@/lib/auth/role-access";
import { keyUuid } from "@/lib/ids/key-uuid";
import { applyTestModeRecipients, isNotificationTestMode, testModeSubject } from "@/lib/notifications/test-mode";
import { sendPushToUser } from "@/lib/push/send";

const JORGE_EMAIL = "jbetancur@penneyconstructioninc.com";

interface Drop {
  job: string;
  text: string;
  orderId: string | null;
}

/** A schedule step that is material showing up. Never a payment row, a dumpster or a rental. */
export function isMaterialDelivery(name: string): boolean {
  return /\bdeliver(y|ies|ed)?\b/i.test(name)
    && !/[$]|payment|\bdraws?\b|deposit|invoice|\bbill|allowance|dumpster|restroom|porta|rental/i.test(name);
}

/**
 * The morning alert: what material lands today, for Jorge and Rick only. Orders
 * due today plus supplier deliveries on the schedule. One notice each per day,
 * in the app and as a push, never email. A second run the same day sends nothing.
 */
export async function runDeliveryDay(
  admin: ReturnType<typeof createAdminClient>, { day, dry }: { day: string; dry: boolean },
) {
  const [orders, steps, staff, jorge, test] = await Promise.all([
    admin.from("material_orders")
      .select("id, status, drop_off, to_shop, projects(name), material_order_items(item_name)")
      .eq("needed_by", day).is("test_for", null).in("status", ["pending", "approved", "ready"]).order("created_at"),
    admin.from("schedule_phases")
      .select("name, projects!inner(name, status)")
      .eq("start_date", day).neq("status", "completed").ilike("name", "%deliver%")
      .not("projects.status", "in", "(completed,cancelled,audit)").order("name"),
    admin.from("employees").select("profile_id, title").eq("status", "active"),
    admin.from("profiles").select("id").eq("email", JORGE_EMAIL).maybeSingle(),
    isNotificationTestMode(admin),
  ]);
  const failed = orders.error ?? steps.error ?? staff.error ?? jorge.error;
  if (failed) throw new Error(failed.message);

  const jobOf = (p: unknown) => (p as { name: string } | null)?.name ?? "A job";
  const drops: Drop[] = [
    ...(orders.data ?? []).map((o) => {
      const names = o.material_order_items.map((l) => l.item_name as string);
      const list = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
      return {
        job: o.to_shop ? `Pick up at ${jobOf(o.projects)}` : jobOf(o.projects),
        text: `${list}${o.drop_off ? ` (${o.drop_off})` : ""}${o.status === "pending" ? ", still needs an OK" : ""}`,
        orderId: o.id as string,
      };
    }),
    ...(steps.data ?? []).filter((s) => isMaterialDelivery(s.name)).map((s) => ({
      job: jobOf(s.projects), text: s.name as string, orderId: null,
    })),
  ];
  if (!drops.length) return { day, notices: [], pushed: 0 };

  const ids = new Set([
    ...(staff.data ?? []).filter((e) => e.profile_id && WAREHOUSE_STAFF_TITLE.test(e.title ?? "")).map((e) => e.profile_id as string),
    ...(jorge.data ? [jorge.data.id as string] : []),
  ]);
  const { data: people, error } = await admin.from("profiles").select("id, email, full_name").in("id", [...ids]);
  if (error) throw new Error(error.message);

  const orderIds = drops.flatMap((d) => (d.orderId ? [d.orderId] : []));
  const heading = drops.length === 1 ? `${drops[0].job.startsWith("Pick up at") ? "Today" : "Delivery today"}: ${drops[0].job}` : `${drops.length} material runs today`;
  const title = test ? testModeSubject(heading) : heading.slice(0, 200);
  const body = (drops.length === 1 ? drops[0].text : drops.map((d) => `${d.job}: ${d.text}`).join("\n")).slice(0, 500);
  const url = !orderIds.length ? "/board" : drops.length === 1 ? `/warehouse/orders/${orderIds[0]}` : "/warehouse/orders";
  const notices = applyTestModeRecipients(people ?? [], test).map((p) => ({
    to: p.id as string, name: p.full_name as string | null, title, body, url,
  }));
  if (dry) return { day, dry, notices: notices.map(({ name, title, body, url }) => ({ name, title, body, url })), pushed: 0 };

  const sourceId = keyUuid(`material_delivery_day:${day}`);
  const { data: added, error: saveError } = await admin.from("app_notifications").upsert(
    notices.map((n) => ({
      recipient_profile_id: n.to, kind: "material", title: n.title, body: n.body, url: n.url,
      source_type: "material_order", source_id: sourceId,
    })),
    { onConflict: "recipient_profile_id,source_type,source_id", ignoreDuplicates: true },
  ).select("recipient_profile_id");
  if (saveError) throw new Error(saveError.message);

  const sent = await Promise.allSettled((added ?? []).map((row) => {
    const n = notices.find((x) => x.to === row.recipient_profile_id)!;
    return sendPushToUser(admin, n.to, { title: n.title, body: n.body.slice(0, 180), url: n.url, tag: `material-day-${day}` });
  }));
  return { day, notices: added?.length ?? 0, pushed: sent.reduce((t, r) => t + (r.status === "fulfilled" ? r.value : 0), 0) };
}
