import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import { PhoneCall, fullSentence } from "../call.mjs";
import { FRAME_BYTES, encodeAudio, parseFrame } from "../lib.mjs";
import { frame } from "./helpers.mjs";

/** A stand-in for the media socket NextOffy opens. */
class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1;
    this.sent = [];
  }

  send(bytes) {
    this.sent.push(parseFrame(bytes));
  }

  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.emit("close");
  }
}

const START = {
  type: "start",
  protocol: "nextoffy.media/2",
  installation: "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c10",
  meeting: "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c99",
  owner: { id: "u1", name: "Jay", participant: null },
  participant: "p-bot",
  streams: [
    { id: 1, kind: "audio", direction: "from_meeting", source: "mix_minus" },
    { id: 4, kind: "audio", direction: "to_meeting" },
  ],
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The caller speaks: 400 ms of speech, then a pause that ends it. */
function callerSays(ws, seq = { n: 0 }, speech = 20) {
  for (let i = 0; i < speech; i += 1) ws.emit("message", encodeAudio(seq.n++, frame(6000), 1), true);
  for (let i = 0; i < 40; i += 1) ws.emit("message", encodeAudio(seq.n++, frame(20), 1), true);
}

function phone({ reply = ["Sure, I'll tell him. ", "Goodbye! [[END]]"], start = START, own = { instructions: "Back on Monday." }, log, said } = {}) {
  const ws = new FakeSocket();
  const commands = [];
  const prompts = [];
  const call = new PhoneCall({
    ws,
    start,
    callerName: "Ann",
    own,
    command: async (name, params) => commands.push({ name, params }),
    transcribe: async () => "Please tell Jay I'll be late. Bye!",
    // 100 ms of sound per sentence spoken.
    async *speak() {
      yield Buffer.alloc(FRAME_BYTES * 5, 1);
    },
    async *think(prompt) {
      prompts.push(prompt);
      for (const part of reply) yield part;
    },
    write: async () => "Ann will be late.",
    pickup: { wait: 0, lead: 0 },
    log,
    said,
  });
  return { ws, call, commands, prompts };
}

test("a call: greet, listen, answer, hang up and tell the owner", async () => {
  const { ws, call, commands, prompts } = phone();
  await call.begin();
  await call.player.drained();
  const greetingFrames = ws.sent.length;
  assert.equal(greetingFrames, 5);
  assert.ok(ws.sent.every((f) => f.stream === 4 && f.kind === 0 && f.payload.length === FRAME_BYTES));
  assert.deepEqual(ws.sent.map((f) => f.seq), [0, 1, 2, 3, 4]);

  callerSays(ws);
  await wait(400);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].system, /Back on Monday\./);
  assert.deepEqual(prompts[0].messages, [{ role: "user", content: "Please tell Jay I'll be late. Bye!" }]);
  // Two sentences, 5 frames each, after the greeting.
  assert.equal(ws.sent.length, greetingFrames + 10);
  await call.done;
  assert.deepEqual(commands.map((c) => c.name), ["calls.leave", "owner.notify"]);
  assert.equal(commands[0].params.call, START.meeting);
  assert.match(commands[1].params.text, /Ann called/);
  assert.match(commands[1].params.text, /Ann will be late\./);
  assert.equal(ws.readyState, 3);
  assert.deepEqual(call.transcript.map((t) => t.who), ["assistant", "caller", "assistant"]);
  assert.equal(call.transcript[2].text, "Sure, I'll tell him. Goodbye!");
});

test("a personal call talks to its owner and closes without delegated actions", async () => {
  const { ws, call, commands, prompts } = phone();
  call.personal = true;
  await call.begin();
  callerSays(ws);
  await wait(400);
  await call.done;
  assert.match(prompts[0].system, /speaking directly with your owner/);
  assert.deepEqual(commands, []);
  assert.equal(ws.readyState, 3);
});

test("the account language controls a personal greeting and overrides old provider settings", async () => {
  const { call } = phone({ start: { ...START, personal_call: true, owner: { ...START.owner, language: "zh-CN" } }, own: { language: "en" } });
  await call.begin();
  assert.equal(call.language, "zh");
  assert.match(call.greeted, /^你好/);
  await call.leave("test");
  await call.done;
});

