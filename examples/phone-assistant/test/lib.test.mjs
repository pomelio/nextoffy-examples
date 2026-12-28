import assert from "node:assert/strict";
import { test } from "node:test";

import {
  END_MARKER,
  FRAME_BYTES,
  Framer,
  SentenceSplitter,
  VoiceDetector,
  callPrompt,
  courtesy,
  encodeAudio,
  greeting,
  languageCode,
  messagesFrom,
  otherLanguage,
  parseFrame,
  rms,
  stripEnd,
  summaryPrompt,
  wav,
  speechOptions,
  takeLanguage,
} from "../lib.mjs";
import { frame } from "./helpers.mjs";


test("frames go out on stream 4 and come back apart", () => {
  const pcm = frame(1000);
  const bytes = encodeAudio(7, pcm);
  assert.equal(bytes.length, 6 + FRAME_BYTES);
  assert.deepEqual([bytes[0], bytes[1]], [4, 0]);
  const parsed = parseFrame(bytes);
  assert.equal(parsed.stream, 4);
  assert.equal(parsed.kind, 0);
  assert.equal(parsed.seq, 7);
  assert.ok(parsed.payload.equals(pcm));
  assert.equal(parseFrame(Buffer.alloc(3)), null);
  assert.equal(encodeAudio(2 ** 32 + 1, pcm).readUInt32BE(2), 1);
});

test("loudness tells speech from silence", () => {
  assert.equal(rms(Buffer.alloc(FRAME_BYTES)), 0);
  assert.ok(rms(frame(4000)) > 2000);
});

test("the detector cuts an utterance out of the call", () => {
  const detector = new VoiceDetector({ endFrames: 5 });
  const events = [];
  const feed = (level, count) => {
    for (let i = 0; i < count; i += 1) {
      const found = detector.push(frame(level));
      if (found) events.push(found);
    }
  };
  feed(50, 30); // background
  assert.equal(events.length, 0);
  feed(5000, 20); // speech
  assert.deepEqual(events.map((e) => e.type), ["start"]);
  assert.ok(detector.speaking);
  feed(50, 5); // a pause long enough to end it
  assert.deepEqual(events.map((e) => e.type), ["start", "end"]);
  const speech = events[1].pcm;
  // The speech, plus the frames kept from before it started; not the pause.
  assert.ok(speech.length >= 20 * FRAME_BYTES && speech.length <= 30 * FRAME_BYTES, String(speech.length));
  assert.ok(!detector.speaking);
  // A single click is not speech.
  feed(5000, 1);
  feed(50, 10);
  assert.equal(events.length, 2);
});

test("a long utterance is cut at its limit", () => {
  const detector = new VoiceDetector({ maxFrames: 50 });
  const types = [];
  for (let i = 0; i < 60; i += 1) {
    const found = detector.push(frame(5000));
    if (found) types.push(found.type);
  }
  // Cut at 50 frames; speech that goes on starts the next utterance.
  assert.deepEqual(types.slice(0, 2), ["start", "end"]);
});

test("WAV wraps the call's PCM", () => {
  const file = wav(Buffer.alloc(480), 24_000);
  assert.equal(file.length, 44 + 480);
  assert.equal(file.toString("ascii", 0, 4), "RIFF");
  assert.equal(file.toString("ascii", 8, 12), "WAVE");
  assert.equal(file.readUInt32LE(24), 24_000);
  assert.equal(file.readUInt32LE(40), 480);
});

test("the framer cuts speech into whole 20 ms frames", () => {
  const framer = new Framer();
  assert.equal(framer.push(Buffer.alloc(FRAME_BYTES - 2)).length, 0);
  const frames = framer.push(Buffer.alloc(FRAME_BYTES + 4));
  assert.equal(frames.length, 2);
  assert.ok(frames.every((f) => f.length === FRAME_BYTES));
  const last = framer.flush();
  assert.equal(last.length, 1);
  assert.equal(last[0].length, FRAME_BYTES);
  assert.equal(framer.flush().length, 0);
});

test("streamed text is spoken sentence by sentence", () => {
  const splitter = new SentenceSplitter();
  assert.deepEqual(splitter.push("Hello there! How"), ["Hello there!"]);
  assert.deepEqual(splitter.push(" are you? I'm fine"), ["How are you?"]);
  assert.deepEqual(splitter.push("。好的！"), ["I'm fine。", "好的！"]);
  assert.deepEqual(splitter.push("No end yet"), []);
  assert.deepEqual(splitter.flush(), ["No end yet"]);
  // 3.5 is not the end of a sentence.
  assert.deepEqual(new SentenceSplitter().push("It costs 3.5 dollars. Ok"), ["It costs 3.5 dollars."]);
});

test("the end marker hangs up and is never spoken", () => {
  assert.deepEqual(stripEnd(`Bye for now! ${END_MARKER}`), { text: "Bye for now!", end: true });
  assert.deepEqual(stripEnd("Sure."), { text: "Sure.", end: false });
});

