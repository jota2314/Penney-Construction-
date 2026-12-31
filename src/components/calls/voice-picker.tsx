"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hearVoice, pickVoice } from "@/lib/actions/schedule-calls";
import { VOICES } from "@/lib/calls/voices";
import { cn } from "@/lib/utils";

/** He hears a voice on his own phone first, then gives it to the agent. */
export function VoicePicker({ current, ready }: { current: string; ready: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const run = (act: () => Promise<{ error: string | null }>, ok: string) => start(async () => {
    try { const r = await act(); setMessage(r.error ?? ok); if (!r.error) router.refresh(); } catch { setMessage("Lost the connection. Try once more."); }
  });
  return (
    <section aria-labelledby="voices">
      <h2 id="voices" className="text-xl font-bold">His voice</h2>
      <p className="mt-1 min-h-5 text-sm text-muted-foreground" role="status">{message ?? "Hear it calls only your phone. Use it changes his voice for everybody."}</p>
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
        {VOICES.map((v) => {
          const on = v.id === current;
          return (
            <li key={v.id} className="flex min-h-14 items-center gap-2 border-t border-border py-2">
              <div className="min-w-0 flex-1">
                <p className={cn("font-semibold", on && "text-primary")}>{v.name}</p>
                <p className="text-sm text-muted-foreground">{v.like}</p>
              </div>
              <Button size="sm" variant="outline" className="h-10" disabled={busy || !ready} aria-label={`Hear ${v.name}`} onClick={() => run(() => hearVoice(v.id), `${v.name} is calling your phone.`)}><Phone className="mr-1.5 h-4 w-4" aria-hidden />Hear it</Button>
              {on ? <span className="flex h-10 w-20 items-center justify-center gap-1 text-sm font-semibold text-primary"><Check className="h-4 w-4" aria-hidden />In use</span>
                : <Button size="sm" variant="ghost" className="h-10 w-20" disabled={busy} aria-label={`Use ${v.name}`} onClick={() => run(() => pickVoice(v.id), `He sounds like ${v.name} now.`)}>Use it</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
