import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Header } from "@/components/layout/header";
import { requireAuth } from "@/lib/auth/require-auth";
import { canViewCeoDashboard } from "@/lib/auth/role-access";
import { CloseView, HomeView, JobsView, MoneyInView, MoneyOutView } from "@/components/finances/preview/views";

export const metadata: Metadata = { title: "Finances, new design | Penney Construction" };

/**
 * Design preview of a simpler Finances page. Jorge + Ryan (CEO allowlist, the
 * same gate as the other Jorge-only sections); everyone else is sent back to
 * the current page. Read-only: it reuses the current loaders and links into
 * the existing invoice, bill and Weekly Close workflows for every action.
 */
const VIEWS = [
  { key: "home", label: "Home", title: "Where the money stands", sub: "What is coming in, what is going out, and what needs you." },
  { key: "in", label: "Money in", title: "Money in", sub: "Who owes us, and every payment received." },
  { key: "out", label: "Money out", title: "Money out", sub: "What we are spending now, bills to pay, and every expense." },
  { key: "jobs", label: "Jobs", title: "Jobs", sub: "Contract, cost and profit on every open job." },
  { key: "close", label: "Close", title: "Close the week", sub: "This week in and out, and the checks that keep the numbers right." },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];

async function Safe({ load }: { load: () => Promise<ReactNode> }) {
  try {
    return await load();
  } catch {
    return (
      <p role="alert" className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5 text-sm">
        This view could not load all of its numbers. Refresh to try again. A missing number is not a zero.
      </p>
    );
  }
}

function render(key: ViewKey, tab?: string) {
  switch (key) {
    case "home": return <Safe load={HomeView} />;
    case "in": return <Safe load={() => MoneyInView({ tab })} />;
    case "out": return <Safe load={() => MoneyOutView({ tab })} />;
    case "jobs": return <Safe load={JobsView} />;
    case "close": return <Safe load={CloseView} />;
  }
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading" className="space-y-6">
      <div className="h-40 animate-pulse rounded-2xl bg-muted/50" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="h-80 animate-pulse rounded-2xl bg-muted/50" />
        <div className="h-80 animate-pulse rounded-2xl bg-muted/50" />
      </div>
    </div>
  );
}

export default async function FinancePreviewPage({ searchParams }: { searchParams: Promise<{ view?: string; tab?: string }> }) {
  const user = await requireAuth();
  if (!canViewCeoDashboard(user.email)) redirect("/finances");
  const params = await searchParams;
  const current = VIEWS.find((v) => v.key === params.view) ?? VIEWS[0];
  const today = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric",
  }).format(new Date());

  return (
    <>
      <Header title="Finances" backHref="/finances" />
      <div className="font-[family-name:var(--font-archivo)]">
        <div className="border-b bg-muted/30">
          <p className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 text-[13px] text-muted-foreground sm:px-6 lg:px-8">
            <span>New design preview. Only Jorge and Ryan can see this page. Same live numbers as the current one.</span>
            <Link href="/finances" className="font-semibold text-foreground underline underline-offset-4">Back to the current Finances</Link>
          </p>
        </div>
        <main className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 pb-24 sm:p-6 lg:p-8">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div className="min-w-0">
              <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{current.title}</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">{current.sub} {today}.</p>
            </div>
            <nav aria-label="Finance views" className="flex max-w-full gap-1 overflow-x-auto rounded-full border bg-card p-1 [scrollbar-width:none]">
              {VIEWS.map((v) => {
                const active = v.key === current.key;
                return (
                  <Link key={v.key} href={v.key === "home" ? "/finances/preview" : `/finances/preview?view=${v.key}`}
                    aria-current={active ? "page" : undefined}
                    className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                    }`}>
                    {v.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <Suspense key={`${current.key}:${params.tab ?? ""}`} fallback={<Skeleton />}>
            {render(current.key, params.tab)}
          </Suspense>
        </main>
      </div>
    </>
  );
}
