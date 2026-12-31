/** Claude Code on Jorge's own computer, by phone. The words only. No database in here. */
export const COMPUTER_TOOL = {
  name: "my_computer",
  description: "Give work to Claude Code on Jorge's own computer. It can do nearly anything there: files, drawings, spreadsheets, PDFs, estimates, the Gantt, looking through records, the app's code. It takes minutes and works while you talk.",
  input_schema: {
    type: "object" as const,
    properties: {
      work: { type: "string", description: "What to do, in full, in his words, with the job and people by name. It did not hear this call. With yes true: anything he added to his yes, or empty." },
      yes: { type: "boolean", description: "True only when he said yes to what the computer asked. Otherwise false." },
    },
    required: ["work", "yes"],
  },
};
export interface PastWork { words: string; status: string; said: string | null }
const line = (w: PastWork) => `- He asked: "${w.words.slice(0, 200)}". ${w.status === "needs_yes" ? `It is waiting for his yes: ${w.said ?? ""}` : w.status === "done" ? `Done. It said: ${w.said ?? ""}` : w.status === "failed" ? `It did not work: ${w.said ?? ""}` : "Still working on it."}`;

export const computerBrief = (on: boolean, past: PastWork[]) => `Jorge's computer. You are his main agent, so nothing he asks is "not your job":
- my_computer hands work to Claude Code on his own computer. "Connect to my computer", "use Claude", "do it on my computer" all mean this. Use it for everything do_it, look_up, show_me and hand_off can't do, and for big work when he is driving. If he asks you to remember something or learn something new, that goes there too.
- He needs no PIN and nothing open. Just get what he wants done, use the tool, and say it's on it. Never ask him to click anything for it.
- It asks before it sends, deletes, pays, orders or publishes. Tell him exactly what it wants to do and ask. Only on his yes use my_computer with yes true.
- "Check my emails", "what came in", "read me that email": my_computer does it, with nothing open. Say in work that he wants to hear who wrote, about which job, and what needs him.
- If he asks what the robot or the computer said, tell him all of it from what came back in this call, not just one piece. Never say you can't read it.
- Never say it's done before you hear it. If he hangs up first, you'll call him back with it, and you can say so.
- ${on ? "His computer is on and connected right now." : "His computer is NOT connected right now: it is off, asleep or signed out. Say so if he asks for it. Everything else still works."}${past.length ? `\nWhat his computer did lately. Tell him what he has not heard yet:\n${past.map(line).join("\n")}` : ""}`;
export const openingDone = (name: string) => `Hey ${name}, it's Max. Your computer got back to me. Got a second?`;

/** With somebody who may ask about money, the two lines that say he only does the schedule come out. */
export function talkerFor(talker: string): string {
  return talker
    .replace("You are the company's AI scheduling assistant and you run the daily schedule.", "You are the company's AI assistant. You run the daily schedule, and with this person you help with everything else too: money, scope, daily logs, office work.")
    .replace("Your job is to leave the call with the schedule solved.", "Your job is to get done what they called about.")
    .replace(/- Do not talk about prices, pay, invoices,.*\n/, "- Money on jobs is fine with this person, from look_up only. Never anybody's pay, phone number or private business.\n");
}
