"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarOff,
  Check,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Eraser,
  Loader2,
  HelpCircle,
  MoreHorizontal,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  assignCrewCells,
  clearCrewCells,
  confirmCrewDay,
  moveCrewAssignment,
  type CrewCellRef,
} from "@/lib/actions/crew-board";
import type {
  CrewBoardData,
  CrewCell,
  CrewDay,
  CrewPerson,
  CrewProjectOption,
} from "@/lib/board/crew-board-data";
import { dayChips, jobLabels, type ChipState, type DayChip } from "@/lib/board/day-chips";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CrewDayDialog } from "./crew-day-dialog";
import { JobPicker } from "./crew-job-picker";
import { CrewMasterPhasePicker } from "./crew-master-phase-picker";
import { clipFrom, longDate, movable, shortJob, type CrewClip } from "./crew-helpers";

/**
 * The crew board — people down the side, days across, as one continuous grid.
 *
 * Built for speed:
 *   drag a job from the tray onto a day          → they're on it
 *   drag across days / people, then pick a job   → the whole block is filled
 *   drag a chip to another day or person         → moved
 *   hold ⌥ / Ctrl while dropping                 → copied instead
 *   tap a day                                    → see it, edit it, add another
 *   double-click a chip (or hover + Ctrl/⌘C)     → copy it; every day you click
 *                                                  after that gets it pasted
 *   hover + Ctrl/⌘V, or a picked block + ⌘V      → paste there
 *
 * A person can carry two or three jobs on one day; each is its own chip.
 * Each job shows once per day (lib/board/day-chips.ts). Solid is confirmed and
 * on the worker's phone; dashed is planned and not confirmed. Days with hours on them
 * show where the person really was.
 *
 * A step of the job's own schedule spans days and people this grid can't see,
 * so it is changed on the job; dragging it here says so.
 */

const DAY_MIN_W = 116;
const MAX_CHIPS = 3;

interface Props {
  data: CrewBoardData;
  onOpenJob: (projectId: string) => void;
}

interface CellPos {
  p: number;
  d: number;
}

type DragPayload =
  | { kind: "chip"; cell: CrewCell; members: CrewCell[]; person: CrewPerson; date: string }
  | { kind: "job"; project: CrewProjectOption };

interface Pending {
  adds: Record<string, CrewCell[]>;
  hides: Set<string>;
}

interface OpenDay { person: CrewPerson; projectId: string; projectName: string; task: string }

/** 0 our crew, 1 subs, 2 lumberyards and dumpsters. */
const groupOf = (p: CrewPerson) => (p.kind === "employee" ? 0 : p.supplier ? 2 : 1);
const GROUP_NAME = ["Our crew", "Subs", "Deliveries and dumpsters"];

const EMPTY_PENDING: Pending = { adds: {}, hides: new Set() };

// Sub rows added by hand stay on this computer's board ("+ Sub row") until
// unpinned, so a sub doesn't vanish between adding the row and booking him.
// Stored per browser; a blocked localStorage falls back to this tab's memory.
const PINNED_SUBS_KEY = "penney:crew-board:sub-rows";
const PINNED_SUBS_EVENT = "penney:crew-board-sub-rows";
let pinnedSubsMemory = "[]";

function subscribePinnedSubs(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(PINNED_SUBS_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(PINNED_SUBS_EVENT, onChange);
  };
}

function pinnedSubsSnapshot(): string {
  try {
    return window.localStorage.getItem(PINNED_SUBS_KEY) ?? pinnedSubsMemory;
  } catch {
    return pinnedSubsMemory;
  }
}

function savePinnedSubs(ids: string[]) {
  pinnedSubsMemory = JSON.stringify(Array.from(new Set(ids)));
  try {
    window.localStorage.setItem(PINNED_SUBS_KEY, pinnedSubsMemory);
  } catch {
    /* private window or blocked storage: memory only */
  }
  window.dispatchEvent(new Event(PINNED_SUBS_EVENT));
}

