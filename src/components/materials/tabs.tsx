import { cn } from "@/lib/utils";

export function Tabs<T extends string>({ value, onChange, tabs }: {
  value: T; onChange: (value: T) => void; tabs: { value: T; label: string; count?: number; alert?: boolean }[];
}) {
  return (
    <div role="group" aria-label="View" className="mb-6 flex border-b">
      {tabs.map((t) => (
        <button
          key={t.value} type="button" aria-pressed={value === t.value} onClick={() => onChange(t.value)}
          className={cn("-mb-px flex h-12 flex-1 items-center justify-center gap-2 border-b-[3px] text-base font-semibold sm:flex-none sm:px-6",
            value === t.value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
        >
          {t.label}
          {!!t.count && <span className={cn("min-w-6 rounded-full px-1.5 text-sm leading-6 tabular-nums", t.alert ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
