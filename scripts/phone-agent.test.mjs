// The live conversation with a pretend phone and a pretend Claude. No network. node --test scripts/phone-agent.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadCalls } from "./phone-agent-load.mjs";
const { startLine, isEcho, phoneRobot, checkNote, someoneHurt, noteLine, opening, checkOrder, TALKER, brief, briefIn, briefBoss } = loadCalls();
const ITEMS = [{ code: "J1", projectId: "p1", job: "Alder Street", ask: "Is rough electrical on Monday", options: "Tuesday" }];
const DAY = "2027-01-04";
const note = (o = {}) => ({ type: "tool_use", id: `t${Math.random()}`, name: "write_down", input: { job: "J1", day: DAY, coming: "yes", time: "07:00", crew: 2, work: "rough electrical", needs: "", words: "we'll be there at seven", ...o } });
const end = (outcome = "settled") => ({ type: "tool_use", id: `e${Math.random()}`, name: "end_call", input: { outcome } });
const text = (t) => ({ type: "text", text: t });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function call(script, o = {}) {
  const sent = [], asked = [];
  const model = async (messages, onText, signal) => {
    asked.push(structuredClone(messages));
    const next = script.shift();
    if (typeof next === "function") return next(onText, signal);
    for (const b of next) if (b.type === "text") onText(b.text);
    return next;
  };
  const line = startLine({ ws: { send: (d) => sent.push(JSON.parse(d)), close() {} }, items: ITEMS, hello: "Hey Vic.", model, perChar: 0, silence: 100_000, ...o });
  return { line, sent, asked, said: () => sent.filter((m) => m.type === "text").map((m) => m.token).join("|") };
}

