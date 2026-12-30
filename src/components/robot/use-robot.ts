"use client";

import type Anthropic from "@anthropic-ai/sdk";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import type { Added, Card, RobotAsk, RobotEvent, Seen } from "@/lib/robot/types";
import { lightUp } from "./light-up";

export type Item =
  | { kind: "you"; text: string; about: string[] }
  | { kind: "robot"; text: string }
  | { kind: "did"; text: string; ok: boolean }
  | { kind: "error"; text: string }
  | { kind: "cards"; cards: Card[]; answers: Record<string, boolean> };

/** How a turn ended: its last words, and whether it is done, waits for a tap or went wrong. */
export type Reply = { text: string; end: "done" | "ask" | "error" };

const LOST = "The connection dropped. Some of it may be done already, so ask me what was done before you ask again.";
/** A request to the app may be 4.5 MB. */
const MAX_BODY = 4_200_000;

/** One talk: what is on the screen, and the turns that go back to the assistant unchanged. */
export function useRobot() {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<{ cards: Card[]; ready: Anthropic.ToolResultBlockParam[] } | null>(null);
  /** It opened a screen, so the talk makes room for it. */
  const [went, setWent] = useState(false);
  const turns = useRef<Anthropic.MessageParam[]>([]);
  const lock = useRef(false);

  const send = useCallback(async (ask: Omit<RobotAsk, "messages">): Promise<Reply | null> => {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true); setStatus("Thinking…"); setWaiting(null);
    let ended = false, asked = false, open = false, words = "";
    let end: Reply["end"] = "error";
    const put = (i: Item) => { open = false; setItems((l) => [...l, i]); };
    const take = (e: RobotEvent) => {
      switch (e.type) {
        case "status": setStatus(e.text); break;
        case "text": {
          const fresh = !open;
          open = true;
          words += e.text;
          setItems((l) => { const last = l[l.length - 1]; return fresh || last?.kind !== "robot" ? [...l, { kind: "robot", text: e.text }] : [...l.slice(0, -1), { kind: "robot", text: last.text + e.text }]; });
          break;
        }
        case "clear": open = false; words = ""; break;
        case "did": put({ kind: "did", text: e.text, ok: e.ok }); if (e.ok) router.refresh(); break;
        case "go": {
          // "#part" is a place on that screen. It is scrolled to here once it is up, so Back still works as usual.
          const [href, part] = e.href.split("#");
          setWent(true);
          if (location.pathname + location.search !== href) router.push(href);
          lightUp([...(part ? [`#${part}`] : []), ...e.words], href);
          break;
        }
        case "push": turns.current = [...turns.current, ...e.messages]; break;
        case "ask": ended = asked = true; end = "ask"; setWaiting({ cards: e.cards, ready: e.ready }); put({ kind: "cards", cards: e.cards, answers: {} }); break;
        case "done": ended = true; end = "done"; break;
        case "error": ended = true; put({ kind: "error", text: e.text }); break;
      }
    };
    try {
      const body = JSON.stringify({ messages: turns.current, ...ask } satisfies RobotAsk);
      if (body.length > MAX_BODY) { ended = true; put({ kind: "error", text: "This talk got long. Tap New and ask again." }); return { text: "", end }; }
      const res = await fetch("/api/robot", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      if (!res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) {
        ended = true;
        put({ kind: "error", text: res.status === 401 ? "You are signed out. Refresh the page and sign in." : "I couldn't start. Refresh the page and try again." });
        return { text: "", end };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const l of lines) if (l.trim()) take(JSON.parse(l) as RobotEvent);
      }
      if (!ended) put({ kind: "error", text: LOST });
    } catch {
      put({ kind: "error", text: LOST });
    } finally {
      // A turn that stopped halfway has requests with no answer. Nobody knows if they ran, so say exactly that.
      const last = turns.current[turns.current.length - 1];
      if (!asked && last?.role === "assistant" && Array.isArray(last.content)) {
        const left = last.content.filter((b): b is Anthropic.ToolUseBlockParam => b.type === "tool_use");
        if (left.length) turns.current = [...turns.current, { role: "user", content: left.map((b) => ({ type: "tool_result" as const, tool_use_id: b.id, is_error: true, content: "The connection dropped: it may or may not have been done. Look it up before doing it again." })) }];
      }
      lock.current = false;
      setBusy(false); setStatus("");
    }
    return { text: words, end };
  }, [router]);

  const say = useCallback((said: string, seen: Seen, files: Added[], aloud = false): Promise<Reply | null> => {
    if (lock.current) return Promise.resolve(null);
    // Talking on without tapping a card is a no to whatever was not tapped. What was already tapped keeps its yes.
    const shown = waiting ? items.find((i): i is Extract<Item, { kind: "cards" }> => i.kind === "cards" && i.cards === waiting.cards) : undefined;
    const answers = shown ? Object.fromEntries(shown.cards.map((c) => [c.id, shown.answers[c.id] ?? false])) : {};
    setItems((l) => [...l.map((i) => (i === shown ? { ...shown!, answers } : i)), { kind: "you", text: said, about: [...seen.marks.map((m) => m.name), ...files.map((f) => f.name)] }]);
    return send({ said, seen, ...(aloud ? { aloud } : {}), ...(files.length ? { files } : {}), ...(waiting ? { answers: { ready: waiting.ready, yes: Object.keys(answers).filter((id) => answers[id]) } } : {}) });
  }, [items, send, waiting]);

  /** Answer one card. When every card has an answer, the work goes on. */
  const answer = useCallback((id: string, yes: boolean): Promise<Reply | null> => {
    const none = Promise.resolve(null);
    if (!waiting || lock.current) return none;
    const shown = items.find((i): i is Extract<Item, { kind: "cards" }> => i.kind === "cards" && i.cards === waiting.cards);
    if (!shown || shown.answers[id] !== undefined) return none;
    const answers = { ...shown.answers, [id]: yes };
    setItems((l) => l.map((i) => (i === shown ? { ...shown, answers } : i)));
    if (!waiting.cards.every((c) => answers[c.id] !== undefined)) return none;
    return send({ answers: { ready: waiting.ready, yes: Object.keys(answers).filter((k) => answers[k]) } });
  }, [items, send, waiting]);

  const reset = useCallback(() => { if (lock.current) return; turns.current = []; setItems([]); setWaiting(null); setWent(false); }, []);
  return { items, status, busy, waiting: Boolean(waiting), went, say, answer, reset };
}
