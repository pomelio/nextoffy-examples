import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Captions, SpeakerTally, pieces, translate, translationRequest, wanted } from "../captions.mjs";
import { FRAME_BYTES, encodeAudio, parseFrame, speechOptions } from "../lib.mjs";
import { MeetingEars, MeetingSeat, SILENT, called, minutesText } from "../meeting.mjs";
import { MeetingPlan } from "../meeting-plan.mjs";
import { LiveTranscriber, realtimeUrl } from "../realtime.mjs";
import { frame } from "./helpers.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeSocket extends EventEmitter {
  readyState = 1;
  audio = [];
  texts = [];

  send(data) {
    if (typeof data === "string") this.texts.push(JSON.parse(data));
    else this.audio.push(parseFrame(data));
  }

  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.emit("close");
  }

  tell(message) {
    this.emit("message", JSON.stringify(message), false);
  }

  hear(level, count = 1, stream = 1) {
    for (let i = 0; i < count; i += 1) this.emit("message", encodeAudio(i, frame(level), stream), true);
  }
}

/** Speech to text that says what the test wants. */
class FakeEars {
  constructor(options) {
    Object.assign(this, options);
    this.frames = [];
    this.stopped = false;
  }

  push(pcm) {
    this.frames.push(pcm);
  }

  stop() {
    this.stopped = true;
  }
}

function live(options = {}) {
  const sockets = [];
  const got = [];
  const ears = new LiveTranscriber({
    key: "el-key",
    onPartial: (text) => got.push(["partial", text]),
    onFinal: (text, language) => got.push(["final", text, language]),
    onFailure: (error) => got.push(["failed", error.status]),
    connect(url, { headers }) {
      const socket = new FakeSocket();
      Object.assign(socket, { url, headers });
      sockets.push(socket);
      return socket;
    },
    retryMs: 5,
    ...options,
  });
  return { ears, sockets, got };
}

const push = (ears, level, count) => {
  for (let i = 0; i < count; i += 1) ears.push(frame(level));
};

test("speech to text opens when someone speaks, with the second before", () => {
  const { ears, sockets, got } = live();
  push(ears, 10, 200);
  assert.equal(sockets.length, 0, "silence costs nothing");
  push(ears, 6000, 5);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].headers["xi-api-key"], "el-key");
  assert.doesNotMatch(sockets[0].url, /el-key/);
  assert.deepEqual(sockets[0].texts, [], "nothing before the session starts");
  sockets[0].tell({ message_type: "session_started", session_id: "s", config: {} });
  // A second before the third loud frame, and the two after it.
  const sent = sockets[0].texts.reduce((sum, chunk) => sum + Buffer.from(chunk.audio_base_64, "base64").length, 0);
  assert.equal(sent, 50 * FRAME_BYTES);
  assert.deepEqual({ ...sockets[0].texts[0], audio_base_64: "" }, { message_type: "input_audio_chunk", audio_base_64: "", commit: false, sample_rate: 24_000 });
  sockets[0].tell({ message_type: "partial_transcript", text: "We rel" });
  sockets[0].tell({ message_type: "committed_transcript", text: "We release on Friday." });
  sockets[0].tell({ message_type: "committed_transcript_with_timestamps", text: "We release on Friday.", language_code: "en", words: [] });
  assert.deepEqual(got, [["partial", "We rel"], ["final", "We release on Friday.", "en"]]);
  ears.stop();
  const url = new URL(realtimeUrl());
  assert.equal(url.searchParams.get("audio_format"), "pcm_24000");
  assert.equal(url.searchParams.get("commit_strategy"), "vad");
});

test("a sentence whose language never comes is passed on without it", async () => {
  const { ears, sockets, got } = live();
  push(ears, 6000, 5);
  sockets[0].tell({ message_type: "session_started" });
  sockets[0].tell({ message_type: "committed_transcript", text: "Hello." });
  await wait(450);
  assert.deepEqual(got, [["final", "Hello.", ""]]);
  ears.stop();
});

