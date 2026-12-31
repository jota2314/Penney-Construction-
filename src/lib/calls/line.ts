import { addNote, askedMore, CALL_911, checkNote, isEcho, onlyBye, onlyHello, phoneRobot, plainWords, saidBye, screenerLine, someoneHurt, type CallItem, type CallNote, type Outcome, type Turn } from "./talk";

/**
 * One live conversation: words in from the phone, Claude's words out as they
 * are written. Knows nothing about Twilio's address, the database or keys.
 */
export type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown };
export type Message = { role: "user" | "assistant"; content: string | Block[] | Record<string, unknown>[] };
export type Model = (messages: Message[], onText: (t: string) => void, signal: AbortSignal) => Promise<Block[]>;
export interface Socket { send(data: string): void; close(code?: number): void }
export interface LineResult { outcome: Outcome | "hung_up" | "failed" | "silent"; notes: CallNote[]; turns: Turn[]; trouble: string[]; waits: number[] }

const PER_CHAR = 68, SILENCE = 9_000, SCREEN_WAIT = 40_000, GUESS_AFTER = 120, LAST_WORD = 2_500;

export function startLine(o: {
  ws: Socket; items: CallItem[]; hello: string; name?: string; calledIn?: boolean; model: Model; act?: (input: unknown, heard: number) => Promise<string>; news?: string[]; /** News goes to him now, and how many times they have spoken by then. */ toldNow?: (news: string[], heard: number) => void; /** Looks things up, opens pages. Null for a tool that is not its own. */ desk?: (name: string, input: unknown, heard: number) => Promise<string>; maxMs?: number;
  save?: (r: { notes: CallNote[]; turns: Turn[] }) => void; silence?: number; perChar?: number;
}) {
  const { ws, items, model } = o, perChar = o.perChar ?? PER_CHAR, silence = o.silence ?? SILENCE;
  const messages: Message[] = [{ role: "user", content: `(${o.calledIn ? "They called you and you answered" : "They picked up"}. You already said the opening line below.)` }];
  const turns: Turn[] = [], trouble: string[] = [], waits: number[] = [];
  let notes: CallNote[] = [], outcome: LineResult["outcome"] | null = null, closed = false, ending = false;
  let results: Record<string, unknown>[] = [], cutOff = "";
  const pending: string[] = [];
  /** Claude started on what they seem to be saying, before the phone line is sure they finished. */
  let ahead: { heard: string; around: string; content: Message["content"]; control: AbortController; words: string[]; sink: ((t: string) => void) | null; blocks: Promise<Block[]> } | null = null;
  let guessTimer: ReturnType<typeof setTimeout> | undefined;
  /** A phone answered for them, no person yet. After his own voice cut him off, the next thing he says can't be cut, once. */
  let screened = false, person = !!o.calledIn, echo = false, lastSaid = "", helloAgain = false;
  let busy = false;
  /** A normal goodbye was said. Until the line drops, they can still get a word in. */
  let hanging: ReturnType<typeof setTimeout> | undefined, heldBack = 0, timeUp = false;
  let running: AbortController | null = null, speakingUntil = 0, quiet = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const startedAt = Date.now();
  let done!: (r: LineResult) => void;
  const finished = new Promise<LineResult>((r) => (done = r));

  const out = (m: object) => { if (!closed) ws.send(JSON.stringify(m)); };
  const played = (t: string) => { speakingUntil = Math.max(speakingUntil, Date.now()) + t.length * perChar; };
  const finish = () => { if (closed) return; closed = true; clearTimeout(timer); clearTimeout(cap); clearTimeout(hanging); dropGuess(); running?.abort(); done({ outcome: outcome ?? "hung_up", notes, turns, trouble, waits }); };
  const drop = () => { hanging = undefined; out({ type: "end" }); setTimeout(finish, 1500 * Math.min(1, perChar)); };
  /** gently: leave them a moment to say bye back, or "wait, one more thing". */
  const hangUp = (why: LineResult["outcome"], gently = false) => {
    if (ending) return;
    ending = true; outcome = why; clearTimeout(timer);
    // Let the goodbye finish playing first.
    const wait = Math.max(0, speakingUntil - Date.now()) + (gently ? LAST_WORD : 400) * Math.min(1, perChar);
    if (gently) hanging = setTimeout(drop, wait); else setTimeout(drop, wait);
  };
  const bye = () => `Thanks${o.name ? ` ${o.name}` : ""}, take care. Bye.`;
  /** Why he can't hang up yet, in words for him. Empty when he may. */
  const notYet = (why: Outcome, spoken: string): string => {
    if (heldBack >= 2 || (why !== "settled" && why !== "partly")) return "";
    let i = turns.length;
    while (i > 0 && turns[i - 1].by === "agent") i--;
    const last = turns[i - 1]?.text ?? "", asked = turns.slice(0, Math.max(0, i - 1)).some((t) => t.by === "agent" && askedMore(t.text));
    if (asked || saidBye(last) || Date.now() - startedAt > (o.maxMs ?? 280_000) - 60_000) return "";
    return askedMore(spoken) ? "wait" : "NOT HUNG UP. Don't leave yet. Tell them you're gonna let them go now and ask if there's anything else you need to know, in their language, one short sentence. Then stop and wait for the answer.";
  };
  const say = (t: string, interruptible = true) => { out({ type: "text", token: t, last: true, interruptible: interruptible && !echo }); echo = false; lastSaid = t; played(t); turns.push({ by: "agent", text: t }); };
  /** Twilio never reports silence, so it is timed here. */
  const listen = () => {
    clearTimeout(timer);
    if (ending || closed) return;
    timer = setTimeout(() => {
      if (screened && !person) return hangUp("silent");
      if (o.news?.length && person && !busy) return void go();
      if (++quiet >= 3) { say("I can't hear you, so I'll let you go. Bye."); return hangUp(notes.length ? "partly" : person ? "hung_up" : "silent"); }
      // He was already wrapping up and they have nothing to add.
      if (heldBack && askedMore(lastSaid)) { say(bye()); return hangUp(notes.length ? "partly" : "settled"); }
      say(quiet === 1 ? "Hey, you still there?" : "Hello? Can you hear me?"); listen();
    }, Math.max(0, speakingUntil - Date.now()) + (screened && !person ? SCREEN_WAIT * Math.min(1, silence / SILENCE) : silence));
  };

  const dropGuess = () => { clearTimeout(guessTimer); ahead?.control.abort(); ahead = null; };
  /** What finished in the background goes in with their next words, or by itself when it goes quiet. */
  const around = () => [o.news?.length && `(This just came in while you were talking. Tell them in a few words when there is room: ${o.news.join(" / ")})`, cutOff && `(They cut in, so they want to talk. All they heard of your last words was: "${cutOff}". Drop the rest of it, don't go back to it, and answer what they say now. Only if all they said is hey, wait or hold on, say just "Yeah?" and stop. If it is half a sentence, put it with what they said before and answer that.)`, Date.now() - startedAt > (o.maxMs ?? 280_000) - 60_000 ? "(Under a minute left on this call. Settle what you can and say goodbye.)" : ""].filter(Boolean).join(" ");
  const compose = (before: string, heard: string): Record<string, unknown>[] => {
    const text = [before, heard].filter(Boolean).join(" ").trim();
    return [...results, ...(text ? [{ type: "text", text }] : [])];
  };
  const guess = (said: string) => {
    if (!person || busy || ending || closed || pending.length || (ahead && plainWords(ahead.heard) === plainWords(said))) return;
    dropGuess();
    guessTimer = setTimeout(() => {
      if (busy || ending || closed || isEcho(said, lastSaid, !!cutOff)) return;
      const control = new AbortController(), before = around(), content = compose(before, said);
      const g: NonNullable<typeof ahead> = { heard: said, around: before, content, control, words: [], sink: null, blocks: Promise.resolve([]) };
      g.blocks = model([...messages, { role: "user", content }], (t) => (g.sink ? g.sink(t) : void g.words.push(t)), control.signal);
      g.blocks.catch(() => {});
      ahead = g;
    }, GUESS_AFTER);
  };

  async function reply() {
    let looks = 0;
    while (!closed && !ending) {
      const heard = pending.splice(0).join(" ");
      const before = around();
      // Same words as the head start: that answer is already on its way.
      let early = ahead && heard && plainWords(ahead.heard) === plainWords(heard) && ahead.around === before ? ahead : null;
      if (early) { ahead = null; clearTimeout(guessTimer); } else dropGuess();
      const content = early?.content ?? compose(before, heard);
      const fresh = o.news?.splice(0) ?? [];
      if (fresh.length) o.toldNow?.(fresh, turns.filter((t) => t.by === "person").length);
      cutOff = "";
      if (content.length) messages.push({ role: "user", content });
      results = [];
      const heardAt = Date.now(), control = early?.control ?? new AbortController();
      running = control;
      const guarded = echo;
      echo = false;
      let spoken = "", blocks: Block[] | null = null;
      const onText = (t: string) => {
        if (control.signal.aborted || closed || !t) return;
        if (!spoken && heard) waits.push(Date.now() - heardAt);
        spoken += t; lastSaid = spoken; played(t); out({ type: "text", token: t, last: false, interruptible: !guarded });
      };
      for (let tries = 0; tries < 2 && !blocks; tries++) {
        try {
          if (early) { const g = early; early = null; g.sink = onText; for (const w of g.words) onText(w); blocks = await g.blocks; }
          else blocks = await model(messages, onText, control.signal);
        }
        catch (e) {
          if (control.signal.aborted || closed) break;
          trouble.push(e instanceof Error ? e.message.slice(0, 160) : "unknown");
          if (spoken) break;
        }
      }
      running = null;
      if (closed) return;
      if (spoken) { out({ type: "text", token: "", last: true, interruptible: !guarded }); turns.push({ by: "agent", text: spoken.trim() }); }
      if (!blocks) {
        messages.push({ role: "assistant", content: spoken.trim() || "(cut off)" });
        if (control.signal.aborted) { if (pending.length) continue; return listen(); }
        // Honest, and true: the next round tries again.
        if (!spoken) { say("Sorry, I'm having trouble on my end. I'll try you again later. Bye."); }
        return hangUp("failed");
      }
      messages.push({ role: "assistant", content: blocks.length ? blocks : "(nothing)" });
      let end: Outcome | null = null, refused = false, notDone = false, looked = false;
      for (const b of blocks) {
        if (b.type !== "tool_use") continue;
        let answer = "Saved.";
        if (b.name === "write_down") {
          const r = checkNote(b.input, items, turns);
          if ("error" in r) { answer = r.error; refused = true; } else {
            notes = addNote(notes, r.note);
            if (!r.note.words) answer = "Saved, but words was not something they said, so it does not count as a firm yes or no. Use their exact words.";
          }
        } else if (b.name === "do_it") {
          answer = o.act ? await o.act(b.input, turns.filter((t) => t.by === "person").length).catch(() => "NOT DONE. Something broke on our end.") : "NOT DONE. Not on this call.";
          if (answer.startsWith("NOT DONE")) notDone = true;
        } else if (b.name === "end_call") { end = ((b.input as { outcome?: Outcome })?.outcome) ?? "partly"; answer = "Hanging up."; }
        else if (o.desk) {
          looked = true;
          answer = ++looks > 5 ? "Enough looking for now. Answer with what you have." : await o.desk(b.name ?? "", b.input, turns.filter((t) => t.by === "person").length).catch(() => "That did not work.");
        }
        results.push({ type: "tool_result", tool_use_id: b.id, content: answer });
      }
      o.save?.({ notes, turns });
      if (closed) return;
      // He may have said it was done. Tell them it wasn't before anything else.
      if (notDone && trouble.push("order refused") <= 6) continue;
      if (end) {
        const why = notYet(end, spoken);
        if (why) {
          heldBack++;
          const mine = results[results.length - 1 - [...blocks].reverse().filter((b) => b.type === "tool_use").findIndex((b) => b.name === "end_call")];
          mine.content = why === "wait" ? "NOT HUNG UP YET. You asked if there's anything else, so hear the answer first." : why;
          if (why === "wait" && !pending.length) return listen();
          continue;
        }
        if (end !== "voicemail" && end !== "emergency" && !saidBye(spoken)) say(bye());
        return hangUp(end, end !== "voicemail" && end !== "emergency");
      }
      if (pending.length) continue;
      // He said "let me look". Now he says what he found.
      if (looked) {
        if (looks < 9) continue;
        if (!spoken) say("Sorry, I can't get to that right now. What else you need?");
        return listen();
      }
      // It only wrote something down: go round again so it speaks.
      if (!spoken && results.length) { if (refused && trouble.push("note refused") > 6) return hangUp("failed"); continue; }
      return listen();
    }
  }

  const cap = setTimeout(() => { timeUp = true; if (!ending) { say("I've got to run. I'll go with what we have. Thanks, bye."); hangUp(notes.length ? "partly" : "failed"); } }, o.maxMs ?? 280_000);
  say(o.hello);
  messages.push({ role: "assistant", content: o.hello });
  listen();

  const go = async () => { if (busy) return; busy = true; try { await reply(); } catch (e) { trouble.push(e instanceof Error ? e.message.slice(0, 160) : "unknown"); hangUp("failed"); } finally { busy = false; } if (pending.length && !ending && !closed) void go(); };
  return {
    finished,
    close: finish,
    /** They cut in while the agent was talking. */
    interrupted(heardUntil: string) { speakingUntil = Date.now(); cutOff = heardUntil.slice(-200); running?.abort(); if (!busy) listen(); },
    heard(said: string) {
      const t = said.trim().slice(0, 1500);
      if (!t || closed) return;
      if (ending) {
        if (!hanging || timeUp || isEcho(t, lastSaid, !!cutOff)) return;
        if (onlyBye(t)) { turns.push({ by: "person", text: t }); return; }
        // "Oh wait, one more thing." Stay on.
        clearTimeout(hanging); hanging = undefined; ending = false; outcome = null;
      }
      quiet = 0; clearTimeout(timer);
      if (person && isEcho(t, lastSaid, !!cutOff)) {
        // Nobody spoke. If it cut the agent off, finish the thought; if not, just wait for them.
        if (!cutOff) { if (!busy) listen(); return; }
        echo = true;
        pending.push(`(That was your own voice coming back off their speaker, not them. It cut you off after "${cutOff}". Finish what you were saying, briefly.)`);
        cutOff = "";
        return void go();
      }
      turns.push({ by: "person", text: t });
      if (someoneHurt(t)) { running?.abort(); say(CALL_911, false); return hangUp("emergency"); }
      if (!person) {
        const robot = phoneRobot(t, screened);
        if (robot === "voicemail") return hangUp("voicemail");
        if (robot === "screener") { screened = true; say(screenerLine(o.name ?? "you"), false); return listen(); }
        if (robot === "hold") { screened = true; return listen(); }
        person = true;
        // They never heard the opening, the screener did. It has to be said to them.
        if (screened) { say(o.hello); return listen(); }
        // Their own "Hello?" landed on top of his first words. Say who it is once more.
        if (cutOff && !helloAgain && onlyHello(t)) { helloAgain = true; cutOff = ""; say(o.hello); return listen(); }
      }
      pending.push(t); running?.abort(); void go();
    },
    /** They are talking right now. */
    talking(soFar = "") {
      if (hanging && !timeUp && soFar.trim() && !onlyBye(soFar) && !isEcho(soFar, lastSaid, !!cutOff)) { clearTimeout(hanging); hanging = setTimeout(drop, LAST_WORD * Math.min(1, perChar)); }
      if (ending || busy) return; listen(); if (soFar.trim()) guess(soFar.trim().slice(0, 1500)); },
  };
}
