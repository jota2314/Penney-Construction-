"use client";

import { Bot, CalendarPlus, Camera, ListChecks, ListPlus, Loader2, Megaphone, Plus, ReceiptText, Truck, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PCC_TOKENS } from "@/components/field-feed/tokens";
import { hideRobot, useRobotHidden } from "@/components/robot/robot-spot";
import type { ScheduleProjectOption } from "@/components/schedule/project-picker";
import { BottomSheet, BottomSheetBody, BottomSheetContent, BottomSheetDescription, BottomSheetHeader, BottomSheetTitle } from "@/components/ui/bottom-sheet";
import type { ClockInJob } from "@/lib/actions/daily-logs";
import { getScheduleProjectOptions } from "@/lib/actions/schedule";
import { canAccessPath, type AccessViewer } from "@/lib/auth/role-access";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

// Every page carries the + button, so each form loads only when it is picked.
const JobClockInSheet = dynamic(() => import("@/components/field-feed/job-clock-in-sheet").then((m) => m.JobClockInSheet), { ssr: false });
const CompanyPostComposer = dynamic(() => import("@/components/field-feed/company-post-composer").then((m) => m.CompanyPostComposer), { ssr: false });
const BillDrop = dynamic(() => import("@/components/invoices/bill-drop").then((m) => m.BillDrop), { ssr: false });
const ScheduleQuickAddSheet = dynamic(() => import("@/components/schedule/schedule-quick-add-sheet").then((m) => m.ScheduleQuickAddSheet), { ssr: false });

const OPEN = "open-quick-add";
type Form = "log" | "bill" | "punch" | "schedule" | "post";
type Row = { icon: LucideIcon; title: string; help: string; form?: Form; url?: string; act?: () => void };

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

/** The + button: round in the middle of the phone's bar, wide at the top of the computer's side menu. */
export function QuickAddButton({ wide = false }: { wide?: boolean }) {
  return (
    <button
      type="button"
      aria-label="Add something"
      aria-haspopup="dialog"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent(OPEN, { detail: wide ? { left: r.right + 12, top: r.top } : null }));
      }}
      className={cn(
        "flex items-center justify-center bg-gradient-to-br from-amber-500 to-amber-700 text-white transition-transform",
        wide ? "h-10 w-full gap-2 rounded-lg text-sm font-semibold hover:brightness-110 active:scale-[0.98]" : "-mt-5 h-14 w-14 rounded-full shadow-lg shadow-amber-600/40 active:scale-90",
      )}
    >
      <Plus className={wide ? "h-[18px] w-[18px]" : "h-7 w-7"} strokeWidth={2.5} />
      {wide && <span className="group-data-[collapsible=icon]:hidden">New</span>}
    </button>
  );
}

/**
 * What the + button opens: the forms the team already has, one tap away from any screen. On a job's page the
 * daily log, punch list, schedule and order start on that job. Rendered once, in the app layout.
 */