test("it rests while nobody speaks and comes back", async () => {
  const { ears, sockets } = live({ idleMs: 30 });
  push(ears, 6000, 5);
  sockets[0].tell({ message_type: "session_started" });
  await wait(50);
  push(ears, 10, 2);
  assert.equal(sockets[0].readyState, 3);
  push(ears, 6000, 5);
  assert.equal(sockets.length, 2);
  ears.stop();
});

test("a broken connection is opened again; a refused key is not", async () => {
  const { ears, sockets, got } = live();
  push(ears, 6000, 5);
  sockets[0].tell({ message_type: "session_started" });
  sockets[0].close();
  push(ears, 6000, 5);
  await wait(30);
  assert.equal(sockets.length, 2);
  assert.deepEqual(got, []);
  sockets[1].tell({ message_type: "quota_exceeded", error: "no credits" });
  assert.deepEqual(got, [["failed", 402]]);
  push(ears, 6000, 5);
  await wait(30);
  assert.equal(sockets.length, 2);
});

test("trying again ends after five failures", async () => {
  const { ears, sockets, got } = live({ retryMs: 1 });
  push(ears, 6000, 5);
  for (let i = 0; i < 5; i += 1) {
    sockets.at(-1).emit("error", new Error("no route"));
    await wait(25);
  }
  assert.equal(sockets.length, 5);
  assert.deepEqual(got, [["failed", undefined]]);
  ears.stop();
});

test("only the chosen languages that differ are translated", () => {
  assert.deepEqual(wanted(["en", "ja"], "zho"), ["en", "ja"]);
  assert.deepEqual(wanted(["en", "zh-CN", "ko"], "zh"), ["en", "ko"]);
  assert.deepEqual(wanted(["en"], "eng"), []);
  assert.deepEqual(wanted(["en"], ""), ["en"]);
});

test("a long text is cut at the end of a sentence", () => {
  const parts = pieces(`${"a".repeat(300)}. ${"b".repeat(300)}`);
  assert.deepEqual(parts.map((part) => part.length), [301, 300]);
  assert.ok(pieces("字".repeat(1200)).every((part) => part.length <= 480));
});

test("the translation request asks for exactly the languages", async () => {
  const options = speechOptions("claude-haiku-5-5");
  const request = translationRequest({ model: "claude-haiku-5-5", options, text: "周五发布", languages: ["en"], before: ["好"] });
  assert.deepEqual(request.thinking, { type: "disabled" });
  assert.equal(request.output_config.effort, "low");
  assert.deepEqual(request.output_config.format.schema.required, ["en"]);
  assert.match(request.messages[0].content, /<caption>周五发布<\/caption>/);
  const answer = (stop_reason, text) => ({ messages: { create: async () => ({ stop_reason, content: [{ type: "text", text }] }) } });
  const ask = (client) => translate({ client, model: "m", options, text: "x", languages: ["en"], before: [] });
  assert.deepEqual(await ask(answer("end_turn", '{"en":"Friday"}')), { en: "Friday" });
  await assert.rejects(ask(answer("max_tokens", '{"en":"Fri')), /stopped early/);
});

function captions(options = {}) {
  const sent = [];
  const failed = [];
  let ears;
  const made = new Captions({
    send: (message) => sent.push(message),
    key: "k",
    translate: async ({ languages }) => Object.fromEntries(languages.map((language) => [language, `(${language})`])),
    failed: (service, error) => failed.push([service, error.status]),
    transcriber: (made) => (ears = new FakeEars(made)),
    ...options,
  });
  return { captions: made, sent, failed, ears: () => ears };
}

test("captions: nothing is heard until the room wants them", async () => {
  const { captions: made, sent, ears } = captions();
  made.push(frame(6000));
  assert.equal(ears(), undefined);
  made.set({ on: true, languages: ["en", "tlh"] });
  made.push(frame(6000));
  made.speakers.heard({ active: "p-5", levels: [] });
  ears().onPartial("我们");
  ears().onPartial("我们周五");
  ears().onFinal("我们周五发布。", "zho");
  await wait(5);
  assert.deepEqual(sent.map(({ id, ...rest }) => rest), [
    { type: "caption", text: "我们", final: false, speaker: "p-5" },
    { type: "caption", text: "我们周五发布。", final: true, speaker: "p-5", language: "zh" },
    { type: "caption", text: "我们周五发布。", final: true, speaker: "p-5", language: "zh", translations: { en: "(en)" } },
  ]);
  assert.equal(new Set(sent.map((message) => message.id)).size, 1, "one sentence, one id");
  const first = ears();
  made.set({ on: false, languages: [] });
  assert.ok(first.stopped);
  made.push(frame(6000));
  assert.equal(ears(), first, "no more sound goes out");
});

