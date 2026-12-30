import type Anthropic from "@anthropic-ai/sdk";

/** Something that needs a tap before it happens. Rows come from the app's own records, not from the assistant's words. */
export type Card = { id: string; tool: string; title: string; rows: { label: string; value: string }[]; button: string; warning?: string };

export type RobotEvent =
  | { type: "status"; text: string }
  | { type: "text"; text: string }
  | { type: "clear" }
  | { type: "did"; text: string; ok: boolean }
  | { type: "go"; href: string; words: string[] }
  | { type: "push"; messages: Anthropic.MessageParam[] }
  | { type: "ask"; cards: Card[]; ready: Anthropic.ToolResultBlockParam[] }
  | { type: "done" }
  | { type: "error"; text: string };

/** What the person was looking at, and the parts they tapped. */
export type Seen = { page: string; title: string; marks: { name: string; text: string; links: string[] }[] };
/** A file they added: where it was stored and, for a picture, a small copy the assistant can look at. */
export type Added = { name: string; path: string; picture?: string };

export type RobotAsk = {
  messages: Anthropic.MessageParam[];
  said?: string;
  seen?: Seen;
  files?: Added[];
  /** They said it out loud, and the answer is read out loud to them. */
  aloud?: boolean;
  answers?: { ready: Anthropic.ToolResultBlockParam[]; yes: string[] };
};
