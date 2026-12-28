import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { RicksSection } from "@/components/materials/ricks-section";
import { approveRunOrder, deliverRunOrder, markRunLine, sendTalkOrder, startRun } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { crewToday } from "@/lib/crew/schedule-dates";
import { loadRun, loadSites } from "@/lib/materials/load";
import { warehouseIntelligenceAccess } from "@/lib/warehouse/intelligence-server";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Rick's Run | Penney Construction" };

export default async function RunPage() {
  const user = await requireAuth();
  if (!canUseTalkToOrder(user.realProfile?.email)) notFound();
  // The run is the warehouse's. The crew follows its own orders on the Order tab.
  if (!user.profile?.role || user.profile.role === "field") notFound();
  const db = await createClient();
  const [orders, sites, helper] = await Promise.all([loadRun(db), loadSites(db), warehouseIntelligenceAccess()]);
  const today = crewToday();
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return (
    <>
      <Header title="Rick's Run" backHref="/warehouse" />
      <div className="flex-1 overflow-auto px-4 pb-6 pt-1 sm:px-6">
        <RicksSection
          orders={orders} sites={sites} today={today} tomorrow={next.toISOString().slice(0, 10)} canAsk={!!helper}
          onMark={markRunLine} onApprove={approveRunOrder} onDeliver={deliverRunOrder} onStart={startRun} onSend={sendTalkOrder}
        />
      </div>
    </>
  );
}
