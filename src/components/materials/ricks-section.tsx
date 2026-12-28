"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BuyAhead } from "./buy-ahead";
import { RunBoard } from "./run-board";
import { Tabs } from "./tabs";

type Props = React.ComponentProps<typeof RunBoard> & Pick<React.ComponentProps<typeof BuyAhead>, "onSend"> & { canAsk: boolean };

/** Rick's own section: today's run, and what to buy before anybody asks. */
export function RicksSection({ onSend, canAsk, ...run }: Props) {
  const [tab, setTab] = useState<"run" | "ahead">("run");
  const router = useRouter();
  // New orders land while the page is open.
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") router.refresh(); };
    const timer = window.setInterval(look, 60_000);
    document.addEventListener("visibilitychange", look);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [router]);
  return (
    <div className="mx-auto w-full max-w-6xl">
      {canAsk && <Tabs value={tab} onChange={setTab} tabs={[{ value: "run", label: "Today's run", count: run.orders.length }, { value: "ahead", label: "Buy ahead" }]} />}
      {/* Both stay mounted, so a question or a half-counted order survives a look at the route. */}
      <div hidden={tab !== "run"}><RunBoard {...run} /></div>
      <div hidden={tab !== "ahead"}><BuyAhead onSend={onSend} /></div>
    </div>
  );
}