test("captions that cannot go on are switched off; they can be asked for again", () => {
  const { captions: made, sent, failed, ears } = captions();
  made.set({ on: true, languages: [] });
  made.push(frame(6000));
  const first = ears();
  first.onFailure(Object.assign(new Error("no credits"), { status: 402 }));
  assert.deepEqual(sent, [{ type: "captions", on: false }]);
  assert.deepEqual(failed, [["ElevenLabs", 402]]);
  made.push(frame(6000));
  assert.equal(ears(), first);
  made.set({ on: true, languages: [] });
  made.push(frame(6000));
  assert.notEqual(ears(), first);
});

test("a failing translation leaves the original and is told once", async () => {
  const { captions: made, sent, failed, ears } = captions({ translate: async () => { throw Object.assign(new Error("busy"), { status: 529 }); } });
  made.set({ on: true, languages: ["ja"] });
  made.push(frame(6000));
  ears().onFinal("One.", "en");
  await wait(1);
  ears().onFinal("Two.", "en");
  await wait(1);
  assert.equal(sent.length, 2);
  assert.deepEqual(failed, [["Anthropic (Claude)", 529]]);
});

test("a sentence belongs to whoever spoke most of it", () => {
  const tally = new SpeakerTally();
  tally.heard({ active: "a", levels: [] });
  tally.heard({ active: "b", levels: [] });
  tally.heard({ active: "b", levels: [] });
  tally.heard({ active: "bot", levels: [{ participant: "bot", level: 1, speaking: true }] }, "bot");
  assert.equal(tally.take(), "b");
  assert.equal(tally.take(), "b", "nobody new spoke");
});

test("it is called by its role or its owner's name", () => {
  for (const text of ["Secretary, when is he back?", "秘书，他什么时候到？", "What does Jay think?", "Jay's part is done", "Asistente, ¿estás?"]) assert.ok(called(text, "Jay Liu"), text);
  for (const text of ["We release on Friday", "I saw a blue jaybird"]) assert.ok(!called(text, "Jay Liu"), text);
  assert.ok(called("小明在吗", "小明"));
});

const START = {
  type: "start",
  installation: "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c10",
  meeting: "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c99",
  title: "Weekly sync",
  owner: { id: "u1", name: "Jay", participant: null, language: "en" },
  participant: "p-bot",
  streams: [
    { id: 1, kind: "audio", direction: "from_meeting", source: "mix_minus" },
    { id: 4, kind: "audio", direction: "to_meeting" },
  ],
};

function seat({ reply = "I'll pass that on to Jay.", options = {} } = {}) {
  const ws = new FakeSocket();
  const commands = [];
  const prompts = [];
  const written = [];
  const spoken = [];
  const failed = [];
  let ears;
  const made = new MeetingSeat({
    ws,
    start: START,
    own: { instructions: "Back on Monday." },
    captions: (send, heard, fault) => new Captions({ send, heard, failed: fault, key: "k", always: true, own: "p-bot", translate: async () => ({}), transcriber: (options) => (ears = new FakeEars(options)) }),
    command: async (name, params) => commands.push({ name, params }),
    async *speak(text) {
      spoken.push(text);
      yield Buffer.alloc(FRAME_BYTES * 5, 1);
    },
    async *think(prompt) {
      prompts.push(prompt);
      yield typeof reply === "function" ? reply() : reply;
    },
    write: async (prompt) => (written.push(prompt), "• They release on Friday."),
    failed: (service, error) => failed.push([service, error.status]),
    settleMs: 0,
    ...options,
  });
  const company = () => ws.tell({ type: "speakers", active: null, levels: [{ participant: "p-bot", level: 0, speaking: false }, { participant: "p-1", level: 0.3, speaking: true }] });
  return { ws, seat: made, commands, prompts, written, spoken, failed, company, ears: () => ears };
}

