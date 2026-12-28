import { getActiveProjectsList, getMyMaterialOrders, getWarehouseItems } from "@/lib/actions/warehouse";
import { approveRunOrder, sendTalkOrder } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { OrderHub } from "@/components/materials/order-hub";
import { CrewMaterials } from "@/components/crew/crew-materials";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadJobs, loadTracked } from "@/lib/materials/load";
import { createClient } from "@/lib/supabase/server";

export default async function CrewMaterialsPage({ searchParams }: { searchParams: Promise<{ see?: string }> }) {
  const user = await requireAuth();
  if (canUseTalkToOrder(user.realProfile?.email)) {
    const db = await createClient();
    const [jobs, orders, { see }] = await Promise.all([
      loadJobs(db), loadTracked(db, { id: user.id, role: user.profile?.role ?? null }), searchParams,
    ]);
    return (
      <div className="px-4">
        <OrderHub
          jobs={jobs} orders={orders} start={see === "orders" ? "orders" : "new"} onSend={sendTalkOrder} onApprove={approveRunOrder}
          firstName={user.profile?.full_name?.trim().split(/\s+/)[0]}
        />
      </div>
    );
  }
  const [items, projects, myOrders] = await Promise.all([
    getWarehouseItems(),
    getActiveProjectsList(),
    getMyMaterialOrders(),
  ]);

  return (
    <div className="px-4 pt-4">
      <CrewMaterials items={items} projects={projects} myOrders={myOrders} />
    </div>
  );
}
