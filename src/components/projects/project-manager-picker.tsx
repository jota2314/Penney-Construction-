"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, ChevronsUpDown, Loader2, Mail, UserPlus, UserX } from "lucide-react";
import { assignProjectManager, getProjectManagerWorkload } from "@/lib/actions/project-manager";
import { projectManagerChoices } from "@/lib/auth/team-access";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetContent,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

type Member = { id: string; full_name: string | null; email: string; role: string };

const nameOf = (m: Member) => m.full_name?.trim() || m.email;

export function PersonAvatar({ name, active, size }: { name: string; active?: boolean; size?: "sm" | "default" | "lg" }) {
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
  return (
    <Avatar size={size} aria-hidden>
      <AvatarFallback className={cn("text-xs font-semibold", active && "bg-amber-500 text-black")}>{initials}</AvatarFallback>
    </Avatar>
  );
}

export function ProjectManagerPicker({ projectId, assignedPm, members, canEdit }: {
  projectId: string;
  assignedPm: string | null;
  members: Member[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  // undefined = still choosing, null = about to remove the PM
  const [picked, setPicked] = useState<Member | null | undefined>(undefined);
  const [workload, setWorkload] = useState<Awaited<ReturnType<typeof getProjectManagerWorkload>>>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const current = members.find((m) => m.id === assignedPm);

  const box = (
    <>
      {current ? (
        <PersonAvatar name={nameOf(current)} active />
      ) : (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/50">
          <UserPlus className="h-4 w-4" aria-hidden />
        </span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[11px] leading-tight text-muted-foreground">Project manager</span>
        <span className="block truncate text-sm font-medium leading-tight text-foreground">
          {current ? nameOf(current) : canEdit ? "Choose a PM" : "Not assigned"}
        </span>
      </span>
    </>
  );

  if (!canEdit) return <div className="flex w-full items-center gap-2.5 py-1 md:w-56">{box}</div>;

  const changeOpen = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    if (!next) return;
    setPicked(undefined);
    setError(null);
    setNote(null);
    getProjectManagerWorkload().then(setWorkload).catch(() => setWorkload(null));
  };

  const save = () => {
    if (picked === undefined) return;
    const target = picked;
    setError(null);
    startTransition(async () => {
      try {
        const result = await assignProjectManager(projectId, target?.id ?? null);
        if (result.error) {
          setError(result.error);
          return;
        }
        setNote(
          !target ? "PM removed."
            : result.emailed ? `Job email sent to ${target.email}`
            : result.emailed === false ? `${nameOf(target)} is the PM, but the job email did not go out.`
            : null,
        );
        setOpen(false);
        router.refresh();
      } catch {
        setError("Could not save. Please try again.");
      }
    });
  };

  const choices = projectManagerChoices(members, assignedPm);
  const groups = [
    { title: "Project managers", people: choices.filter((m) => m.role === "project_manager") },
    { title: "Office", people: choices.filter((m) => m.role !== "project_manager") },
  ].filter((g) => g.people.length > 0);

  const row = (m: Member) => {
    const isCurrent = m.id === assignedPm;
    const jobs = workload?.openJobs[m.id] ?? 0;
    return (
      <button
        key={m.id}
        type="button"
        disabled={isCurrent}
        aria-current={isCurrent || undefined}
        onClick={() => setPicked(m)}
        className={cn(
          "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors",
          isCurrent ? "bg-amber-500/10" : "hover:bg-muted focus-visible:bg-muted",
        )}
      >
        <PersonAvatar name={nameOf(m)} active={isCurrent} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {nameOf(m)}
            {workload?.me === m.id && <span className="font-normal text-muted-foreground"> (you)</span>}
          </span>
          {workload && (
            <span className="block text-xs text-muted-foreground">
              {jobs === 0 ? "No open jobs" : `${jobs} open ${jobs === 1 ? "job" : "jobs"}`}
            </span>
          )}
        </span>
        {isCurrent && <Check className="h-4 w-4 shrink-0 text-amber-500" aria-label="Current PM" />}
      </button>
    );
  };

  const list = (
    <div className="space-y-3">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{g.title}</p>
          {g.people.map(row)}
        </div>
      ))}
      {assignedPm && (
        <div className="border-t pt-2">
        <button
          type="button"
          onClick={() => setPicked(null)}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted"
        >
          <span className="flex size-8 items-center justify-center"><UserX className="h-4 w-4" aria-hidden /></span>
          Remove PM
        </button>
        </div>
      )}
    </div>
  );

  const confirm = picked !== undefined && (
    <div className="space-y-4 p-2">
      <div className="flex items-center gap-3">
        {picked && <PersonAvatar name={nameOf(picked)} active size="lg" />}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {picked ? `Make ${nameOf(picked)} the PM?` : "Remove the PM from this job?"}
          </p>
          {current && (
            <p className="text-xs text-muted-foreground">
              {picked ? `Replaces ${nameOf(current)}` : `${nameOf(current)} is the PM now`}
            </p>
          )}
        </div>
      </div>
      {picked && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">Sends the job info and latest drawings to {picked.email}{picked.email.toLowerCase() !== "rpenney@penneyconstructioninc.com" && ", with a copy to Ryan"}</span>
        </p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => { setPicked(undefined); setError(null); }}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back
        </Button>
        <Button type="button" className="flex-1" disabled={pending} onClick={save}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {pending ? "Saving…" : picked ? "Assign and send" : "Remove PM"}
        </Button>
      </div>
    </div>
  );

  const triggerClass =
    "flex min-h-12 w-full items-center gap-2.5 rounded-lg border bg-card px-2.5 py-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
  const chevron = <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;

  return (
    <div className="w-full md:w-60">
      {isMobile ? (
        <>
          <button type="button" className={triggerClass} aria-haspopup="dialog" onClick={() => changeOpen(true)}>
            {box}{chevron}
          </button>
          <BottomSheet open={open} onOpenChange={changeOpen}>
            <BottomSheetContent>
              <BottomSheetHeader>
                <BottomSheetTitle>Project manager</BottomSheetTitle>
                <BottomSheetDescription>Who runs this job?</BottomSheetDescription>
              </BottomSheetHeader>
              <BottomSheetBody className="pb-[max(1rem,env(safe-area-inset-bottom))]">{confirm || list}</BottomSheetBody>
            </BottomSheetContent>
          </BottomSheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={changeOpen}>
          <PopoverTrigger className={triggerClass}>{box}{chevron}</PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label="Choose the project manager"
            className="max-h-[min(30rem,var(--radix-popover-content-available-height))] w-80 overflow-y-auto p-2"
          >
            {confirm || list}
          </PopoverContent>
        </Popover>
      )}
      <p aria-live="polite" className={cn("text-xs text-muted-foreground", note && "mt-1")}>{note}</p>
    </div>
  );
}
