import type { CallView } from "@/lib/actions/schedule-calls";

export type Kind = "live" | "ring" | "good" | "missed" | "bad";
type C = Pick<CallView, "status" | "outcome" | "notes" | "transcript" | "detail">;
const WORDS: Record<string, string> = {
  emailed: "Emailed", no_texts: "No more texts", settled: "Settled", partly: "Partly settled", busy: "Bad time", refused: "Didn't want to talk", stop: "No more calls",
  wrong_person: "Wrong person", voicemail: "Voicemail", emergency: "Somebody was hurt", hung_up: "Hung up early", silent: "Nobody spoke",
};
const spoke = (c: C) => c.transcript.some((t) => t.by === "person");

export function kindOf(c: C): Kind {
  if (c.status === "talking") return "live";
  if (c.status === "calling" || c.status === "planned") return "ring";
  if (c.status === "failed" || c.outcome === "stop" || c.outcome === "no_texts" || c.outcome === "emergency") return "bad";
  if (c.notes.length || c.outcome === "settled") return "good";
  return "missed";
}
export function stateOf(c: C): string {
  if (c.status === "talking") return "Talking now";
  if (c.status === "calling" || c.status === "planned") return "Ringing";
  if (c.status === "texted") return "Waiting for a text back";
  if (c.status === "no_answer" && c.transcript.length) return "No answer";
  if (c.status === "no_answer") return "Didn't pick up";
  if (c.status === "failed") return "Couldn't dial";
  if (c.outcome === "failed") return c.detail ? "Trouble on our end" : spoke(c) ? "Went quiet" : "Nobody spoke";
  return WORDS[c.outcome ?? ""] ?? "Done";
}
