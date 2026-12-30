"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { JobOption, OrderDraft, TrackedOrder } from "@/lib/materials/types";
import { OrderTracker } from "./order-tracker";
import { Tabs } from "./tabs";
import { TalkToOrder } from "./talk-to-order";

const REFRESH_MS = 30_000;

/** Ordering and following an order, side by side. The crew app and the office app both use it. */
export function OrderHub({ jobs, orders, initialJobId, firstName, start, onSend, onApprove }: {
  jobs: JobOption[]; orders: TrackedOrder[]; initialJobId?: string | null; firstName?: string | null; start: "new" | "orders";
  onSend: (order: { projectId: string; said: string; draft: OrderDraft }) => Promise<{ number?: string; waitingOnPm?: boolean; alsoWithRick?: boolean; error?: string }>;
  onApprove: (id: string) => Promise<{ error?: string }>;
}) {
  const [tab, setTab] = useState(start);
  const router = useRouter();
  const open = orders.filter((o) => ["pending", "approved", "ready"].includes(o.status));

  // Somebody is watching the truck: keep it honest without them pulling to refresh.
  useEffect(() => {
    if (tab !== "orders") return;
    const look = () => { if (document.visibilityState === "visible") router.refresh(); };
    const timer = window.setInterval(look, REFRESH_MS);
    document.addEventListener("visibilitychange", look);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [tab, router]);

  return (
    <div className="mx-auto w-full max-w-5xl">
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: "new", label: "New" },
        { value: "orders", label: "Where is it?", count: open.length, alert: open.some((o) => o.canApprove) },
      ]} />
      {/* Stays mounted, so looking at an order does not lose the one being talked through. */}
      <div hidden={tab !== "new"}><TalkToOrder jobs={jobs} initialJobId={initialJobId} firstName={firstName} onSend={onSend} onTrack={() => { setTab("orders"); router.refresh(); }} /></div>
      {tab === "orders" && <OrderTracker orders={orders} onApprove={onApprove} onNew={() => setTab("new")} />}
    </div>
  );
}
