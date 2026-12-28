import { v } from "@/components/field-feed/tokens";
import { scheduleDateLabel } from "@/lib/crew/schedule-dates";
import type { CrewNextDay } from "@/lib/tomorrow/crew-day";

/** The next work day, right by the clock: which job, what, and who with. */
export function TomorrowCard({ next }: { next: CrewNextDay }) {
  return (
    <section aria-label="Next work day" className="rounded-2xl px-4 py-3.5" style={{ background: v("card"), border: `1px solid ${v("line")}` }}>
      <h2 className="text-[12px] font-medium" style={{ color: v("accent") }}>
        {next.isTomorrow ? "Tomorrow" : scheduleDateLabel(next.day, { weekday: "long", month: "short", day: "numeric" })}
      </h2>
      {next.jobs.map((j) => (
        <div key={j.id} className="mt-1.5">
          <p className="text-[17px] font-semibold" style={{ color: v("ink") }}>{j.job}</p>
          {j.work && <p className="text-[14px]" style={{ color: v("ink") }}>{j.work}</p>}
          {j.with.length > 0 && <p className="text-[13px]" style={{ color: v("muted") }}>With {j.with.join(", ")}</p>}
        </div>
      ))}
    </section>
  );
}
