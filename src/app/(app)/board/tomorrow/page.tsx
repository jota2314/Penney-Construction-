import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/header";
import { TomorrowCheckin } from "@/components/tomorrow/tomorrow-checkin";
import { requireAuth } from "@/lib/auth/require-auth";
import { isJorge } from "@/lib/auth/role-access";
import { getTomorrow } from "@/lib/actions/tomorrow";

export const metadata: Metadata = { title: "Tomorrow | Penney Construction" };

/** Where the evening alert lands: the next work day, one card per job. */
export default async function TomorrowPage() {
  const user = await requireAuth();
  const data = await getTomorrow();
  if (!data) notFound();
  return (
    <>
      <Header title="Tomorrow" backHref="/board" />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-28">
        {isJorge(user.profile?.email ?? user.email) && (
          <p className="mx-auto mb-3 w-full max-w-xl text-sm"><Link href="/board/calls" className="font-medium underline underline-offset-4">Schedule calls</Link></p>
        )}
        <TomorrowCheckin data={data} />
      </div>
    </>
  );
}