test("a yes is written down, said back and the call ends", async () => {
  const c = call([[text("Great, seven it is."), note()], [text("Thanks, bye."), end()]]);
  c.line.heard("Yeah we'll be there at seven, two of us"); await wait(5);
  c.line.heard("Yep, bye");
  const r = await c.line.finished;
  assert.equal(r.outcome, "settled"); assert.equal(r.notes.length, 1); assert.equal(r.notes[0].coming, "yes"); assert.equal(r.notes[0].words, "we'll be there at seven");
  assert.ok(c.sent.some((m) => m.type === "end"));
  // The tool result rides along with the next thing said, and turns take turns.
  const last = c.asked[1]; assert.deepEqual(last.map((m) => m.role), ["user", "assistant", "user", "assistant", "user"]);
  assert.equal(last[4].content[0].type, "tool_result"); assert.equal(last[4].content[1].text, "Yep, bye");
});
test("a yes nobody said is only a maybe", () => {
  const r = checkNote(note().input, ITEMS, [{ by: "person", text: "I don't know yet" }]);
  assert.equal(r.note.coming, "maybe"); assert.equal(r.note.words, "");
});
test("an unknown job or day is refused", () => {
  assert.ok("error" in checkNote(note({ job: "J9" }).input, ITEMS, [])); assert.ok("error" in checkNote(note({ day: "Monday" }).input, ITEMS, []));
});
test("writing without speaking goes round again so it never sits silent", async () => {
  const c = call([[note()], [text("Got it. Bye."), end()]]);
  c.line.heard("we'll be there at seven, bye");
  assert.equal((await c.line.finished).outcome, "settled"); assert.match(c.said(), /Got it/);
});
test("cutting in stops the old reply and nothing said is lost", async () => {
  const c = call([(onText, signal) => new Promise((_, no) => { onText("So on Monday "); signal.addEventListener("abort", () => no(new Error("aborted"))); }), [text("Tuesday works. Bye."), end()]]);
  c.line.heard("Hi"); await wait(5);
  c.line.interrupted("So on"); c.line.heard("Tuesday is better, bye");
  const r = await c.line.finished;
  assert.equal(r.trouble.length, 0);
  const last = c.asked[1].at(-1).content[0].text; assert.match(last, /cut in.*So on/); assert.match(last, /Tuesday is better/);
});
test("one Claude failure is retried, two end the call honestly", async () => {
  const bad = async () => { throw new Error("401"); };
  const a = call([bad, [text("Hi there. Bye."), end()]]); a.line.heard("Hi, bye"); assert.equal((await a.line.finished).outcome, "settled");
  const b = call([bad, bad]); b.line.heard("Hi"); const r = await b.line.finished;
  assert.equal(r.outcome, "failed"); assert.deepEqual(r.trouble, ["401", "401"]); assert.match(b.said(), /trouble on my end/); assert.doesNotMatch(b.said(), /office/i);
});
test("somebody hurt gets 911 without waiting for Claude", async () => {
  for (const s of ["Ned fell off the roof", "He's hurt bad", "se cayó del andamio, está sangrando", "ele se machucou"]) assert.ok(someoneHurt(s), s);
  for (const s of ["that won't hurt", "it fell off the schedule", "it doesn't hurt to ask"]) assert.ok(!someoneHurt(s), s);
  const c = call([]); c.line.heard("Ned fell off the roof"); assert.equal((await c.line.finished).outcome, "emergency"); assert.match(c.said(), /911/); assert.equal(c.asked.length, 0);
});
test("silence is checked on, then let go", async () => {
  const c = call([], { silence: 5 }); assert.equal((await c.line.finished).outcome, "silent"); assert.match(c.said(), /still there/);
});
test("hanging up keeps what was written down", async () => {
  const c = call([[text("Seven, good."), note()]]); c.line.heard("we'll be there at seven"); await wait(5); c.line.close();
  const r = await c.line.finished; assert.equal(r.outcome, "hung_up"); assert.equal(r.notes.length, 1);
});
test("he never hangs up on a joke: he asks if there's anything else, waits, then says bye", async () => {
  const c = call([[text("I'm messing with you."), end()], [text("I'm gonna let you go now. Anything else I need to know?")], [text("You're the best."), end()]], { name: "Chuck" });
  c.line.heard("I'm bringing regular"); await wait(10);
  assert.ok(!c.sent.some((m) => m.type === "end")); assert.match(c.asked[1].at(-1).content[0].content, /NOT HUNG UP/);
  c.line.heard("Nope, that's it"); const r = await c.line.finished;
  assert.equal(r.outcome, "settled"); assert.equal(r.turns.at(-1).text, "Thanks Chuck, take care. Bye.");
});
test("asking and hanging up in one breath still waits for the answer", async () => {
  const c = call([[text("Anything else I need to know? Bye."), end()], [text("Thanks, take care. Bye."), end()]]);
  c.line.heard("Monday works"); await wait(10); assert.ok(!c.sent.some((m) => m.type === "end")); assert.equal(c.asked.length, 1);
  c.line.heard("No"); assert.equal((await c.line.finished).outcome, "settled"); assert.equal(c.asked.length, 2);
});
test("somebody busy is let go right away, with a goodbye", async () => {
  const c = call([[text("No problem, I'll let you drive."), end("busy")]]); c.line.heard("I'm driving"); const r = await c.line.finished;
  assert.equal(r.outcome, "busy"); assert.equal(c.asked.length, 1); assert.match(r.turns.at(-1).text, /Bye\.$/);
});
test("one more thing after the goodbye keeps the call going, a plain bye does not", async () => {
  const c = call([[text("Thanks, bye."), end()], [text("Wednesday, sure. Bye."), end()]], { perChar: 0.05 });
  c.line.heard("That's all, bye"); await wait(20); c.line.heard("Oh wait, move Birch to Wednesday too, bye"); await wait(20);
  assert.equal(c.asked.length, 2); c.line.heard("Okay thanks, bye"); const r = await c.line.finished;
  assert.equal(c.asked.length, 2); assert.equal(r.turns.at(-1).text, "Okay thanks, bye"); assert.equal(c.sent.filter((m) => m.type === "end").length, 1);
});
test("the time cap says goodbye", async () => {
  const c = call([], { maxMs: 20 }); await c.line.finished; assert.match(c.said(), /got to run/);
});
test("every opening gives his own name and says once that it is written down, and he owns up to being an AI when asked", () => {
  assert.equal(opening("Vic", true), "Hey Vic, this is Max from Penney Construction. Are you able to talk now?"); assert.match(TALKER, /Never say you.re human/); assert.match(opening("Vic"), /writing this down/);
});
test("the evidence line keeps doubt and needs", () => {
  const l = noteLine({ projectId: "p1", job: "A", day: DAY, coming: "maybe", time: "", crew: null, work: "", needs: "panel by Friday", words: "if the panel shows" }, "Vic", "2026-12-31 2:10 PM");
  assert.match(l, /not sure/); assert.match(l, /panel by Friday/); assert.match(l, /if the panel shows/);
});

