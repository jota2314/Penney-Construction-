import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { OrderHub } from "@/components/materials/order-hub";
import { approveRunOrder, sendTalkOrder } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadJobs, loadTracked } from "@/lib/materials/load";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Order Materials | Penney Construction" };

export default async function TalkToOrderPage({ searchParams }: { searchParams: Promise<{ job?: string; see?: string }> }) {
  const user = await requireAuth();
  if (!canUseTalkToOrder(user.realProfile?.email)) notFound();
  const db = await createClient();
  const [jobs, orders, { job, see }] = await Promise.all([
    loadJobs(db), loadTracked(db, { id: user.id, role: user.profile?.role ?? null }), searchParams,
  ]);
  return (
    <>
      <Header title="Order Materials" backHref="/warehouse" />
      <div className="flex-1 overflow-auto px-4 pb-6 pt-1 sm:px-6">
        <OrderHub
          jobs={jobs} orders={orders} start={see === "orders" ? "orders" : "new"} onSend={sendTalkOrder} onApprove={approveRunOrder}
          initialJobId={jobs.some((j) => j.id === job) ? job : null}
          firstName={user.profile?.full_name?.trim().split(/\s+/)[0]}
        />
      </div>
    </>
  );
}