function parsePinnedSubs(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function cellKey(person: CrewPerson, date: string) {
  return `${person.key}|${date}`;
}

export function BoardCrew({ data, onOpenJob }: Props) {
  const router = useRouter();
  const [pendingRefresh, startRefresh] = useTransition();

  const [weeksShown, setWeeksShown] = useState(2);
  const maxFrom = Math.max(0, data.weeks.length - weeksShown);
  const [from, setFrom] = useState(Math.min(data.thisWeekIndex, maxFrom));
  const [showWeekends, setShowWeekends] = useState(false);
  const [confirmNew, setConfirmNew] = useState(true);
  const [query, setQuery] = useState("");
  const [jobQuery, setJobQuery] = useState("");
  const [trayOpen, setTrayOpen] = useState(false);
  const names = useMemo(() => new Set(data.names), [data.names]);
  const labels = useMemo(() => jobLabels(data.projects), [data.projects]);
  // On a screen too small for the whole week, start at today.
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = grid.current, today = box?.querySelector<HTMLElement>("[data-today]"), who = box?.querySelector<HTMLElement>("thead th");
    if (!box || !today || !who) return;
    const t = today.getBoundingClientRect();
    if (t.right > box.getBoundingClientRect().right) box.scrollLeft += t.left - who.getBoundingClientRect().right;
  }, []);
  const pinnedRaw = useSyncExternalStore(subscribePinnedSubs, pinnedSubsSnapshot, () => "[]");
  const pinnedSubIds = useMemo(() => parsePinnedSubs(pinnedRaw), [pinnedRaw]);
  const extraSubs = useMemo<CrewPerson[]>(() => {
    const byId = new Map(data.subs.map((s) => [s.id, s]));
    return pinnedSubIds.flatMap((id) => {
      const s = byId.get(id);
      return s ? [{ key: `sub:${s.id}`, kind: "sub" as const, id: s.id, name: s.name, title: null }] : [];
    });
  }, [pinnedSubIds, data.subs]);
  const [editing, setEditing] = useState<{ person: CrewPerson; date: string } | null>(null);
  const [addingSub, setAddingSub] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(0);
  const [pending, setPending] = useState<Pending>(EMPTY_PENDING);
  const working = busy > 0 || pendingRefresh;

  // Drag-and-drop
  const dragRef = useRef<DragPayload | null>(null);
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [copyMode, setCopyMode] = useState(false);

  // Block selection
  const [sel, setSel] = useState<{ a: CellPos; b: CellPos } | null>(null);
  const selecting = useRef<{ a: CellPos; moved: boolean } | null>(null);
  /** The press that let go of a picked block shouldn't also open a day. */
  const suppressClick = useRef(false);
  const [blockJob, setBlockJob] = useState("");
  const [blockScope, setBlockScope] = useState("");
  const [blockMasterPhaseId, setBlockMasterPhaseId] = useState<string | null | undefined>(undefined);

  // Copy & paste
  const [clip, setClip] = useState<CrewClip | null>(null);
  /** The day under the mouse — Ctrl/⌘C copies from it, Ctrl/⌘V pastes into it. */
  const hoverRef = useRef<{ person: CrewPerson; date: string } | null>(null);
  /** A click on a chip waits a beat, in case it's the first half of a double-click. */
  const clickTimer = useRef<number | null>(null);

  // A fresh payload from the server replaces every optimistic chip.
  useEffect(() => {

    setPending(EMPTY_PENDING);
  }, [data]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const people = useMemo(() => {
    const seen = new Set(data.people.map((p) => p.key));
    return [...data.people, ...extraSubs.filter((p) => !seen.has(p.key))];
  }, [data.people, extraSubs]);

  const subChoices = useMemo(() => {
    const onBoard = new Set(people.filter((p) => p.kind === "sub").map((p) => p.id));
    return data.subs.filter((s) => !onBoard.has(s.id));
  }, [data.subs, people]);

  const visiblePeople = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Our crew, then subs by who is here soonest, then deliveries.
    const soonest = (p: CrewPerson) =>
      Object.keys({ ...data.cells[p.key], ...data.actualWork?.[p.key] }).filter((d) => d >= data.todayStr).sort()[0] ?? "9";
    return people
      .filter((person) => `${person.name} ${person.title ?? ""}`.toLowerCase().includes(q))
      .map((p) => ({ p, group: groupOf(p), first: p.kind === "sub" ? soonest(p) : "" }))
      .sort((a, b) => a.group - b.group || a.first.localeCompare(b.first) || (a.p.kind === "sub" ? a.p.name.localeCompare(b.p.name) : 0))
      .map((x) => x.p);
  }, [people, query, data.cells, data.actualWork, data.todayStr]);

  const weeks = useMemo(() => data.weeks.slice(from, from + weeksShown), [data.weeks, from, weeksShown]);
  const days = useMemo(
    () => weeks.flatMap((w) => w.days).filter((d) => showWeekends || !d.isWeekend),
    [weeks, showWeekends],
  );
  const rangeLabel = weeks.length
    ? `${weeks[0].label}${weeks.length > 1 ? ` → ${weeks[weeks.length - 1].label}` : ""}`
    : "";

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const trayJobs = useMemo(() => {
    const q = jobQuery.trim().toLowerCase();
    return data.projects.filter(
      (p) => !q || `${p.name} ${p.projectNumber} ${p.shortNumber}`.toLowerCase().includes(q),
    );
  }, [data.projects, jobQuery]);

  const cellsFor = useCallback(
    (person: CrewPerson, date: string) => {
      const base = (data.cells[person.key]?.[date] ?? []).filter(
        (c) => !pending.hides.has(`${c.phaseId}|${person.key}|${date}`),
      );
      return [...base, ...(pending.adds[cellKey(person, date)] ?? [])];
    },
    [data.cells, pending],
  );

  // What the "confirm" button over a day will confirm: exactly the dashed ones shown under it.
  const openByDay = useMemo(() => {
    const out = new Map<string, OpenDay[]>();
    for (const d of days) {
      if (d.isPast || d.holiday?.closed) continue;
      const list = visiblePeople.flatMap((person) =>
        dayChips(data.cells[person.key]?.[d.str] ?? [], [], { isPast: false, isToday: false }, person, names)
          .filter((c) => c.state === "open" && c.cell?.source === "board" && c.projectId)
          .map((c) => ({ person, projectId: c.projectId as string, projectName: c.projectName, task: c.task })),
      );
      if (list.length) out.set(d.str, list);
    }
    return out;
  }, [visiblePeople, days, data.cells, names]);

  // ── Running server work ────────────────────────────────────────

  const run = useCallback(
    async (work: () => Promise<{ error?: string | null }>, done?: string) => {
      setError(null);
      setBusy((n) => n + 1);
      try {
        const res = await work();
        if (res.error) {
          setError(res.error);
          setPending(EMPTY_PENDING);
        } else if (done) setNotice(done);
      } catch {
        setError("Couldn't confirm that change. Refresh the board before trying again.");
        setPending(EMPTY_PENDING);
      } finally {
        setBusy((n) => n - 1);
        startRefresh(() => router.refresh());
      }
    },
    [router],
  );

  const optimisticChip = (project: CrewProjectOption, name: string, confirmed: boolean): CrewCell => ({
    phaseId: `pending-${project.id}-${Math.random().toString(36).slice(2)}`,
    projectId: project.id,
    projectName: project.name,
    projectNumber: project.projectNumber,
    name,
    color: project.color,
    confirmed,
    source: "board",
    shared: false,
    status: "not_started",
    startDate: "",
    endDate: "",
  });

  const addPending = (targets: { person: CrewPerson; date: string }[], chip: () => CrewCell, hide: string[] = []) =>
    setPending((prev) => {
      const adds = { ...prev.adds };
      for (const t of targets) {
        const k = cellKey(t.person, t.date);
        adds[k] = [...(adds[k] ?? []), chip()];
      }
      const hides = new Set(prev.hides);
      for (const h of hide) hides.add(h);
      return { adds, hides };
    });

  // ── Copy & paste ───────────────────────────────────────────────

  const copyCell = useCallback((cell: CrewCell) => {
    const c = clipFrom(cell);
    if (!c) return;
    setClip(c);
    setEditing(null);
    setNotice(`Copied ${shortJob(c.projectName)} — click any day to paste it`);
  }, []);

  const closedDays = useMemo(
    () => new Set(data.weeks.flatMap((w) => w.days).filter((d) => d.holiday?.closed).map((d) => d.str)),
    [data.weeks],
  );

  const pasteTo = (all: { person: CrewPerson; date: string }[]) => {
    if (!clip || !all.length) return;
    // Never onto a day the company is shut.
    const targets = all.filter((t) => !closedDays.has(t.date));
    if (!targets.length) {
      setNotice("Closed that day — nothing pasted");
      return;
    }
    const project = projectById.get(clip.projectId);
    if (project) addPending(targets, () => optimisticChip(project, clip.scope || project.name, clip.confirmed));
    const cells = targets.map((t) => ({ personKind: t.person.kind, personId: t.person.id, date: t.date }));
    void run(
      () => assignCrewCells({ cells, projectId: clip.projectId, scope: clip.scope, confirmed: clip.confirmed, masterPhaseId: clip.masterPhaseId }),
      targets.length === 1
        ? `${shortJob(clip.projectName)} → ${targets[0].person.name.split(" ")[0]}, ${longDate(targets[0].date)}`
        : `${shortJob(clip.projectName)} pasted on ${targets.length} days`,
    );
  };

  // ── Block selection ────────────────────────────────────────────

  const selected = useMemo(() => {
    if (!sel) return new Set<string>();
    const [p0, p1] = [Math.min(sel.a.p, sel.b.p), Math.max(sel.a.p, sel.b.p)];
    const [d0, d1] = [Math.min(sel.a.d, sel.b.d), Math.max(sel.a.d, sel.b.d)];
    const out = new Set<string>();
    for (let p = p0; p <= p1; p++) {
      for (let d = d0; d <= d1; d++) {
        const person = visiblePeople[p];
        const day = days[d];
        if (person && day && !day.holiday?.closed) out.add(cellKey(person, day.str));
      }
    }
    return out;
  }, [sel, visiblePeople, days]);

  const selectedRefs = useCallback((): { refs: CrewCellRef[]; targets: { person: CrewPerson; date: string }[] } => {
    const refs: CrewCellRef[] = [];
    const targets: { person: CrewPerson; date: string }[] = [];
    for (const person of visiblePeople) {
      for (const d of days) {
        if (!selected.has(cellKey(person, d.str))) continue;
        refs.push({ personKind: person.kind, personId: person.id, date: d.str });
        targets.push({ person, date: d.str });
      }
    }
    return { refs, targets };
  }, [selected, visiblePeople, days]);

  useEffect(() => {
    const up = () => {
      selecting.current = null;
      // The flag only guards the click this very press produces (it fires
      // before this timeout); a press that ends elsewhere mustn't leave it
      // set to swallow the next chip click.
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  const onCellMouseDown = (e: React.MouseEvent, pos: CellPos) => {
    if (e.button !== 0) return;
    suppressClick.current = !!sel;
    if (e.shiftKey && sel) {
      setSel({ a: sel.a, b: pos });
      return;
    }
    selecting.current = { a: pos, moved: false };
    setSel(null);
  };
  const onCellMouseEnter = (pos: CellPos) => {
    const s = selecting.current;
    if (!s) return;
    if (s.a.p !== pos.p || s.a.d !== pos.d) s.moved = true;
    if (s.moved) setSel({ a: s.a, b: pos });
  };
  const onCellClick = (e: React.MouseEvent, person: CrewPerson, date: string) => {
    const skip = suppressClick.current;
    suppressClick.current = false;
    if (sel || skip) return; // a block was drawn or let go — don't also open the day
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = null;
    // The second click of a double-click: the chip's double-click handler
    // copies; nothing else should happen (no paste, no popup flash).
    if (e.detail > 1) return;
    // Every click waits a beat so a double-click can cancel it.
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      if (clip) pasteTo([{ person, date }]);
      else setEditing({ person, date });
    }, 230);
  };

  const onChipDoubleClick = (cell: CrewCell) => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = null;
    copyCell(cell);
  };

  const assignBlock = (projectId: string, scope: string, masterPhaseId?: string | null) => {
    const project = projectById.get(projectId);
    const { refs, targets } = selectedRefs();
    if (!project || !refs.length) return;
    addPending(targets, () => optimisticChip(project, scope.trim() || project.name, confirmNew));
    setSel(null);
    setBlockScope("");
    setBlockMasterPhaseId(undefined);
    void run(
      () => assignCrewCells({ cells: refs, projectId, scope, confirmed: confirmNew, masterPhaseId }),
      `${project.name} on ${refs.length} day${refs.length === 1 ? "" : "s"}`,
    );
  };

  const clearBlock = () => {
    const { refs, targets } = selectedRefs();
    if (!refs.length) return;
    setPending((prev) => {
      const hides = new Set(prev.hides);
      for (const t of targets) {
        for (const c of data.cells[t.person.key]?.[t.date] ?? []) {
          if (c.source === "board") hides.add(`${c.phaseId}|${t.person.key}|${t.date}`);
        }
      }
      return { ...prev, hides };
    });
    setSel(null);
    void run(() => clearCrewCells({ cells: refs }), `Cleared ${refs.length} day${refs.length === 1 ? "" : "s"}`);
  };

  // Keyboard: Ctrl/⌘C copies the day under the mouse, Ctrl/⌘V pastes into a
  // picked block or the day under the mouse, Delete clears a block, Esc lets
  // go of the block and then of the copy.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (editing || addingSub) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "c" && hoverRef.current) {
        const h = hoverRef.current;
        const cells = cellsFor(h.person, h.date).filter((c) => !c.phaseId.startsWith("pending-"));
        const pick = cells.find(movable) ?? cells[0];
        if (pick) {
          e.preventDefault();
          copyCell(pick);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === "v" && clip) {
        e.preventDefault();
        if (selected.size) {
          pasteTo(selectedRefs().targets);
          setSel(null);
        } else if (hoverRef.current) {
          pasteTo([hoverRef.current]);
        }
        return;
      }
      if (e.key === "Escape") {
        if (sel) setSel(null);
        else if (clip) setClip(null);
        return;
      }
      if (sel && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        clearBlock();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ── Drag and drop ──────────────────────────────────────────────

  const beginDrag = (e: React.DragEvent, payload: DragPayload) => {
    e.stopPropagation();
    // Until the last move lands, chips may still point at rows it reshaped.
    if (payload.kind === "chip" && working) {
      e.preventDefault();
      return;
    }
    // Firefox refuses to start a drag without data on the transfer.
    e.dataTransfer.setData("text/plain", payload.kind === "job" ? payload.project.name : payload.cell.projectName);
    e.dataTransfer.effectAllowed = "copyMove";
    dragRef.current = payload;
    setDragging(payload);
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragging(null);
    setOver(null);
    setCopyMode(false);
  };

  const dropOn = (e: React.DragEvent, person: CrewPerson, date: string) => {
    e.preventDefault();
    const payload = dragRef.current;
    const wantsCopy = e.altKey || e.ctrlKey || e.metaKey;
    endDrag();
    if (!payload) return;
    const key = cellKey(person, date);

    if (payload.kind === "job") {
      // Dropped on a picked block → fill the block. Otherwise just this day.
      if (selected.has(key) && selected.size > 1) {
        assignBlock(payload.project.id, "");
        return;
      }
      addPending([{ person, date }], () => optimisticChip(payload.project, payload.project.name, confirmNew));
      void run(
        () =>
          assignCrewCells({
            cells: [{ personKind: person.kind, personId: person.id, date }],
            projectId: payload.project.id,
            confirmed: confirmNew,
          }),
        `${person.name.split(" ")[0]} → ${payload.project.name}, ${longDate(date)}`,
      );
      return;
    }

    const { cell, members, person: fromPerson, date: fromDate } = payload;
    if (fromPerson.key === person.key && fromDate === date) return;
    if (!cell.projectId) return;
    if (!movable(cell) && !wantsCopy) {
      setNotice("That's a step in the job's own schedule. Tap it to open the job and change it there.");
      return;
    }
    const copy = wantsCopy;
    const project = projectById.get(cell.projectId);
    if (project) {
      addPending(
        [{ person, date }],
        () => optimisticChip(project, cell.name, cell.confirmed),
        copy ? [] : members.filter(movable).map((m) => `${m.phaseId}|${fromPerson.key}|${fromDate}`),
      );
    }
    void run(
      () =>
        moveCrewAssignment({
          phaseId: cell.phaseId,
          fromKind: fromPerson.kind,
          fromId: fromPerson.id,
          fromDate,
          toKind: person.kind,
          toId: person.id,
          toDate: date,
          copy,
        }),
      copy ? `Copied ${cell.projectName}` : `Moved ${cell.projectName}`,
    );
  };

  const confirmDay = (date: string, list: OpenDay[]) =>
    void run(async () => {
      const res = await confirmCrewDay({
        date,
        days: list.map((o) => ({ personKind: o.person.kind, personId: o.person.id, projectId: o.projectId, task: o.task.slice(0, 200) })),
      });
      if (!res.error) setNotice(`${longDate(date)} is confirmed`);
      return res;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-board-hands={busy > 0 || dragging || sel ? "on" : undefined}>
      {/* ── Controls ── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Find a person"
            placeholder="Find a person…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-36 pl-7 text-xs"
          />
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" className="h-8 px-2" onClick={() => setFrom((f) => Math.max(0, f - 1))} disabled={from === 0} aria-label="Earlier week">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => setFrom(Math.min(data.thisWeekIndex, maxFrom))}
            disabled={from === Math.min(data.thisWeekIndex, maxFrom)}
          >
            This week
          </Button>
          <Button variant="outline" size="sm" className="h-8 px-2" onClick={() => setFrom((f) => Math.min(maxFrom, f + 1))} disabled={from >= maxFrom} aria-label="Later week">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="Weeks to show">
          {[1, 2, 4].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={weeksShown === n}
              onClick={() => {
                setWeeksShown(n);
                setFrom((f) => Math.min(f, Math.max(0, data.weeks.length - n)));
              }}
              className={cn(
                "rounded px-2 py-1 text-xs",
                weeksShown === n ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {n} wk{n > 1 ? "s" : ""}
            </button>
          ))}
        </div>
        <span className="px-1 text-xs font-medium text-muted-foreground">{rangeLabel}</span>
        <div className="ml-auto flex items-center gap-1.5">
          {working && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Saving
            </span>
          )}
          <Button variant={trayOpen ? "secondary" : "outline"} size="sm" className="hidden h-8 md:inline-flex" aria-expanded={trayOpen} onClick={() => setTrayOpen(!trayOpen)}>
            <GripVertical className="mr-1 h-3.5 w-3.5" aria-hidden />
            Drag in a job
          </Button>
          {subChoices.length > 0 && (
            <Button variant="outline" size="sm" className="h-8" onClick={() => setAddingSub(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />
              Add a sub
            </Button>
          )}
          <BoardKey />
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 px-2" aria-label="Board options">
                <MoreHorizontal className="h-4 w-4" aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={showWeekends} onCheckedChange={(v) => setShowWeekends(v === true)} />
                Show weekends
              </label>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={confirmNew} onCheckedChange={(v) => setConfirmNew(v === true)} className="mt-0.5" />
                Jobs I add are confirmed right away
              </label>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* ── Job tray ── */}
      {(trayOpen || selected.size > 0) && <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5">
        <span className="shrink-0 text-xs text-muted-foreground">
          {selected.size > 0 ? "Pick a job for these days" : "Drag one onto a day"}
        </span>
        <Input
          aria-label="Filter jobs"
          placeholder="Filter…"
          value={jobQuery}
          onChange={(e) => setJobQuery(e.target.value)}
          className="h-7 w-24 shrink-0 text-xs"
        />
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-0.5">
          {trayJobs.map((p) => (
            <button
              key={p.id}
              type="button"
              draggable
              onDragStart={(e) => beginDrag(e, { kind: "job", project: p })}
              onDragEnd={endDrag}
              onClick={() => {
                if (selected.size) assignBlock(p.id, blockScope);
              }}
              title={
                selected.size
                  ? `Put ${p.name} on the ${selected.size} picked day${selected.size === 1 ? "" : "s"}`
                  : `Drag ${p.name} onto a day`
              }
              className={cn(
                "flex shrink-0 cursor-grab items-center gap-1.5 rounded-md border px-2 py-1 text-xs active:cursor-grabbing",
                p.group === "contracted" ? "border-dashed border-border text-muted-foreground" : "border-border",
                selected.size > 0 && "hover:border-primary hover:text-primary",
              )}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} aria-hidden />
              <span className="max-w-[150px] truncate">{p.name}</span>
              <span className="tabular-nums text-[10px] text-muted-foreground">{p.shortNumber}</span>
            </button>
          ))}
          {trayJobs.length === 0 && <span className="text-xs text-muted-foreground">No job matches.</span>}
        </div>
      </div>}

      {error && (
        <p className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-400">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="ml-auto">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </p>
      )}

      {data.actualWorkUnavailable && (
        <p role="status" className="text-xs text-amber-600 dark:text-amber-400">Can&apos;t read the clock-ins right now, so this shows the plan only.</p>
      )}

      {/* ── Grid ── */}
      <div ref={grid} className="min-h-0 flex-1 select-none overflow-auto rounded-lg border border-border bg-card">
        {visiblePeople.length === 0 ? (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            No crew match your search.
          </p>
        ) : (
          <table
            className="w-full table-fixed [--who:7.5rem] sm:[--who:10.75rem] border-separate border-spacing-0 text-sm"
            style={{ minWidth: `calc(var(--who) + ${days.length * DAY_MIN_W}px)` }}
          >
            <thead>
              <tr>
                <th
                  className="sticky left-0 top-0 z-30 border-b border-border bg-card px-3 py-2 text-left text-xs font-medium text-muted-foreground"
                  style={{ width: `var(--who)` }}
                >
                  Who
                </th>
                {days.map((d) => (
                  <DayHead key={d.str} day={d} open={openByDay.get(d.str) ?? []} busy={working} onConfirm={(list) => confirmDay(d.str, list)} />
                ))}
              </tr>
            </thead>
            <tbody>
              {visiblePeople.map((person, pi) => (
                <Fragment key={person.key}>
                {(pi === 0 || groupOf(visiblePeople[pi - 1]) !== groupOf(person)) && (
                  <tr>
                    <th colSpan={days.length + 1} scope="rowgroup" className="border-b border-border bg-muted p-0 text-left">
                      <span className="sticky left-0 inline-block px-3 py-1 text-xs font-semibold">{GROUP_NAME[groupOf(person)]}</span>
                    </th>
                  </tr>
                )}
                <tr>
                  <td
                    className="sticky left-0 z-10 border-b border-border bg-card px-3 py-1.5 align-middle"
                    style={{ width: `var(--who)` }}
                  >
                    <div className="flex items-center gap-1.5 text-[13px] font-medium leading-tight">
                      <span className="line-clamp-2" title={person.name}>{person.name}</span>
                      {person.kind === "sub" && pinnedSubIds.includes(person.id) && (
                        <button
                          type="button"
                          onClick={() => savePinnedSubs(pinnedSubIds.filter((id) => id !== person.id))}
                          className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                          title="Take this sub row off the board (any scheduled days stay)"
                          aria-label={`Remove the ${person.name} row`}
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      )}
                    </div>
                    {person.title && <div className="truncate text-[11px] text-muted-foreground">{person.title}</div>}
                  </td>
                  {days.map((d, di) => {
                    const key = cellKey(person, d.str);
                    const cells = dayChips(cellsFor(person, d.str), data.actualWork?.[person.key]?.[d.str] ?? [], d, person, names);
                    const isSel = selected.has(key);
                    const isOver = over === key && !!dragging;
                    const monday = new Date(`${d.str}T12:00:00`).getDay() === 1;
                    return (
                      <td
                        key={d.str}
                        onMouseDown={(e) => onCellMouseDown(e, { p: pi, d: di })}
                        onMouseEnter={() => {
                          hoverRef.current = { person, date: d.str };
                          onCellMouseEnter({ p: pi, d: di });
                        }}
                        onMouseLeave={() => {
                          if (hoverRef.current?.person.key === person.key && hoverRef.current.date === d.str) {
                            hoverRef.current = null;
                          }
                        }}
                        onClick={(e) => onCellClick(e, person, d.str)}
                        onDragOver={(e) => {
                          if (!dragRef.current) return;
                          e.preventDefault();
                          const copy =
                            e.altKey || e.ctrlKey || e.metaKey ||
                                                        dragRef.current.kind === "job";
                          e.dataTransfer.dropEffect = copy ? "copy" : "move";
                          if (over !== key) setOver(key);
                          if (copy !== copyMode) setCopyMode(copy);
                        }}
                        onDragLeave={() => setOver((o) => (o === key ? null : o))}
                        onDrop={(e) => dropOn(e, person, d.str)}
                        className={cn(
                          "relative h-[54px] cursor-cell border-b border-l border-border/70 p-1 align-top transition-colors",
                          monday && "border-l-border",
                          d.isPast && "bg-muted/30",
                          d.isToday && "bg-amber-500/[0.06]",
                          d.isWeekend && "bg-muted/40",
                          d.holiday?.closed && "bg-red-500/[0.07]",
                          isSel && "bg-primary/15 outline outline-1 -outline-offset-1 outline-primary/60",
                          isOver && "bg-primary/20 outline outline-2 -outline-offset-2 outline-primary",
                          !isSel && !isOver && (clip ? "cursor-copy hover:bg-primary/10 hover:outline hover:outline-1 hover:-outline-offset-1 hover:outline-primary/60" : "hover:bg-muted/50"),
                        )}
                        aria-label={`${person.name}, ${longDate(d.str)}`}
                      >
                        <div className="flex flex-col gap-0.5">
                          {cells.length === 0 && d.holiday?.closed && (
                            <span className="text-[10px] text-red-400/70">{d.holiday.name}</span>
                          )}
                          {cells.length === 0 && !d.isPast && !d.isWeekend && !d.holiday?.closed && person.kind === "employee" && (
                            <span className="px-1.5 py-1 text-[11px] text-muted-foreground">Open</span>
                          )}
                          {cells.slice(0, MAX_CHIPS).map((c) => {
                            const cell = c.cell;
                            return (
                              <Chip
                                key={c.key}
                                chip={c}
                                label={labels.get(c.key) ?? shortJob(c.projectName)}
                                faded={!!cell && dragging?.kind === "chip" && dragging.person.key === person.key && dragging.cell.phaseId === cell.phaseId && dragging.date === d.str && !copyMode}
                                onDragStart={(e) => cell && beginDrag(e, { kind: "chip", cell, members: c.members, person, date: d.str })}
                                onDragEnd={endDrag}
                                onDoubleClick={() => cell && onChipDoubleClick(cell)}
                              />
                            );
                          })}
                          {cells.length > MAX_CHIPS && (
                            <span className="text-[10px] text-muted-foreground">+{cells.length - MAX_CHIPS} more</span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Block bar ── */}
      {selected.size > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-popover px-3 py-2 text-sm shadow-xl">
            <span className="font-medium">
              {selected.size} day{selected.size === 1 ? "" : "s"} picked
            </span>
            <div className="w-56">
              <JobPicker projects={data.projects} value={blockJob} onChange={id => { setBlockJob(id); setBlockMasterPhaseId(undefined); }} compact />
            </div>
            <Input
              value={blockScope}
              onChange={(e) => setBlockScope(e.target.value)}
              placeholder="What they're doing (optional)"
              maxLength={120}
              className="h-8 w-52 text-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter" && blockJob) assignBlock(blockJob, blockScope, blockMasterPhaseId);
              }}
            />
            <CrewMasterPhasePicker projectId={blockJob} value={blockMasterPhaseId} onChange={setBlockMasterPhaseId} compact />
            <Button size="sm" className="h-8" disabled={!blockJob || working} onClick={() => assignBlock(blockJob, blockScope, blockMasterPhaseId)}>
              Assign
            </Button>
            {clip && (
              <Button
                size="sm"
                className="h-8"
                variant="secondary"
                disabled={working}
                onClick={() => {
                  pasteTo(selectedRefs().targets);
                  setSel(null);
                }}
              >
                Paste {shortJob(clip.projectName)}
              </Button>
            )}
            <Button variant="outline" size="sm" className="h-8" onClick={clearBlock} disabled={working}>
              <Eraser className="mr-1 h-3.5 w-3.5" aria-hidden />
              Clear days
            </Button>
            <Button variant="ghost" size="sm" className="h-8" onClick={() => setSel(null)} aria-label="Let go of the picked days">
              <X className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      {clip && (
        <div
          className={cn(
            "pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4",
            selected.size ? "bottom-20" : "bottom-5",
          )}
        >
          <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-xl border border-primary/50 bg-popover px-3 py-2 text-sm shadow-xl">
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: clip.color }} aria-hidden />
            <span className="min-w-0 truncate">
              <span className="font-medium">Pasting {shortJob(clip.projectName)}</span>
              {clip.scope && <span className="text-muted-foreground"> · {clip.scope}</span>}
            </span>
            <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">click any day · Esc to stop</span>
            <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => setClip(null)}>
              Done
            </Button>
          </div>
        </div>
      )}

      {notice && !selected.size && !clip && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <span className="pointer-events-auto rounded-lg border border-emerald-500/40 bg-emerald-950/90 px-3 py-1.5 text-xs text-emerald-200 shadow-lg">
            {notice}
          </span>
        </div>
      )}

      <CrewDayDialog
        editing={editing}
        data={data}
        showWeekends={showWeekends}
        confirmDefault={confirmNew}
        onNavigate={(date) => setEditing((prev) => (prev ? { ...prev, date } : prev))}
        onClose={() => setEditing(null)}
        onCopy={(c) => {
          setEditing(null);
          setClip(c);
          setNotice(`Copied ${shortJob(c.projectName)} — click any day to paste it`);
        }}
        onOpenJob={onOpenJob}
        onChanged={() => startRefresh(() => router.refresh())}
      />

      <AddSubDialog
        open={addingSub}
        choices={subChoices}
        onClose={() => setAddingSub(false)}
        onPick={(s) => {
          savePinnedSubs([...pinnedSubIds, s.id]);
          setAddingSub(false);
        }}
      />
    </div>
  );
}

// ── Day header: date, holiday, forecast ──────────────────────────

function DayHead({ day, open, busy, onConfirm }: { day: CrewDay; open: OpenDay[]; busy: boolean; onConfirm: (list: OpenDay[]) => void }) {
  const [asking, setAsking] = useState(false);
  const w = day.weather;
  const closed = day.holiday?.closed;
  const monday = new Date(`${day.str}T12:00:00`).getDay() === 1;
  return (
    <th
      data-today={day.isToday || undefined}
      className={cn(
        "sticky top-0 z-20 border-b border-l border-border/70 bg-card px-1.5 py-1.5 text-left align-top text-[11px] font-semibold",
        monday && "border-l-border",
        day.isToday ? "text-primary" : "text-foreground",
        closed && "text-red-400",
      )}
      style={{ minWidth: DAY_MIN_W }}
    >
      <div className="flex items-baseline gap-1">
        <span>{day.dayName}</span>
        <span className="tabular-nums">{day.label}</span>
        {day.isToday && <span className="rounded bg-primary/20 px-1 text-[10px]">Today</span>}
      </div>
      <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
        {w && !closed && (
          <span
            className={cn("tabular-nums", w.wet && "text-sky-400")}
            title={`${w.label} · high ${w.high}° low ${w.low}° · rain ${w.precipChance}% · wind ${w.windMax} mph`}
          >
            {w.icon} {w.high}°{w.precipChance >= 30 ? ` ${w.precipChance}%` : ""}
          </span>
        )}
        {day.holiday && (
          <span className={cn("flex items-center gap-0.5 truncate", closed ? "text-red-400" : "text-muted-foreground/70")}>
            {closed && <CalendarOff className="h-2.5 w-2.5 shrink-0" aria-hidden />}
            {day.holiday.name}
          </span>
        )}
      </div>
      {open.length > 0 && (
        <Popover open={asking} onOpenChange={setAsking}>
          <PopoverTrigger asChild>
            <button type="button" className="mt-1 block w-full truncate rounded border border-dashed border-amber-500/70 px-1.5 py-0.5 text-left text-[11px] font-medium text-amber-700 hover:bg-amber-500/10 dark:text-amber-400">
              Confirm {open.length}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-3 font-normal">
            <div>
              <p className="text-sm font-semibold">Confirm {longDate(day.str)}?</p>
              <p className="mt-0.5 text-xs text-muted-foreground">These show on their phones once you confirm. Nobody gets an email.</p>
            </div>
            <ul className="max-h-64 space-y-1.5 overflow-y-auto text-xs">
              {open.map((o) => (
                <li key={`${o.person.key}|${o.projectId}`}>
                  <span className="font-medium">{o.person.name}</span>
                  <span className="text-muted-foreground">, {shortJob(o.projectName)}{o.task ? `: ${o.task}` : ""}</span>
                </li>
              ))}
            </ul>
            <Button size="sm" className="w-full" disabled={busy} onClick={() => { setAsking(false); onConfirm(open); }}>
              Confirm {open.length === 1 ? "it" : `all ${open.length}`}
            </Button>
          </PopoverContent>
        </Popover>
      )}
    </th>
  );
}

// ── Chip ─────────────────────────────────────────────────────────

const STATE_WORD: Record<ChipState, string> = {
  confirmed: "Confirmed",
  open: "Not confirmed yet",
  here: "On this job now",
  worked: "Worked this day",
  missed: "Was planned, no hours on it",
};

function Chip({
  chip,
  label,
  faded,
  onDragStart,
  onDragEnd,
  onDoubleClick,
}: {
  chip: DayChip;
  label: string;
  faded: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onDoubleClick: () => void;
}) {
  const saving = !!chip.cell?.phaseId.startsWith("pending-");
  const canDrag = !!chip.cell && !saving;
  const solid = chip.state !== "open" && chip.state !== "missed";
  return (
    <span
      data-chip
      draggable={canDrag}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (canDrag) onDoubleClick();
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "flex w-full flex-col justify-center overflow-hidden rounded px-1.5 py-1 text-xs leading-tight text-foreground",
        faded && "opacity-30",
        chip.state === "missed" && "opacity-60",
        saving ? "animate-pulse cursor-wait" : canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
      )}
      style={{
        backgroundColor: solid ? `${chip.color}33` : "transparent",
        borderLeft: `3px solid ${chip.color}`,
        outline: chip.state === "open" ? `1px dashed ${chip.color}` : "none",
        outlineOffset: -1,
      }}
      title={`${chip.projectName}${chip.task ? `\n${chip.task}` : ""}\n${STATE_WORD[chip.state]}${chip.offPlan ? ", and it wasn't planned" : ""}`}
    >
      <span className="flex min-w-0 items-center gap-1">
        {chip.state === "here" && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" role="img" aria-label="Here now" />}
        {chip.state === "worked" && <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" role="img" aria-label="Worked" />}
        <span className="line-clamp-2 font-semibold">{label}</span>
      </span>
      {chip.task && <span className="line-clamp-2 text-[11px] text-foreground/75">{chip.task}</span>}
    </span>
  );
}

/** What the boxes mean, and the few tricks, in one place. */
function BoardKey() {
  const box = "h-5 w-9 shrink-0 rounded border-l-[3px] border-sky-500";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <HelpCircle className="mr-1 h-3.5 w-3.5" aria-hidden />
          What it means
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 text-sm">
        <ul className="space-y-2">
          <li className="flex items-center gap-3"><span className={cn(box, "bg-sky-500/25")} aria-hidden />Confirmed</li>
          <li className="flex items-center gap-3"><span className={cn(box, "outline-dashed outline-1 -outline-offset-1 outline-sky-500")} aria-hidden />Planned, not confirmed yet</li>
          <li className="flex items-center gap-3"><span className="flex w-9 justify-center" aria-hidden><span className="h-2 w-2 rounded-full bg-emerald-500" /></span>There now</li>
          <li className="flex items-center gap-3"><span className="flex w-9 justify-center" aria-hidden><Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /></span>Was there that day</li>
        </ul>
        <ul className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
          <li>Tap a day to see it, change it or add a job.</li>
          <li>Drag a box to move it. Hold Ctrl to copy it instead.</li>
          <li>Double-click a box to copy it, then click the days you want.</li>
          <li>Drag across empty days to fill them all at once.</li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}

// ── Add a sub row ────────────────────────────────────────────────

function AddSubDialog({
  open,
  choices,
  onClose,
  onPick,
}: {
  open: boolean;
  choices: { id: string; name: string }[];
  onClose: () => void;
  onPick: (s: { id: string; name: string }) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add a sub to the board</DialogTitle>
          <DialogDescription>
            They get a row on this computer&apos;s board so you can schedule them by the day. Dragging a job onto their
            row never emails them.
          </DialogDescription>
        </DialogHeader>
        <Command className="rounded-md border border-border">
          <CommandInput placeholder="Type a sub's name…" />
          <CommandList className="max-h-[min(320px,50vh)]">
            <CommandEmpty>No sub matches that.</CommandEmpty>
            <CommandGroup>
              {choices.map((s) => (
                <CommandItem key={s.id} value={s.name} onSelect={() => onPick(s)}>
                  <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{s.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
