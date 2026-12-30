import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isInternalJob } from "@/lib/crew/crew-visibility";
import { crewToday } from "@/lib/crew/schedule-dates";
import { signWarehouseThumbs } from "@/lib/warehouse/photo-urls";
import type { CatalogRow } from "./talk";
import type { ExtraStop } from "./route";
import type { Place } from "./stores";
import { toKind, type JobOption, type RunLine, type RunLineStatus, type RunOrder, type TrackedOrder, type JobPlace } from "./types";

/**
 * Schedule rows the crew must never see (money) or that need nothing from Rick.
 * Payment draws live on the same schedule as the work.
 */
export function isMaterialStep(name: string): boolean {
  return !/[$]|payment|\bdraws?\b|deposit|invoice|\bbill(ing)?\b|contract|change order|\bCO\b|allowance/i.test(name)
    && !/\bplan\b|whiteboard|dumpster|jiffy|restroom|toilet rental|protection|inspection|walk ?through|meeting|clean|substantial completion|^delivery|^order\b|delivery \(/i.test(name)
    // The sub on these brings the material.
    && !/electric|plumb|hvac|gutter|shower glass|countertop|plasterer/i.test(name);
}

/**
 * Active jobs with their next few schedule steps, so the order can look ahead.
 * Finished jobs come last: leftovers still have to be picked up from them.
 */
export async function loadJobs(supabase: SupabaseClient): Promise<JobOption[]> {
  const today = crewToday();
  const until = new Date(`${today}T12:00:00Z`);
  until.setUTCDate(until.getUTCDate() + 14);
  const [{ data: jobs, error }, { data: phases }] = await Promise.all([
    supabase.from("projects").select("id, name, project_number, is_overhead, status")
      .in("status", ["contracted", "in_progress", "audit", "completed"]).order("name"),
    supabase.from("schedule_phases").select("project_id, name, start_date, status")
      .gt("start_date", today).lte("start_date", until.toISOString().slice(0, 10))
      .neq("status", "completed").order("start_date").limit(500),
  ]);
  if (error) throw new Error("Jobs could not load");
  const finished = (status: string) => status === "audit" || status === "completed";
  const all = (jobs ?? []).filter((j) => !isInternalJob(j));
  return [...all.filter((j) => !finished(j.status)), ...all.filter((j) => finished(j.status))].map((j) => {
    if (finished(j.status)) return { id: j.id, name: j.name, project_number: j.project_number, finished: true, upcoming: [] };
    const names = new Set<string>();
    const upcoming = (phases ?? [])
      .filter((p) => p.project_id === j.id && isMaterialStep(p.name))
      .filter((p) => !names.has(p.name) && names.add(p.name))
      .slice(0, 4)
      .map((p) => ({ name: p.name as string, start: p.start_date as string }));
    return { id: j.id, name: j.name, project_number: j.project_number, upcoming };
  });
}

export async function loadCatalog(
  supabase: SupabaseClient,
): Promise<{ catalog: CatalogRow[]; thumbs: Record<string, string> }> {
  const { data, error } = await supabase.from("warehouse_items")
    .select("id, name, category, unit, quantity_on_hand, vendor, photo_path, photo_thumb_path")
    .eq("is_active", true).limit(1000);
  if (error) throw new Error("The shop catalog could not load");
  const rows = data ?? [];
  const thumbs = await signWarehouseThumbs(supabase, rows.filter((r) => r.photo_path || r.photo_thumb_path)).catch(() => ({}));
  return { catalog: rows as CatalogRow[], thumbs };
}

interface OrderRow {
  id: string; order_number: string; project_id: string | null; status: TrackedOrder["status"]; priority: string;
  needed_by: string | null; drop_off: string | null; notes: string | null; spoken_text: string | null;
  to_shop?: boolean | null;
  requested_by: string | null; requested_by_name: string | null; rejection_reason: string | null; created_at: string;
  out_at?: string | null; eta_at?: string | null; delivered_at?: string | null;
  projects: { name: string; address: string | null; city: string | null; latitude: number | string | null; longitude: number | string | null; assigned_pm: string | null } | null;
  material_order_items: {
    id: string; item_id: string | null; catalog_item_id: string | null; item_name: string; quantity: number;
    unit: string; notes: string | null; kind: string | null; store_name: string | null; photo_path: string | null;
    run_status: RunLineStatus; from_project_id?: string | null; created_at: string;
  }[];
}
const ORDER_ROW = "*, projects(name, address, city, latitude, longitude, assigned_pm), material_order_items(*)";

/** Every line with its bin and the best picture we have for it. */
async function withPictures(supabase: SupabaseClient, orders: OrderRow[]): Promise<Map<string, RunLine[]>> {
  const lines = orders.flatMap((o) => o.material_order_items);
  const itemIds = [...new Set(lines.map((l) => l.item_id ?? l.catalog_item_id).filter((v): v is string => !!v))];
  const photoPaths = [...new Set(lines.map((l) => l.photo_path).filter((v): v is string => !!v))];
  const jobIds = [...new Set(lines.map((l) => l.from_project_id).filter((v): v is string => !!v))];
  const [{ data: items }, { data: signed }, { data: jobs }] = await Promise.all([
    itemIds.length
      ? supabase.from("warehouse_items").select("id, location, photo_path, photo_thumb_path").in("id", itemIds)
      : Promise.resolve({ data: [] }),
    photoPaths.length
      ? supabase.storage.from("field-captures").createSignedUrls(photoPaths, 60 * 60 * 12)
      : Promise.resolve({ data: [] }),
    jobIds.length
      ? supabase.from("projects").select("id, name, address, city, latitude, longitude").in("id", jobIds)
      : Promise.resolve({ data: [] }),
  ]);
  const thumbs = await signWarehouseThumbs(supabase, items ?? []).catch(() => ({} as Record<string, string>));
  const bins = new Map((items ?? []).map((i) => [i.id, i.location as string | null]));
  const sites = new Map((jobs ?? []).map((j): [string, JobPlace] => [j.id, {
    id: j.id, name: j.name, address: [j.address, j.city].filter(Boolean).join(", ") || null, place: toPlace(j),
  }]));
  const photos = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return new Map(orders.map((o) => [o.id, [...o.material_order_items]
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map((l) => ({
      id: l.id, orderId: o.id, name: l.item_name, note: l.notes, qty: Number(l.quantity), unit: l.unit, kind: toKind(l.kind),
      source: l.from_project_id ? "job" as const : l.item_id ? "shop" as const : "store" as const,
      from: l.from_project_id
        ? sites.get(l.from_project_id) ?? { id: l.from_project_id, name: "A job", address: null, place: null }
        : null,
      store: l.store_name,
      bin: l.item_id ? bins.get(l.item_id) ?? null : null,
      imageUrl: (l.photo_path && photos.get(l.photo_path)) || thumbs[l.item_id ?? l.catalog_item_id ?? ""] || null,
      status: l.run_status,
    }))]));
}

/** Every order Rick still has to deal with, or only somebody's practice orders. */
export async function loadRun(supabase: SupabaseClient, practiceFor: string | null = null): Promise<RunOrder[]> {
  const all = supabase.from("material_orders").select(ORDER_ROW);
  const { data, error } = await (practiceFor ? all.eq("test_for", practiceFor) : all.is("test_for", null))
    .in("status", ["pending", "approved", "ready"])
    .order("needed_by", { ascending: true, nullsFirst: false }).order("created_at").limit(100);
  if (error) throw new Error("Orders could not load");
  const orders = (data ?? []) as OrderRow[];
  const lines = await withPictures(supabase, orders);
  return orders.map((o) => ({
    id: o.id,
    number: o.order_number,
    projectId: o.project_id,
    job: o.projects?.name ?? "No job",
    address: [o.projects?.address, o.projects?.city].filter(Boolean).join(", ") || null,
    place: toPlace(o.projects),
    toShop: !!o.to_shop,
    requestedBy: o.requested_by_name ?? "Unknown",
    neededBy: o.needed_by,
    urgent: o.priority === "urgent",
    dropOff: o.drop_off ?? o.notes ?? null,
    said: o.spoken_text,
    status: o.status as RunOrder["status"],
    outAt: o.out_at ?? null,
    lines: lines.get(o.id) ?? [],
  }));
}

function toPlace(p: { latitude: number | string | null; longitude: number | string | null } | null): Place | null {
  // Numeric columns can arrive as text.
  if (p?.latitude == null || p.longitude == null) return null;
  const place = { lat: Number(p.latitude), lng: Number(p.longitude) };
  return Number.isFinite(place.lat) && Number.isFinite(place.lng) ? place : null;
}

/** Jobsites Rick can add to a route by hand. */
export async function loadSites(supabase: SupabaseClient): Promise<ExtraStop[]> {
  const { data } = await supabase.from("projects").select("id, name, address, city, latitude, longitude, is_overhead")
    .in("status", ["contracted", "in_progress"]).order("name");
  return (data ?? []).filter((p) => p.address && !isInternalJob(p)).map((p) => ({
    id: p.id, title: p.name, address: [p.address, p.city].filter(Boolean).join(", "), place: toPlace(p),
  }));
}

/** What this person ordered, and for a PM everything ordered for their jobs. Open ones plus the last two weeks. */
export async function loadTracked(
  supabase: SupabaseClient, me: { id: string; role: string | null },
): Promise<TrackedOrder[]> {
  const field = !me.role || me.role === "field";
  const { data: jobs } = field ? { data: [] } : await supabase.from("projects").select("id").eq("assigned_pm", me.id)
    .in("status", ["contracted", "in_progress"]);
  const jobIds = (jobs ?? []).map((j) => j.id as string);
  const since = new Date(Date.now() - 14 * 86400_000).toISOString();
  let query = supabase.from("material_orders").select(ORDER_ROW)
    .or(`status.in.(pending,approved,ready),updated_at.gte.${since}`)
    .order("created_at", { ascending: false }).limit(40);
  query = jobIds.length
    ? query.or(`requested_by.eq.${me.id},project_id.in.(${jobIds.join(",")})`)
    : query.eq("requested_by", me.id);
  const { data, error } = await query;
  if (error) throw new Error("Your orders could not load");
  const orders = (data ?? []) as OrderRow[];
  const pms = [...new Set(orders.map((o) => o.projects?.assigned_pm).filter((v): v is string => !!v))];
  const [lines, { data: people }] = await Promise.all([
    withPictures(supabase, orders),
    pms.length ? supabase.from("profiles").select("id, full_name").in("id", pms) : Promise.resolve({ data: [] }),
  ]);
  const first = new Map((people ?? []).map((p) => [p.id as string, (p.full_name as string | null)?.trim().split(/\s+/)[0] ?? null]));
  return orders.map((o) => ({
    id: o.id, number: o.order_number, job: o.projects?.name ?? "No job", toShop: !!o.to_shop,
    requestedBy: o.requested_by_name ?? "Unknown", mine: o.requested_by === me.id,
    approver: (o.projects?.assigned_pm && first.get(o.projects.assigned_pm)) || null,
    canApprove: !field && o.status === "pending",
    neededBy: o.needed_by, urgent: o.priority === "urgent", dropOff: o.drop_off ?? o.notes ?? null,
    status: o.status, createdAt: o.created_at, outAt: o.out_at ?? null, etaAt: o.eta_at ?? null,
    deliveredAt: o.delivered_at ?? null, reason: o.rejection_reason, lines: lines.get(o.id) ?? [],
  }));
}
