"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getTextPeople, saveTextAnswer, setTexts, type TextPerson } from "@/lib/actions/schedule-calls";
import { cn } from "@/lib/utils";

const SAID = { yes: "Said yes", no: "Said no", stop: "Stopped texts" };
const ANSWERS = [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }, { id: "stop", label: "Stop texts" }] as const;
const HOWS = [{ id: "in_person", label: "In person" }, { id: "phone", label: "On a call" }] as const;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Pick<T extends string>({ label, options, value, onPick }: { label: string; options: readonly { id: T; label: string }[]; value: T | null; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="w-28 text-sm font-medium">{label}</span>
      {options.map((o) => <Button key={o.id} type="button" size="sm" className="h-10" variant={value === o.id ? "default" : "outline"} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>{o.label}</Button>)}
    </div>
  );
}

/** The switch for his texts, and who agreed to get them. */
export function Texting({ approved, on, today }: { approved: boolean; on: boolean; today: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [people, setPeople] = useState<TextPerson[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = async () => { const r = await getTextPeople(); setMessage(r.error); if (!r.error) setPeople(r.people); };
  const run = (act: () => Promise<void>) => start(async () => { try { await act(); } catch { setMessage("Lost the connection. Try once more."); } });

  return (
    <section aria-labelledby="texting">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="texting" className="text-xl font-bold">Texting</h2>
        <Button variant={on ? "outline" : "default"} className="h-10" disabled={busy || (!approved && !on)} onClick={() => run(async () => { const r = await setTexts(!on); setMessage(r.error); router.refresh(); })}>
          {on ? "Turn texting off" : "Turn texting on"}
        </Button>
      </div>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        {on ? "On. He only texts people who said yes. Everybody else still gets a call." : approved ? "Off. Nobody gets a text." : "Off. The phone companies have to approve our texts first, so it can't be turned on yet."}
      </p>
      <p className="mt-1 text-sm"><a className="underline underline-offset-4" href="https://www.penneyconstructioninc.com/sms-opt-in#script" target="_blank" rel="noopener noreferrer">Open the script to read to them</a></p>
      <p className="min-h-5 text-sm" role="status">{message}</p>
      {!people ? (
        <Button variant="outline" className="mt-2 h-10" disabled={busy} onClick={() => run(load)}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}See who agreed</Button>
      ) : !people.length ? <p className="mt-2 text-sm text-muted-foreground">Nobody on the list has a phone number.</p> : (
        <ul className="mt-2 divide-y border-y">
          {people.map((p) => (
            <li key={p.key} className="py-2">
              <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 truncate font-semibold">{p.label}</span>
                <span className={cn("text-sm", p.answer === "yes" ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{p.answer ? `${SAID[p.answer]}${p.on ? `, ${day(p.on)}` : ""}` : "Not asked yet"}</span>
                <Button size="sm" variant="ghost" className="h-10" aria-expanded={open === p.key} onClick={() => setOpen(open === p.key ? null : p.key)}>{open === p.key ? "Close" : "Write down answer"}</Button>
              </div>
              {open === p.key && <Answer person={p} today={today} busy={busy} onSave={(a) => run(async () => {
                const r = await saveTextAnswer(a);
                if (r.error) return setMessage(r.error);
                setOpen(null);
                await load();
                setMessage(`Saved for ${p.name}.`);
              })} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Save = Parameters<typeof saveTextAnswer>[0];
function Answer({ person, today, busy, onSave }: { person: TextPerson; today: string; busy: boolean; onSave: (a: Save) => void }) {
  // Nothing is filled in for them. Whoever asked has to say what was really answered.
  const [answer, setAnswer] = useState<Save["answer"] | null>(null);
  const [how, setHow] = useState<Save["how"] | null>(null);
  const [words, setWords] = useState("");
  const [askedBy, setAskedBy] = useState("");
  const [askedOn, setAskedOn] = useState(today);
  const [language, setLanguage] = useState("English");
  const [readScript, setReadScript] = useState(false);
  const ready = answer && how && words.trim() && askedBy.trim() && askedOn && (answer !== "yes" || readScript);
  const phone = person.phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
  return (
    <form className="my-2 flex max-w-xl flex-col gap-3 rounded-xl border bg-card p-4" onSubmit={(e) => { e.preventDefault(); if (ready) onSave({ key: person.key, phone: person.phone, answer, how, askedOn, askedBy, words, language, readScript }); }}>
      <p className="text-sm">For {person.name} at <b>{phone}</b></p>
      <Pick label="Their answer" options={ANSWERS} value={answer} onPick={setAnswer} />
      <Pick label="How you asked" options={HOWS} value={how} onPick={setHow} />
      <label className="flex flex-col gap-1 text-sm font-medium">What they said, in their words<Input value={words} onChange={(e) => setWords(e.target.value)} maxLength={300} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm font-medium">Who asked<Input value={askedBy} onChange={(e) => setAskedBy(e.target.value)} maxLength={80} /></label>
        <label className="flex flex-col gap-1 text-sm font-medium">Day<Input type="date" max={today} value={askedOn} onChange={(e) => setAskedOn(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-sm font-medium">Language<Input value={language} onChange={(e) => setLanguage(e.target.value)} maxLength={40} /></label>
      </div>
      {answer === "yes" && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={readScript} onChange={(e) => setReadScript(e.target.checked)} />The whole script was read to them and they clearly said yes.</label>}
      <Button type="submit" className="h-10 self-start" disabled={busy || !ready}>Save answer</Button>
    </form>
  );
}
