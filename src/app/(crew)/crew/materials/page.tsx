import { getActiveProjectsList, getMyMaterialOrders, getWarehouseItems } from "@/lib/actions/warehouse";
import { sendTalkOrder } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { MyOrders } from "@/components/materials/my-orders";
import { CrewMaterials } from "@/components/crew/crew-materials";
import { TalkToOrder } from "@/components/materials/talk-to-order";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadJobs } from "@/lib/materials/load";
import { createClient } from "@/lib/supabase/server";

export default async function CrewMaterialsPage() {
  const user = await requireAuth();
  if (canUseTalkToOrder(user.realProfile?.email)) {
    const [jobs, orders] = await Promise.all([loadJobs(await createClient()), getMyMaterialOrders()]);
    return (
      <div className="px-4 pt-4">
        <TalkToOrder jobs={jobs} onSend={sendTalkOrder} firstName={user.profile?.full_name?.trim().split(/\s+/)[0]} />
        <MyOrders orders={orders} />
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