test("a call screener gets a name and a reason, and the person hears the opening", async () => {
  const c = call([[text("Tuesday it is. Bye."), end()]], { name: "Vic" });
  c.line.heard("Hi. If you record"); assert.match(c.said(), /calling Vic about/);
  c.line.heard("Thanks."); c.line.heard("Please stay on the line."); assert.equal(c.asked.length, 0);
  c.line.heard("Hello?"); assert.equal(c.said().split("Hey Vic.").length, 3); assert.equal(c.asked.length, 0);
  c.line.heard("Tuesday works, bye"); assert.equal((await c.line.finished).outcome, "settled"); assert.equal(c.asked.length, 1);
});
test("voicemail is let go without a word to Claude", async () => {
  for (const s of ["I'm sorry. This person is not available. If you would like to leave an additional message, please reply after the tone.", "0 0 4 9. Thank you.", "You've reached Ned, leave a message"]) {
    const c = call([]); c.line.heard(s); assert.equal((await c.line.finished).outcome, "voicemail", s); assert.equal(c.asked.length, 0);
  }
  for (const s of ["Hello?", "Yeah, this is Vic", "Monday?", "If you want", "Thanks", "Who's this?", "John's not available, this is his wife"]) assert.equal(phoneRobot(s, false), null, s);
});
test("its own voice off a speaker is not an answer", async () => {
  const yes = [["No worries either way.", "No worries either way. Ned's good for both days?"], ["at Breed, Now over at Oak", "At Breen. Now over at Oak, is the plaster dry enough yet?"], ["Sounds like we've got an", "Sounds like we've got an echo. Is it dry, yes, no, or not sure?"]];
  for (const [s, a] of yes) assert.ok(isEcho(s, a, true), s);
  assert.ok(!isEcho("Monday at seven thirty", "Monday at seven thirty, good?", false));
  assert.ok(!isEcho("They can probably start at 07:30", "Eight a.m. start, okay?", true)); assert.ok(!isEcho("Why would he be out?", "If he's out, who goes?", true));
  const c = call([[text("If Ned can't make it on Monday, who fills in for him?")], [text("Who fills in? Bye."), end()]]);
  c.line.heard("Yes we are on"); await wait(5); c.line.interrupted("If Ned can't make it"); c.line.heard("If Ned can't make it,");
  const r = await c.line.finished; assert.equal(r.turns.filter((t) => t.by === "person").length, 1);
  assert.match(c.asked[1].at(-1).content[0].text, /your own voice/); assert.equal(c.sent.find((m) => m.token === "Who fills in? Bye.").interruptible, false);
});