test("in the owner's place: it introduces itself before it listens, then stays silent", async () => {
  const { ws, spoken, company, prompts, ears, seat: made } = seat();
  ws.tell({ type: "speakers", active: null, levels: [{ participant: "p-bot", level: 0, speaking: false }] });
  await wait(20);
  assert.deepEqual(spoken, [], "nobody to introduce itself to");
  ws.hear(6000, 5);
  assert.equal(ears(), undefined);
  company();
  await wait(250);
  assert.match(spoken[0], /Jay's AI assistant.*transcribed.*30 days/s);
  ws.hear(6000, 5);
  assert.equal(ears().frames.length, 5);
  // Long after it spoke, people talk to each other.
  made.spokeAt = 0;
  ears().onFinal("We release on Friday.", "en");
  await wait(20);
  assert.equal(prompts.length, 0);
  assert.deepEqual(ws.texts, [], "no captions unless the room wants them");
  made.finish("test");
  await made.done;
});

test("called by name it answers with what it knows", async () => {
  const { ws, seat: made, spoken, company, prompts, ears } = seat();
  company();
  await wait(250);
  ws.hear(6000, 1);
  ears().onFinal("We release on Friday.", "en");
  ears().onFinal("Can Jay do the demo?", "en");
  await wait(200);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].system, /Never agree to a time/);
  assert.match(prompts[0].system, /Back on Monday\./);
  assert.match(prompts[0].messages[0].content, /We release on Friday\.\n.*Can Jay do the demo\?/);
  assert.equal(spoken.at(-1), "I'll pass that on to Jay.");
  assert.ok(ws.audio.every((one) => one.stream === 4));
  made.finish("test");
  await made.done;
});

test("talk about the owner is not a question for the bot", async () => {
  const { ws, seat: made, spoken, company, ears } = seat({ reply: SILENT });
  company();
  await wait(250);
  ws.hear(6000, 1);
  const before = spoken.length;
  ears().onFinal("Jay fixed that yesterday.", "en");
  await wait(20);
  assert.equal(spoken.length, before);
  made.finish("test");
  await made.done;
});

test("the owner comes: it leaves without a command and tells them what they missed", async () => {
  const { ws, seat: made, company, commands, written, ears } = seat();
  company();
  await wait(250);
  ws.hear(6000, 1);
  made.spokeAt = 0;
  ears().onFinal("We release on Friday.", "en");
  ws.tell({ type: "stop", reason: "owner_took_over" });
  await made.done;
  assert.deepEqual(commands.map(({ name }) => name), ["owner.notify"]);
  assert.match(commands[0].params.text, /^🗒 Weekly sync: so far\n\n• They release on Friday\./);
  assert.match(written[0], /has just joined/);
  assert.ok(ears().stopped);
  assert.equal(ws.readyState, 3);
});

test("after the meeting the owner gets minutes; without Claude, the last words", async () => {
  const { ws, seat: made, company, commands, ears } = seat({ options: { write: async () => { throw new Error("overloaded"); } } });
  company();
  await wait(250);
  ws.hear(6000, 1);
  made.spokeAt = 0;
  ears().onFinal("We release on Friday.", "en");
  ws.tell({ type: "stop", reason: "meeting_ended" });
  await made.done;
  assert.match(commands[0].params.text, /what was said\n\nI could not write a summary\..*\n• We release on Friday\./);
});

test("nobody comes: it waits, leaves and says so", async () => {
  const { seat: made, commands } = seat({ options: { aloneMs: 30, tickMs: 10 } });
  await wait(80);
  await made.done;
  assert.deepEqual(commands.map(({ name }) => name), ["meetings.leave", "owner.notify"]);
  assert.match(commands[1].params.text, /nobody came/);
});