test("names and words go to the call log only", async () => {
  const logged = [];
  const said = [];
  const { ws, call } = phone({ log: (...parts) => logged.push(parts.join(" ")), said: (line) => said.push(line) });
  await call.begin();
  callerSays(ws);
  await wait(400);
  await call.done;
  assert.deepEqual(said.slice(0, 2), ["answered a call from Ann", "caller: Please tell Jay I'll be late. Bye!"]);
  assert.match(said[2], /^assistant: Sure, I'll tell him\./);
  assert.doesNotMatch(logged.join("\n"), /Ann|late|tell him/);
});

test("a delegated call preserves the owner's custom greeting", async () => {
  const { call } = phone({ start: { ...START, owner: { ...START.owner, language: "zh-CN" } }, own: { language: "en", greeting: "Custom greeting" } });
  await call.begin();
  assert.equal(call.language, "zh");
  assert.match(call.greeted, /^你好，我是 .* 的 AI 助理。 通话会转成文字，最多保存 30 天。 Custom greeting$/);
  await call.leave("test");
  await call.done;
});

test("without a summary the note passes on what the caller said", async () => {
  const { ws, call, commands } = phone();
  call.write = async () => "";
  await call.begin();
  callerSays(ws);
  await wait(400);
  await call.done;
  assert.match(commands.at(-1).params.text, /They said: Please tell Jay I'll be late\. Bye!/);
});

test("the caller hanging up ends the call and still notes it", async () => {
  const { ws, call, commands } = phone();
  await call.begin();
  ws.emit("message", JSON.stringify({ type: "stop", reason: "call_ended" }), false);
  await call.done;
  assert.deepEqual(commands.map((c) => c.name), ["owner.notify"]);
  assert.match(commands[0].params.text, /hung up without saying anything/);
});

test("talking over the bot stops it", async () => {
  const { ws, call } = phone();
  // A long greeting: 2 s of sound.
  call.speak = async function* () {
    yield Buffer.alloc(FRAME_BYTES * 100, 1);
  };
  await call.begin();
  assert.ok(call.player.busy);
  for (let i = 0; i < 5; i += 1) ws.emit("message", encodeAudio(i, frame(6000), 1), true);
  assert.ok(!call.player.busy);
  call.finish("test");
  await call.done;
});

test("a voice that fails does not bring the bot down", async () => {
  const { ws, call, commands } = phone({ reply: ["One. ", "Two. ", "Three."] });
  const logged = [];
  call.log = (line) => logged.push(line);
  let thinking = 0;
  call.speak = async function* () {
    throw new Error("ElevenLabs text-to-speech answered 401");
  };
  // Slow replies, so the caller cuts in while sentences wait to be spoken.
  call.think = async function* () {
    thinking += 1;
    yield "One. ";
    await wait(50);
    yield "Two. ";
  };
  await call.begin();
  const seq = { n: 0 };
  callerSays(ws, seq);
  await wait(20);
  callerSays(ws, seq);
  await wait(400);
  assert.equal(thinking, 2);
  assert.ok(logged.some((line) => line.includes("speaking failed")), logged.join("\n"));
  call.finish("test");
  await call.done;
  // The owner's note says why the caller heard nothing.
  assert.match(commands.at(-1).params.text, /ElevenLabs failed/);
});

test("the first full sentence sets the call's language, and speech to text keeps it", async () => {
  const { ws, call } = phone({ reply: ["Got it. Anything else?"] });
  const asked = [];
  const heard = [
    { text: "Hi", language: "spa" },
    { text: "Please tell Jay I'll be late.", language: "eng" },
    { text: "No, that's all", language: "hin" },
  ];
  call.transcribe = async (_pcm, _signal, language) => {
    asked.push(language);
    return heard.shift();
  };
  await call.begin();
  const seq = { n: 0 };
  for (let i = 0; i < 3; i += 1) {
    callerSays(ws, seq);
    await wait(400);
  }
  // "Hi" is too short to decide; the next sentence sets English for the rest.
  assert.deepEqual(asked, [undefined, undefined, "eng"]);
  assert.equal(call.language, "eng");
  call.leave("test");
  await call.done;
});

test("the caller asks for another language: the bot switches and keeps it", async () => {
  const { ws, call } = phone();
  let turn = 0;
  call.think = async function* () {
    turn += 1;
    yield turn === 2 ? "[[LANG:zh]]好的，我们说中文。" : "Got it. Anything else?";
  };
  const asked = [];
  const heard = [
    { text: "Please tell Jay I'll be late.", language: "eng" },
    { text: "Can you speak Chinese?", language: "eng" },
    { text: "没有了", language: "zho" },
  ];
  call.transcribe = async (_pcm, _signal, language) => {
    asked.push(language);
    return heard.shift();
  };
  await call.begin();
  const seq = { n: 0 };
  for (let i = 0; i < 3; i += 1) {
    callerSays(ws, seq);
    await wait(400);
  }
  assert.equal(call.language, "zh");
  assert.deepEqual(asked, [undefined, "eng", "zh"]);
  // The marker is never spoken.
  assert.ok(call.transcript.every((t) => !t.text.includes("[[LANG")));
  call.leave("test");
  await call.done;
});

test("the greeting waits for the caller's audio, then a moment", async () => {
  const ws = new FakeSocket();
  const call = new PhoneCall({
    ws,
    start: START,
    own: {},
    command: async () => {},
    transcribe: async () => "",
    async *speak() {
      yield Buffer.alloc(FRAME_BYTES, 1);
    },
    async *think() {},
    write: async () => "",
    pickup: { wait: 1_000, lead: 50 },
  });
  const begun = call.begin();
  await wait(100);
  assert.equal(ws.sent.length, 0);
  ws.emit("message", encodeAudio(0, frame(20), 1), true);
  await wait(20);
  assert.equal(ws.sent.length, 0);
  await begun;
  await call.player.drained();
  assert.equal(ws.sent.length, 1);
  call.leave("test");
  await call.done;
});

test("a full sentence in Chinese sets the language too", () => {
  assert.equal(fullSentence("我想问他明天能不能来我家。"), true);
  assert.equal(fullSentence("嗯。"), false);
  assert.equal(fullSentence("没有了"), false);
  assert.equal(fullSentence("Please tell Jay"), true);
  assert.equal(fullSentence("Uh, no"), false);
});

test("the owner's language greets and starts the call; a caller in another language switches it once", async () => {
  const { ws, call } = phone({ reply: ["好的。"] });
  call.own = { language: "zh" };
  const asked = [];
  const heard = [
    { text: "嗯", language: "zho" },
    { text: "Hello, I'd like to speak with Jay please", language: "eng" },
    { text: "嗯，好的", language: "zho" },
  ];
  call.transcribe = async (_pcm, _signal, language) => {
    asked.push(language);
    return heard.shift();
  };
  call.language = "zh";
  await call.begin();
  assert.match(call.greeted, /^你好，我是/);
  const seq = { n: 0 };
  for (const speech of [20, 75, 20]) {
    callerSays(ws, seq, speech);
    await wait(500);
  }
  // Short replies are heard in Chinese until the caller's first full sentence (English) settles it.
  assert.deepEqual(asked, ["zh", undefined, "eng"]);
  assert.equal(call.language, "eng");
  call.leave("test");
  await call.done;
});

test("a refused Claude key still gives the owner a note, with the reason", async () => {
  const { ws, call, commands } = phone();
  const refuse = Object.assign(new Error("invalid x-api-key"), { status: 401 });
  call.think = async function* () {
    throw refuse;
  };
  call.write = async () => {
    throw refuse;
  };
  await call.begin();
  callerSays(ws);
  await wait(100);
  call.finish("test");
  await call.done;
  const { name, params } = commands.at(-1);
  assert.equal(name, "owner.notify");
  assert.match(params.text, /They said: Please tell Jay/);
  assert.match(params.text, /Anthropic \(Claude\) refused your API key \(401\)/);
});
