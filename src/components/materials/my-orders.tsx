import { ORDER_STATUS_META } from "@/lib/constants/warehouse";
import { cn, formatDate } from "@/lib/utils";
import type { MaterialOrderWithItems } from "@/types/database";
import { Badge } from "@/components/ui/badge";

/** What this person has ordered and where each order stands. */
export function MyOrders({ orders }: { orders: MaterialOrderWithItems[] }) {
  if (!orders.length) return null;
  return (
    <section className="mx-auto w-full max-w-4xl pb-6 pt-4">
      <h2 className="border-b pb-2 text-lg font-semibold">Your orders</h2>
      <ul className="divide-y">
        {orders.slice(0, 10).map((o) => (
          <li key={o.id} className="py-3">
            <div className="flex items-start gap-3">
              <p className="min-w-0 flex-1 font-medium">{o.projects?.name ?? "No job"}</p>
              <Badge variant="outline" className={cn("shrink-0", ORDER_STATUS_META[o.status].badgeClass)}>{ORDER_STATUS_META[o.status].label}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{o.material_order_items.map((l) => `${l.quantity} ${l.unit === "each" ? "" : `${l.unit} `}${l.item_name}`).join("; ")}</p>
            <p className="text-sm text-muted-foreground">{o.order_number}{o.needed_by && `, needed ${formatDate(o.needed_by)}`}</p>
            {o.status === "rejected" && o.rejection_reason && <p className="text-sm text-destructive">{o.rejection_reason}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
