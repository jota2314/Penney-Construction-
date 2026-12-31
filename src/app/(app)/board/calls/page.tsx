import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ScheduleCalls } from "@/components/calls/schedule-calls";
import { Header } from "@/components/layout/header";
import { getScheduleCalls } from "@/lib/actions/schedule-calls";
import { requireAuth } from "@/lib/auth/require-auth";

export const metadata: Metadata = { title: "Schedule calls | Penney Construction" };
/** The button goes over every job before it dials. */
export const maxDuration = 300;

/** The scheduling agent's phone: who it calls, and what they said. Jorge only. */
export default async function ScheduleCallsPage() {
  await requireAuth();
  const data = await getScheduleCalls();
  if (!data) notFound();
  return (
    <>
      <Header title="Schedule calls" backHref="/board/tomorrow" />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-28">
        <ScheduleCalls data={data} />
      </div>
    </>
  );
}