test("the greeting and prompts carry the owner, caller and instructions", () => {
  assert.equal(greeting({ ownerName: "Jay" }), "Hi, I'm Jay's AI assistant. This call is transcribed, and the text is kept for up to 30 days. Jay has just stepped away — what's this about?");
  assert.doesNotMatch(greeting({ ownerName: "Jay" }), /message/i);
  const defaultGreeting = greeting({ ownerName: "Jay" });
  assert.equal(greeting({ ownerName: "Jay", custom: defaultGreeting }), defaultGreeting);
  assert.equal(greeting({ ownerName: "Jay", custom: " 你好，我是 Jay 的助理。 " }), "Hi, I'm Jay's AI assistant. This call is transcribed, and the text is kept for up to 30 days. 你好，我是 Jay 的助理。");
  // One saved from the template before callers were told about the text.
  assert.equal(greeting({ ownerName: "Jay", custom: "Hi, I'm Jay's AI assistant. Jay has just stepped away — what's this about?" }), defaultGreeting);
  // The template of another language: introduced once.
  assert.equal(greeting({ ownerName: "Jay", custom: greeting({ ownerName: "Jay", language: "zh" }) }), "Hi, I'm Jay's AI assistant. This call is transcribed, and the text is kept for up to 30 days. Jay 刚好走开了——请问有什么事？");
  // Every language tells it.
  for (const language of ["en", "zh", "zh-TW", "ja", "ko", "es", "fr", "de", "it"]) assert.match(greeting({ ownerName: "Jay", language, custom: "x" }), /30/);
  const prompt = callPrompt({ ownerName: "Jay", callerName: "Ann", instructions: "Back on Monday.", greeted: "Hi!", now: new Date("2026-12-11T09:00:00Z") });
  assert.match(prompt, /Jay's secretary/);
  assert.match(prompt, /talking with Ann/);
  assert.match(prompt, /Back on Monday\./);
  assert.match(prompt, /already said: "Hi!"/);
  assert.match(prompt, /end_call tool/);
  assert.match(prompt, /Never repeat yourself/);
  assert.match(prompt, /under 25 words/);
  // The agenda: why they call, the kinds of call, steering back, no promises.
  for (const kind of ["Work or a project", "A friend catching up", "Family or school", "A delivery or an appointment", "Sales or a stranger", "Urgent"]) {
    assert.match(prompt, new RegExp(`- ${kind}:`));
  }
  assert.match(prompt, /Never say "leave a message"/);
  assert.match(prompt, /Never promise that Jay will call back/);
  assert.match(prompt, /bring them back kindly/);
  assert.match(prompt, /Never share Jay's phone number, address/);
  assert.match(prompt, /where they differ from the steps above, they win/);
  assert.doesNotMatch(callPrompt({ ownerName: "Jay" }), /instructions for you/);
  const summary = summaryPrompt({ ownerName: "Jay", callerName: "Ann", seconds: 42, transcript: [{ who: "caller", text: "Tell him I'm late" }] });
  assert.match(summary, /42-second call/);
  assert.match(summary, /🔴 Urgent · Family — …/);
  assert.match(summary, /never invent promises/);
  assert.match(summary, /Ann: Tell him I'm late/);
});

test("Claude gets the caller's turns first and alternating", () => {
  const messages = messagesFrom([
    { who: "assistant", text: "Hi, how can I help?" },
    { who: "caller", text: "Is Jay there?" },
    { who: "caller", text: "It's urgent." },
    { who: "assistant", text: "He's away." },
  ]);
  assert.deepEqual(messages, [
    { role: "user", content: "Is Jay there? It's urgent." },
    { role: "assistant", content: "He's away." },
  ]);
});

test("spoken replies keep thinking as low as each model allows", () => {
  assert.deepEqual(speechOptions("claude-haiku-5-5").thinking, { type: "disabled" });
  assert.deepEqual(speechOptions("claude-sonnet-5-5").thinking, { type: "between_tools" });
  assert.equal(speechOptions("claude-opus-5-5").thinking, undefined);
  for (const model of ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]) {
    assert.equal(speechOptions(model).output_config.effort, "low");
    assert.ok(speechOptions(model).max_tokens >= 1024);
  }
});

test("the call confirms the request and asks for anything else before goodbye", () => {
  const prompt = callPrompt({ ownerName: "Jay", callerName: "Bo", greeted: "Hi" });
  assert.match(prompt, /say the key point back/);
  assert.match(prompt, /Anything else\?/);
  assert.match(prompt, /When they say that's all/);
});

test("a short misheard reply doesn't switch the call's language", () => {
  const prompt = callPrompt({ ownerName: "Jay", callerName: "Bo", greeted: "Hi" });
  assert.match(prompt, /Use one language for the whole call/);
  assert.match(prompt, /Start in the language of your greeting.*don't switch because a later reply looks like another language/s);
  assert.match(prompt, /or just thank you \(even if it's partly misheard\)/);
});

test("the language marker is taken out of the spoken text", () => {
  assert.deepEqual(takeLanguage("[[LANG:ZH]] 好的。"), { text: "好的。", language: "zh" });
  assert.deepEqual(takeLanguage("Sure."), { text: "Sure.", language: "" });
  const prompt = callPrompt({ ownerName: "Jay", callerName: "Bo", greeted: "Hi" });
  assert.match(prompt, /Switch only when the caller clearly asks you to speak another language/);
});

test("a language has one code, and courtesies ask for none", () => {
  assert.deepEqual(["zho", "zh-CN", "zh_TW", "eng", "spa", "", undefined].map(languageCode), ["zh", "zh", "zh", "en", "es", "", ""]);
  for (const text of ["Bye bye.", "OK, thank you!", "Thanks, bye"]) assert.ok(courtesy(text), text);
  for (const text of ["English please, do you speak it?", "拜拜", "Can you speak English?", ""]) assert.ok(!courtesy(text), text);
});

test("a reply in another language is told by its letters", () => {
  assert.ok(otherLanguage("Thanks for calling, goodbye!", "zh"));
  assert.ok(!otherLanguage("好的，我会告诉 Jay Liu。", "zh"));
  assert.ok(!otherLanguage("OK!", "zh"));
  assert.ok(otherLanguage("好的，再见！", "en"));
  assert.ok(!otherLanguage("I'll tell 小明 you called.", "en"));
  assert.ok(!otherLanguage("Adiós, gracias.", "en"));
  assert.ok(!otherLanguage("Goodbye now", ""));
});