export function QuickAdd({ viewer, authorName, robot = false }: { viewer: AccessViewer; authorName?: string; /** They have the robot, so it can be brought back from here. */ robot?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const robotHidden = useRobotHidden();
  const jobId = pathname.match(/^\/projects\/([0-9a-f-]{36})/)?.[1];
  const [menu, setMenu] = useState<{ left?: number; top?: number } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [job, setJob] = useState<ClockInJob | undefined>();
  const [projects, setProjects] = useState<ScheduleProjectOption[]>([]);
  const [loading, setLoading] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  /** A form still loading when the menu is closed must not pop up later. */
  const asked = useRef(0);

  const close = useCallback(() => { asked.current++; setMenu(null); setLoading(null); setError(""); }, []);
  useEffect(() => {
    const open = (e: Event) => { setError(""); setMenu((e as CustomEvent).detail ?? {}); };
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, []);
  useEffect(() => {
    if (!menu) return;
    panel.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, menu]);

  async function start(next: Form) {
    const mine = ++asked.current;
    setLoading(next); setError("");
    try {
      if (next === "schedule") {
        const rows = await getScheduleProjectOptions();
        if (mine !== asked.current) return;
        setProjects(rows);
      }
      if (next === "log" || next === "punch") {
        const { data } = jobId
          ? await createClient().from("projects").select("id, name, project_number, address, city, state, latitude, longitude").eq("id", jobId).maybeSingle()
          : { data: null };
        if (mine !== asked.current) return;
        setJob((data as ClockInJob | null) ?? undefined);
      }
      setForm(next); setMenu(null);
    } catch {
      if (mine === asked.current) setError("That didn't load. Check your connection and tap it again.");
    } finally {
      if (mine === asked.current) setLoading(null);
    }
  }
  const done = () => setForm(null);

  const rows: Row[] = [
    { icon: Camera, title: "Daily log", help: "Photos and what got done", form: "log" },
    { icon: ReceiptText, title: "Receipt or bill", help: "Take a picture and it finds the job", form: "bill" },
    ...(canAccessPath(viewer, "/warehouse/order") ? [{ icon: Truck, title: "Send Rick", help: "Order it or have it picked up", url: `/warehouse/order${jobId ? `?job=${jobId}` : ""}` }] : []),
    { icon: ListChecks, title: "Punch list", help: "Say it or type it", form: "punch" },
    ...(canAccessPath(viewer, "/board") ? [{ icon: CalendarPlus, title: "Add to schedule", help: "Put work on a job's dates", form: "schedule" as const }] : []),
    { icon: ListPlus, title: "To-do", help: "Something to remember", url: "/command-center/todos?new=1" },
    { icon: Megaphone, title: "Company update", help: "Tell the whole team", form: "post" },
    ...(robot && robotHidden ? [{ icon: Bot, title: "Show the robot", help: "Put it back on the screen", act: () => { hideRobot(false); close(); } }] : []),
  ];
  const look = "flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-muted active:bg-muted disabled:opacity-60";

  return (
    <div style={PCC_TOKENS}>
      {menu && (
        <div className="fixed inset-0 z-[45] bg-black/60 md:bg-black/20" onClick={close}>
          <div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Add something" onClick={(e) => e.stopPropagation()}
            style={menu.left === undefined ? undefined : { left: menu.left, top: menu.top, maxHeight: `calc(100dvh - ${menu.top}px - 1rem)` }}
            className={cn("absolute overflow-y-auto rounded-2xl border bg-card p-2 text-card-foreground shadow-2xl outline-none", menu.left === undefined ? "inset-x-3 bottom-[calc(6rem+env(safe-area-inset-bottom))] max-h-[calc(100dvh-7rem)]" : "w-80")}
          >
            <p className="px-3 pb-1 pt-2 text-base font-semibold">Add something</p>
            {error && <p role="alert" className="mx-3 my-1 text-sm text-destructive">{error}</p>}
            {rows.map(({ icon: Icon, title, help, form: f, url, act }) => {
              const inside = (
                <>
                  <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">{f && loading === f ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}</span>
                  <span className="min-w-0"><span className="block text-[15px] font-medium">{title}</span><span className="block text-[13px] text-muted-foreground">{help}</span></span>
                </>
              );
              return url
                ? <Link key={title} href={url} onClick={close} className={look}>{inside}</Link>
                : <button key={title} type="button" disabled={loading !== null} onClick={act ?? (() => void start(f!))} className={look}>{inside}</button>;
            })}
          </div>
        </div>
      )}

      {(form === "log" || form === "punch") && <JobClockInSheet intent={form === "log" ? "update" : "punch"} initialJob={job} onClose={done} />}
      {form === "post" && <CompanyPostComposer open authorName={authorName} onOpenChange={(open) => { if (!open) done(); }} onPosted={() => router.refresh()} />}
      {form === "schedule" && (
        <ScheduleQuickAddSheet open onOpenChange={(open) => { if (!open) done(); }} projects={projects} initialProjectId={projects.some((p) => p.id === jobId) ? jobId : undefined} defaultDate={today()} onCreated={() => router.refresh()} />
      )}
      {/* The Command Center's own bill form, so a bill is read, checked for doubles and filed the same way from here. */}
      <BottomSheet open={form === "bill"} onOpenChange={(open) => { if (!open) done(); }}>
        <BottomSheetContent>
          <BottomSheetHeader>
            <BottomSheetTitle>Receipt or bill</BottomSheetTitle>
            <BottomSheetDescription>Take a picture or pick a file.</BottomSheetDescription>
          </BottomSheetHeader>
          <BottomSheetBody><div style={PCC_TOKENS}><BillDrop onFiled={() => router.refresh()} /></div></BottomSheetBody>
        </BottomSheetContent>
      </BottomSheet>
    </div>
  );
}
