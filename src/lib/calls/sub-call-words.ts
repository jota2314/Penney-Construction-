/** Max phones a sub who did not answer his email. The words only. No database in here. */
export const SUB_TOOL = {
  name: "sub_answer",
  description: "Settle one thing you are waiting on from this sub.",
  input_schema: {
    type: "object" as const,
    properties: {
      code: { type: "string", description: "Its code, like A1." },
      answer: { type: "string", enum: ["got", "later", "no"], description: "got: they answered what you needed. For a price, only once they gave you the number and said yes when you read it back. later: they will answer another day. no: they can't or won't do it." },
      price: { type: "number", description: "For a price: the total in dollars, as they said it. Otherwise 0." },
      day: { type: "string", description: "For later: the day they promised, YYYY-MM-DD. Otherwise empty." },
      said: { type: "string", description: "What they told you, in plain English with every fact: days, how many days, what is in the price, what is left out, what they need from us. What they did not answer too." },
    },
    required: ["code", "answer", "price", "day", "said"],
  },
};
export interface Ask { kind: string; job: string; trade: string | null; words: string | null; emailed: string }
export const askLine = (a: Pick<Ask, "kind" | "trade">) => (a.kind === "get_quote" ? `Their price for the ${(a.trade ?? "work").replace(/_/g, " ")}.` : "An answer to the email we sent them.");

/** The line that says he only does the schedule comes out. What takes its place keeps our numbers and the yes away from him. */
export const subTalker = (talker: string) => talker
  .replace("Your job is to leave the call with the schedule solved.", "Your job is to leave the call with the answer you called for.")
  .replace(/- Do not talk about prices, pay, invoices,.*\n/, "- They may give you their price for the work listed in this call's notes, and you write it down. Never say a number of your own, what we carry, what anybody else charges or if their price is high or low. Don't bargain. On pay, invoices or other people's phone numbers, say you can't help with that on this call, and go on.\n");

export const subBrief = (name: string, list: Ask[], calling: boolean) => `What you are waiting on from ${name}. We emailed each one and have no answer. ${calling ? "This is why you called. Once they can talk, go straight to the first one." : "They called you, so take care of their own thing first, then ask about these."}
- Say which job and what you need in your own short words. Don't read the email out. One question at a time, the most important first. If they are in a hurry, get that one and the day you'll have the rest.
- A price: get the total, then what is in it and what is not. Read the total back and get a yes. Ask them to also answer the email with it, so it's in writing.
- A day: get the exact day and how long they need. "That week" is not a day, so ask once for the day.
- You never say yes to a price, give them the job, or tell them to start or order anything. The job's project manager decides that and they'll hear from us. This is the one time you may say so.
- They need something from us first, like something moved or ready: say you'll pass it to the project manager, and put it in said. Never promise it will be done, or that you'll call when it is.
- They didn't see the email or have to look at it: tell them in a few words what it asks and get what you can now. For the rest get the day you'll have it.
- Use sub_answer on each one as soon as you know where it stands, in that same turn. Also use write_down for any day they will be on a job. Never say something is settled with the project manager or changed on our side.
${list.map((a, i) => `A${i + 1} ${a.job}: ${askLine(a)} Emailed ${a.emailed}. The email said:\n  ${(a.words ?? "").trim().replace(/\n+/g, "\n  ")}`).join("\n")}`;
