import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { TalkToOrder } from "@/components/materials/talk-to-order";
import { sendTalkOrder } from "@/lib/actions/material-talk";
import { requireAuth } from "@/lib/auth/require-auth";
import { canUseTalkToOrder } from "@/lib/materials/access";
import { loadJobs } from "@/lib/materials/load";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Order Materials | Penney Construction" };

export default async function TalkToOrderPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const user = await requireAuth();
  if (!canUseTalkToOrder(user.realProfile?.email)) notFound();
  const [jobs, { job }] = await Promise.all([loadJobs(await createClient()), searchParams]);
  return (
    <>
      <Header title="Order Materials" backHref="/warehouse" />
      <div className="flex-1 overflow-auto p-4 sm:p-6">
        <TalkToOrder
          jobs={jobs} onSend={sendTalkOrder}
          initialJobId={jobs.some((j) => j.id === job) ? job : null}
          firstName={user.profile?.full_name?.trim().split(/\s+/)[0]}
        />
      </div>
    </>
  );
}
