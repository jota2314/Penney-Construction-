import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { TomorrowCheckin } from "@/components/tomorrow/tomorrow-checkin";
import { requireAuth } from "@/lib/auth/require-auth";
import { getTomorrow } from "@/lib/actions/tomorrow";

export const metadata: Metadata = { title: "Tomorrow | Penney Construction" };

/** Where the evening alert lands: the next work day, one card per job. */
export default async function TomorrowPage() {
  await requireAuth();
  const data = await getTomorrow();
  if (!data) notFound();
  return (
    <>
      <Header title="Tomorrow" backHref="/board" />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-28">
        <TomorrowCheckin data={data} />
      </div>
    </>
  );
}