test("it starts answering before the line is sure they finished, once", async () => {
  const c = call([[text("Tuesday, perfect.")], [text("Bye."), end()]]);
  c.line.heard("Hello?"); await wait(5);
  c.line.talking("Tuesday at eight, bye"); await wait(140); assert.equal(c.asked.length, 2); const before = c.sent.length;
  c.line.heard("Tuesday at eight, bye."); const r = await c.line.finished;
  assert.equal(c.asked.length, 2); assert.ok(c.sent.length > before); assert.equal(r.outcome, "settled");
});
test("a wrong guess is thrown away and never heard", async () => {
  const c = call([[text("Hi.")], [text("WRONG")], [text("No Tuesday then. Bye."), end()]]);
  c.line.heard("Hello?"); await wait(5);
  c.line.talking("Tuesday"); await wait(140); c.line.heard("Tuesday is no good");
  await c.line.finished; assert.doesNotMatch(c.said(), /WRONG/); assert.match(c.said(), /No Tuesday/);
  assert.equal(c.asked[2].at(-1).content.at(-1).text, "Tuesday is no good");
});

const CAN = { name: "Rob", profileId: null, sure: true, people: [{ code: "E1", key: "employee:e1", name: "Ned", what: "crew", phone: true, email: true }], jobs: [{ code: "J1", projectId: "p1", job: "Alder Street", pm: "Rob" }], rows: [{ code: "R1", id: "r1", projectId: "p1", start: DAY, end: DAY, text: "Framing" }, { code: "", id: "r2", projectId: "p1", start: DAY, end: DAY, text: "Inspection" }] };
const order = (o) => checkOrder({ kind: "move", who: [], job: "J1", line: "R1", day: "2027-01-05", text: "", ...o }, CAN, "2026-12-31", "2027-03-01");
test("an order only touches people, jobs, lines and days it was handed", () => {
  assert.equal(order({}).order.row, "r1");
  assert.ok(order({ line: "", job: "J1", kind: "take_off" }).error); assert.equal(order({ kind: "email", who: ["E1"], text: "hi", line: "R1" }).order.row, null);
  assert.ok(order({ line: "R9" }).error); assert.ok(order({ line: "" }).error); assert.ok(order({ day: "2026-12-30" }).error); assert.ok(order({ day: "2027-06-01" }).error);
  assert.ok(order({ kind: "call", who: ["E7"], text: "hi" }).error); assert.ok(order({ kind: "call", who: ["E1"] }).error); assert.ok(order({ kind: "add", job: "J8", who: ["E1"] }).error);
  assert.deepEqual(order({ kind: "call", who: ["E1"], text: "Is Monday on" }).order.who, ["employee:e1"]);
});
const doIt = (id = "d1") => ({ type: "tool_use", id, name: "do_it", input: { kind: "move" } });
test("an order that failed is told to them before the call can end", async () => {
  const c = call([[text("Moved it. Bye."), doIt(), end()], [text("Sorry, that one didn't take. Bye."), end()]], { act: async () => "NOT DONE. No such line." });
  c.line.heard("Move the framing to Tuesday, bye"); await c.line.finished; assert.match(c.said(), /didn't take/);
});
test("somebody who may not give orders gets none done", async () => {
  const c = call([[text("Okay."), doIt()], [text("I can't do that one. Bye."), end()]]);
  c.line.heard("Move it to Tuesday"); await c.line.finished; assert.equal(c.asked[1].at(-1).content[0].content.startsWith("NOT DONE"), true);
});

test("he only swears with Penney's own people", () => {
  const o = { name: "Vic", today: DAY, workDate: DAY, now: "9 AM", items: [], days: [DAY], missed: "" };
  const sweary = /little sweary/, clean = /No swearing/;
  for (const role of ["crew", "pm", "office"]) { assert.match(brief({ ...o, role }), sweary); assert.match(briefIn({ ...o, role }), sweary); }
  assert.match(brief({ ...o, role: "sub" }), clean); assert.match(briefIn({ ...o, role: "sub" }), clean); assert.match(briefIn({ ...o, name: null, role: "crew" }), clean);
  assert.doesNotMatch(TALKER, /shit|damn/);
  assert.match(briefIn({ ...o, name: null, role: "crew" }), /No jokes/);
});

test("only the ones who run jobs get called names, and only on their own phone", () => {
  const can = { name: "Milton", profileId: null, sure: true, people: [], jobs: [], rows: [] }, o = { name: "Vic", today: DAY, workDate: DAY, now: "9 AM", items: [], days: [DAY], missed: "" };
  assert.match(briefBoss(can), /dickhead/); assert.doesNotMatch(briefBoss({ ...can, sure: false }), /dickhead/);
  for (const role of ["crew", "sub", "pm", "office"]) assert.doesNotMatch(brief({ ...o, role }) + briefIn({ ...o, role }) + TALKER, /dickhead|numbnuts/);
});

test("our own job codes never reach the person an order goes to", () => {
  assert.equal(order({ kind: "email", who: ["E1"], text: "You're at Alder Street (J1) on Monday." }).order.text, "You're at Alder Street on Monday.");
});
test("news from the background rides with their next words, one time", async () => {
  const news = []; const c = call([[text("Got it.")], [text("Vic is good for Monday.")], [text("Ok.")]], { news });
  c.line.heard("Call Vic"); await wait(5); news.push("Vic: settled");
  c.line.heard("And what about Birch"); await wait(5); c.line.heard("Fine then"); await wait(5);
  assert.match(JSON.stringify(c.asked[1].at(-1)), /Vic: settled/); assert.equal(news.length, 0); assert.doesNotMatch(JSON.stringify(c.asked[2].at(-1)), /Vic: settled/); c.line.close();
});
test("when it goes quiet he brings the news himself", async () => {
  const news = []; const c = call([[text("Got it.")], [text("Vic is good for Monday.")]], { news, silence: 30 });
  c.line.heard("Call Vic"); await wait(5); news.push("Vic: settled"); await wait(40);
  assert.match(c.said(), /Vic is good for Monday/); assert.doesNotMatch(c.said(), /still there/); c.line.close();
});

test("he can be cut off from his first word to his last", async () => {
  for (const calledIn of [true, false]) {
    const c = call([[text("Breen is on Monday with Dave.")], [text("Yeah, go ahead.")]], { calledIn });
    c.line.heard("What's on Monday?"); await wait(5); c.line.interrupted("Breen is on"); c.line.heard("Hey"); await wait(5);
    assert.ok(c.sent.filter((m) => m.type === "text").every((m) => m.interruptible === true)); assert.match(JSON.stringify(c.asked[1].at(-1)), /want to talk.*go ahead/); c.line.close();
  }
});
test("his own voice on a speaker guards one answer, then he can be cut off again", async () => {
  const c = call([[text("If Ned can't make it on Monday, who fills in for him?")], [text("Who fills in?")], [text("Dan it is.")]]);
  c.line.heard("Yes we are on"); await wait(5); c.line.interrupted("If Ned can't make it"); c.line.heard("If Ned can't make it,"); await wait(5); c.line.heard("Dan does"); await wait(5);
  const cut = (t) => c.sent.find((m) => m.token === t).interruptible; assert.equal(cut("Who fills in?"), false); assert.equal(cut("Dan it is."), true); c.line.close();
});
test("a Hello? on top of his first words gets the opening one more time, anything else gets an answer", async () => {
  const a = call([[text("Hi again.")]]); a.line.interrupted("Hey"); a.line.heard("Hello?"); assert.equal(a.sent.filter((m) => m.token === "Hey Vic.").length, 2); a.line.interrupted("Hey"); a.line.heard("Hello?"); await wait(5); assert.equal(a.asked.length, 1); a.line.close();
  const b = call([[text("Sure.")]]); b.line.interrupted("Hey"); b.line.heard("Not now, I'm driving"); await wait(5); assert.equal(b.asked.length, 1); b.line.close();
});
test("cut off and then silence, he checks in instead of hanging there", async () => {
  const c = call([[text("A long answer. ".repeat(80))]], { calledIn: true, perChar: 1, silence: 30 });
  c.line.heard("What's on?"); await wait(10); c.line.interrupted("A long"); await wait(60); assert.match(c.said(), /still there/); c.line.close();
});
