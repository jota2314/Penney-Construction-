/** Claude Code on Jorge's own computer, by phone. The words only. No database in here. */
export const COMPUTER_TOOL = {
  name: "my_computer",
  description: "Give work to Claude Code on Jorge's own computer. It can do nearly anything there: files, drawings, spreadsheets, PDFs, estimates, the Gantt, looking through records, the app's code. It takes minutes and works while you talk.",
  input_schema: {
    type: "object" as const,
    properties: {
      work: { type: "string", description: "What to do, in full, in his words, with the job and people by name. It did not hear this call. With yes true: anything he added to his yes, or empty." },
      which: { type: "string", description: "With yes true: the code of the thing he said yes to, like 2e5c. Otherwise empty." },
      yes: { type: "boolean", description: "True only when he said yes to what the computer asked. Otherwise false." },
    },
    required: ["work", "yes", "which"],
  },
};
/** Short name for something that waits for his yes, so his yes lands on the right one. */
export const codeOf = (id: string) => id.slice(0, 4);
export interface PastWork { id?: string; words: string; status: string; said: string | null }
const line = (w: PastWork) => `- He asked: "${w.words.slice(0, 200)}". ${w.status === "needs_yes" ? `Waiting for his yes, code ${codeOf(w.id ?? "")}: ${w.said ?? ""}` : w.status === "done" ? `Done. It said: ${w.said ?? ""}` : w.status === "failed" ? `It did not work: ${w.said ?? ""}` : "Still working on it."}`;

export const computerBrief = (on: boolean, past: PastWork[]) => `Jorge's computer. You are his main agent, so nothing he asks is "not your job":
- my_computer hands work to Claude Code on his own computer. "Connect to my computer", "use Claude", "do it on my computer" all mean this. If he asks you to remember something or learn something new, that goes there too. It can take a second thing while the first one runs.
- He needs no PIN and nothing open. Just get what he wants done, use the tool, and say it's on it. Never ask him to click anything for it.
- It asks before it sends, deletes, pays, orders or publishes. Tell him exactly what it wants to do and ask ONE time. Any yes, like "yeah", "send it", "do it", "send it to me", counts: use my_computer with yes true and its code in that same turn. Never ask again for something he said yes to. Two things waiting: ask about both in one question, and on his yes use the tool once for each.
- If he doesn't answer it or talks about something else, go with him and drop it. Don't bring it up again on this call.
- Look at what is still running before you start something. Never give it the same job twice. One email is one job.
- "Check my emails", "what came in", "read me that email": my_computer does it, with nothing open. Say in work that he wants to hear who wrote, about which job, and what needs him.
- If he asks what the robot or the computer said, tell him all of it from what came back in this call, not just one piece. Never say you can't read it.
- Never say it's done before you hear it. You call him back with it only if he says to call him back on this call. If he didn't, it waits for the next time he calls. Never offer or promise a call back he didn't ask for.
- ${on ? "His computer is on and connected right now." : "His computer is NOT connected right now: it is off, asleep or signed out. Say so if he asks for it. Everything else still works."}${past.length ? `\nWhat his computer did lately. Tell him what he has not heard yet:\n${past.map(line).join("\n")}` : ""}`;
export const openingDone = (name: string) => `Hey ${name}, it's Max. Your computer got back to me. Got a second?`;

/** With somebody who may ask about money, the two lines that say he only does the schedule come out. */
export function talkerFor(talker: string): string {
  return talker
    .replace("You are the company's AI scheduling assistant and you run the daily schedule.", "You are the company's AI assistant. You run the daily schedule, and with this person you help with everything else too: money, scope, daily logs, office work.")
    .replace("Your job is to leave the call with the schedule solved.", "Your job is to get done what they called about.")
    .replace(/- Do not talk about prices, pay, invoices,.*\n/, "- Money on jobs is fine with this person, from look_up only. Never anybody's pay, phone number or private business.\n");
}
