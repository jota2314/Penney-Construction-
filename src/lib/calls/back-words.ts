/** Jorge, 12/31, about Max ringing him every time the computer finished something: "when I ask you, not every time." */
const ASKED = /\b(call|ring|phone) me back\b|\b(call|ring|phone) me (when|once|after|as soon as|with|if)\b|^\s*call back\b|\bget back to me\b|\bgive me a (call|ring)\b/i;
const STOP = /\b(don'?t|do not|stop|quit|no more|never)\b[^.?!]{0,25}\b(call|calls|calling|ring|ringing)\b/i;
type Turns = { by: string; text: string }[] | null | undefined;
/** The last thing he said about it on that call counts. Saying nothing is a no. */
export function wantsCall(turns: Turns): boolean {
  let yes = false;
  for (const t of turns ?? []) if (t.by === "person") { if (STOP.test(t.text)) yes = false; else if (ASKED.test(t.text)) yes = true; }
  return yes;
}
/** He told us to stop calling, and did not ask for a call after that. */
export const saidStop = (calls: Turns[]) => { let stop = false; for (const turns of calls) for (const t of turns ?? []) if (t.by === "person") { if (STOP.test(t.text)) stop = true; else if (ASKED.test(t.text)) stop = false; } return stop; };