test("without its voice it cannot say who is listening: it leaves", async () => {
  const { seat: made, commands, failed, company } = seat({ options: { async *speak() { throw Object.assign(new Error("refused"), { status: 401 }); } } });
  company();
  await wait(30);
  await made.done;
  assert.deepEqual(commands.map(({ name }) => name), ["meetings.leave"]);
  assert.deepEqual(failed, [["ElevenLabs", 401]]);
});

test("beside the owner: sound is dropped until captions are on", () => {
  const ws = new FakeSocket();
  let ears;
  let ready = false;
  new MeetingEars({
    ws,
    start: { ...START, participant: undefined, streams: START.streams.slice(0, 1) },
    prepare: () => ready,
    captions: (send) => new Captions({ send, key: "k", failed() {}, transcriber: (options) => (ears = new FakeEars(options)) }),
  });
  ws.hear(6000, 3);
  assert.equal(ears, undefined);
  // Without the owner's key they go off at once.
  ws.tell({ type: "captions", on: true, languages: [] });
  assert.deepEqual(ws.texts, [{ type: "captions", on: false }]);
  ready = true;
  ws.tell({ type: "captions", on: true, languages: [] });
  ws.hear(6000, 3);
  assert.equal(ears.frames.length, 3);
  assert.deepEqual(ws.audio, [], "it never speaks");
  ws.tell({ type: "stop", reason: "owner_left" });
  assert.ok(ears.stopped);
  assert.equal(ws.readyState, 3);
});

test("beside the owner it hands on what was said, and who said it", () => {
  const ws = new FakeSocket();
  let ears;
  const heard = [];
  const on = [];
  new MeetingEars({
    ws,
    start: { ...START, owner: { ...START.owner, participant: "me" }, participant: undefined, streams: START.streams.slice(0, 1) },
    heard: (line) => heard.push(line),
    hears: (is) => on.push(is),
    captions: (send, said) => new Captions({ send, heard: said, key: "k", failed() {}, transcriber: (options) => (ears = new FakeEars(options)) }),
  });
  ws.tell({ type: "captions", on: true, languages: [] });
  ws.hear(6000);
  const says = (who, text) => {
    ws.tell({ type: "speakers", active: who, levels: [] });
    ears.onFinal(text, "en");
  };
  says("me", "Mine");
  says("you", "Yours");
  // They came back with another connection.
  ws.tell({ type: "owner", participant: "me2" });
  says("me2", "Mine again");
  assert.deepEqual(heard, [{ text: "Mine", mine: true }, { text: "Yours", mine: false }, { text: "Mine again", mine: true }]);
  ws.close();
  assert.deepEqual(on, [true, false]);
});

test("the transcript numbers people", () => {
  assert.equal(minutesText([{ who: "person", speaker: "x", text: "Hi" }, { who: "assistant", text: "Hello" }, { who: "person", speaker: "y", text: "Hey" }, { who: "person", speaker: "x", text: "So" }]), "Person 1: Hi\nYou: Hello\nPerson 2: Hey\nPerson 1: So");
});

test("the plan joins after the start, also after a restart, not once the owner came", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "plan-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const went = [];
  const plan = () => new MeetingPlan({ dir, graceMs: 30, go: async (item) => went.push(item.meeting) });
  const first = plan();
  const at = (ms) => new Date(Date.now() + ms).toISOString();
  await first.add({ installation: "i", meeting: "m1", title: "One", starts_at: at(0), duration_minutes: 30 });
  await first.add({ installation: "i", meeting: "m2", title: "Two", starts_at: at(0), duration_minutes: 30 });
  await first.remove("i", "m2");
  await first.add({ installation: "i", meeting: "old", title: "Old", starts_at: at(-3_600_000), duration_minutes: 30 });
  await wait(80);
  assert.deepEqual(went, ["m1"]);
  // A new process in the middle of the meeting.
  const second = plan();
  await second.load();
  await wait(20);
  assert.deepEqual(went, ["m1", "m1"]);
  assert.ok(second.has("i", "m1"));
  await second.forget("i");
  assert.equal(await readFile(join(dir, "meetings.json"), "utf8"), "[]");
  await first.forget("i");
});
