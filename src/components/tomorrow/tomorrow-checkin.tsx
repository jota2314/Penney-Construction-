"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { answerTomorrow, type TomorrowData, type TomorrowJob } from "@/lib/actions/tomorrow";
import { needsAnswer, personKey, WORK_MAX, type PlanPerson } from "@/lib/tomorrow/plan";

export function TomorrowCheckin({ data }: { data: TomorrowData }) {
  const quiet = data.jobs.filter((j) => j.status === "pending" && j.proposal.status === "none");
  const main = data.jobs.filter((j) => !quiet.includes(j));
  const open = main.filter((j) => j.status === "pending" && needsAnswer(j.proposal));
  const set = main.filter((j) => !open.includes(j));
  const left = open.length;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div>
        <h1 className="text-xl font-semibold">{data.label}</h1>
        <p className="text-sm text-muted-foreground">
          {!data.on ? "The evening plan isn't turned on yet." : !data.jobs.length ? "The plan shows up here after 6:15 PM, once the EODs are in."
            : left ? `${left} ${left === 1 ? "job is" : "jobs are"} missing something` : "Every job is set."}
        </p>
      </div>
      {data.trial && data.jobs.length > 0 && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          Trial run. Answers are saved here but don&apos;t change the Job Board.
        </p>
      )}
      {[...open, ...set].map((j) => <JobCard key={j.id} job={j} crew={data.crew} />)}
      {quiet.length > 0 && (
        <>
          <h2 className="mt-3 font-semibold">Nothing planned</h2>
          {quiet.map((j) => <JobCard key={j.id} job={j} crew={data.crew} />)}
        </>
      )}
    </div>
  );
}

const names = (people: PlanPerson[]) => people.map((p) => p.name).join(", ");

function JobCard({ job, crew }: { job: TomorrowJob; crew: PlanPerson[] }) {
  const router = useRouter();
  const [saving, start] = useTransition();
  const shown = job.final ?? job.proposal;
  const [editing, setEditing] = useState(job.status === "pending" && job.proposal.status === "unknown");
  const [work, setWork] = useState(shown.work);
  const [people, setPeople] = useState<PlanPerson[]>(shown.people);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const pending = job.status === "pending";
  const quiet = pending && job.proposal.status === "none";
  const asking = pending && needsAnswer(job.proposal);

  const save = (answer: { working: boolean; work: string; people: PlanPerson[] }) => start(async () => {
    setMessage(null);
    try {
      const res = await answerTomorrow({ id: job.id, ...answer, people: answer.people.map(({ kind, id }) => ({ kind, id })) });
      if (res.error) return setMessage({ text: res.error, bad: true });
      if (res.warning) setMessage({ text: res.warning, bad: false });
      setEditing(false);
      router.refresh();
    } catch {
      setMessage({ text: "That didn't save. Try again.", bad: true });
    }
  });
  const toggle = (p: PlanPerson) => setPeople((now) =>
    now.some((x) => personKey(x) === personKey(p)) ? now.filter((x) => personKey(x) !== personKey(p)) : [...now, p]);

  // Somebody already on the plan stays pickable even if they aren't on the usual lists.
  const choices = [...new Map([...crew, ...job.subs, ...shown.people].map((p) => [personKey(p), p])).values()];
  const off = job.status === "no_work" || quiet;

  return (
    <section aria-label={job.job} className="rounded-xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{job.job}</h2>
        {asking || quiet ? !job.mine && job.pm && <span className="text-xs text-muted-foreground">{job.pm}</span> : (
          <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="h-3.5 w-3.5" aria-hidden /> {pending ? "From the field" : "Set"}
          </span>
        )}
      </div>

      {editing ? (
        <div className="mt-3 flex flex-col gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">What&apos;s happening?</span>
            <Input value={work} maxLength={WORK_MAX} onChange={(e) => setWork(e.target.value)} className="h-11 text-base" />
          </label>
          <div role="group" aria-label="Who's there" className="flex flex-wrap gap-2">
            {choices.map((p) => {
              const on = people.some((x) => personKey(x) === personKey(p));
              return (
                <button key={personKey(p)} type="button" aria-pressed={on} onClick={() => toggle(p)}
                  className={`min-h-11 rounded-full border px-4 text-sm ${on ? "border-amber-500 bg-amber-500 font-medium text-zinc-950" : "bg-background"}`}>
                  {p.name}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 flex-1" disabled={saving || !work.trim()} onClick={() => save({ working: true, work, people })}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Save
            </Button>
            <Button className="h-11" variant="outline" disabled={saving} onClick={() => save({ working: false, work: "", people: [] })}>
              Nobody there
            </Button>
          </div>
          {job.proposal.status === "unknown" && pending && <p className="text-xs text-muted-foreground">{job.proposal.why}</p>}
        </div>
      ) : (
        <>
          <p className="mt-1.5">{quiet ? "" : off ? "Nobody there" : shown.work || names(shown.people)}</p>
          {!off && shown.work && shown.people.length > 0 && <p className="text-sm font-medium">{names(shown.people)}</p>}
          {pending && job.proposal.why && <p className="mt-1.5 text-xs text-muted-foreground">{job.proposal.why}</p>}
          <div className="mt-3 flex gap-2">
            {asking && (
              <Button className="h-11 flex-1" disabled={saving}
                onClick={() => save({ working: true, work: shown.work || "Working", people: shown.people })}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Yes
              </Button>
            )}
            <Button className={`h-11 ${pending ? "flex-1" : ""}`} variant="outline" disabled={saving} onClick={() => { setWork(shown.work); setPeople(shown.people); setEditing(true); }}>Change</Button>
          </div>
        </>
      )}
      {message && <p role="status" className={`mt-2 text-sm ${message.bad ? "text-destructive" : "text-amber-600 dark:text-amber-400"}`}>{message.text}</p>}
    </section>
  );
}
