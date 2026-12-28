import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { RunBoard } from "@/components/materials/run-board";
import { approveRunOrder, deliverRunOrder, markRunLine } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadRun } from "@/lib/materials/load";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Rick's Run | Penney Construction" };

export default async function RunPage() {
  const user = await requireAuth();
  if (!canUseTalkToOrder(user.realProfile?.email)) notFound();
  const orders = await loadRun(await createClient());
  return (
    <>
      <Header title="Rick's Run" backHref="/warehouse" />
      <div className="flex-1 overflow-auto p-4 sm:p-6">
        <RunBoard
          orders={orders} canApprove={!!user.profile?.role && user.profile.role !== "field"}
          onMark={markRunLine} onApprove={approveRunOrder} onDeliver={deliverRunOrder}
        />
      </div>
    </>
  );
}
