import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

import { WebSocketServer } from "ws";

import { api, completionsClient, responsesClient } from "../../bot-ai/chat.mjs";
import { chosen, engines, missingKeys, openaiSpeak } from "../engines.mjs";
import { FRAME_BYTES, farewell, guessLanguage } from "../lib.mjs";
import { meetingProblem, serviceText } from "../problems.mjs";
import { research } from "../sources.mjs";
import { Resampler } from "../sound.mjs";
import { SpeechCache } from "../speech.mjs";
import { phoneTurn } from "../phone-agent.mjs";

/** A provider that answers what `answer` says and remembers what it was asked. */
let server, sockets, url;
const asked = [];
let answer = () => ({});
let socketEvent = () => {};

before(async () => {
  server = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    const bytes = Buffer.concat(parts);
    const json = request.headers["content-type"]?.startsWith("application/json");
    const call = { path: request.url, headers: request.headers, body: json ? JSON.parse(bytes) : bytes.toString("latin1") };
    asked.push(call);
    const { status = 200, headers = {}, body = {}, events } = answer(call);
    response.writeHead(status, { "content-type": events ? "text/event-stream" : "application/json", ...headers });
    if (events) for (const event of events) response.write(`data: ${JSON.stringify(event)}\n\n`);
    response.end(events ? "data: [DONE]\n\n" : JSON.stringify(body));
  });
  sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket, request) => {
    asked.push({ path: request.url, headers: request.headers });
    const send = (event) => socket.send(JSON.stringify(event));
    socketEvent({ type: "open" }, send);
    socket.on("message", (data) => socketEvent(JSON.parse(String(data)), send));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  process.env.NEXTOFFY_AI_URL = `${url}/ai/v1`;
});
after(() => {
  delete process.env.NEXTOFFY_AI_URL;
  for (const socket of sockets.clients) socket.terminate();
  server.close();
});

const NEXTOFFY = { talk_provider: "nextoffy", hear_provider: "nextoffy", speak_provider: "nextoffy", nextoffy_key: "noa_test" };
const OPENAI = { talk_provider: "openai", hear_provider: "openai", speak_provider: "openai", openai_key: "sk-test" };
const passes = [];
const make = () => engines({ anthropic: (key) => ({ key }), pass: async (installation, fresh) => (passes.push([installation, fresh]), fresh ? "pass-2" : "pass-1"), openaiUrl: `${url}/v1` });
const all = async (stream) => {
  const parts = [];
  for await (const part of stream) parts.push(part);
  return parts;
};
const turn = (talk) => all(phoneTurn({ client: talk.client, model: talk.model, options: talk.options, system: "S", messages: [{ role: "user", content: "Hi" }], signal: new AbortController().signal }));

test("without a choice, the keys an owner had stay in use, and new owners start with NextOffy", () => {
  assert.deepEqual(chosen({}, true), { talk: "nextoffy", hear: "nextoffy", speak: "nextoffy" });
  assert.deepEqual(chosen({ anthropic_key: "a", elevenlabs_key: "e" }, true), { talk: "anthropic", hear: "elevenlabs", speak: "elevenlabs" });
  assert.deepEqual(chosen({ talk_provider: "nextoffy" }, false), { talk: "anthropic", hear: "elevenlabs", speak: "elevenlabs" });
  assert.deepEqual(chosen({ talk_provider: "elevenlabs", hear_provider: "anthropic" }, true), { talk: "nextoffy", hear: "nextoffy", speak: "nextoffy" });
  assert.deepEqual(missingKeys({ talk_provider: "anthropic", hear_provider: "openai", speak_provider: "openai" }), ["Anthropic (Claude)", "OpenAI"]);
  assert.deepEqual(missingKeys(OPENAI), []);
});

test("NextOffy: a phone turn carries the key and the pass, and a hang-up is heard", async () => {
  asked.length = 0;
  answer = () => ({ events: [
    { choices: [{ delta: { content: "Bye " } }] }, { choices: [{ delta: { content: "now." } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "end_call", arguments: "" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] }, finish_reason: "tool_calls" }] },
    { choices: [], usage: { total_tokens: 5 } },
  ] });
  assert.equal((await turn(make().talk("i1", NEXTOFFY))).join(""), "Bye now. [[END]]");
  const [{ path, headers, body }] = asked;
  assert.equal(path, "/ai/v1/chat/completions");
  assert.equal(headers.authorization, "Bearer noa_test");
  assert.equal(headers["x-nextoffy-pass"], "pass-1");
  assert.equal(body.model, "glm-5.3-flash");
  assert.deepEqual(body.messages, [{ role: "system", content: "S" }, { role: "user", content: "Hi" }]);
  assert.equal(body.tools[0].function.name, "end_call");
});

test("NextOffy: without a key the pass is enough, for talking, hearing and speaking", async () => {
  asked.length = 0;
  const { nextoffy_key: _, ...own } = NEXTOFFY;
  assert.deepEqual(missingKeys(own), []);
  answer = () => ({ status: 403, body: { error: { code: "not_connected", message: "no" } } });
  const talk = make().talk("i1", own);
  const error = await talk.client.messages.create({ model: talk.model, max_tokens: 5, messages: [{ role: "user", content: "x" }] }).catch((thrown) => thrown);
  assert.deepEqual([error.status, error.code], [403, "not_connected"]);
  assert.equal(asked.length, 1);
  assert.equal("authorization" in asked[0].headers, false);
  assert.equal(asked[0].headers["x-nextoffy-pass"], "pass-1");
  for (const service of ["NextOffy", "OpenAI"]) assert.match(serviceText("en", { service, status: 401 }), /refused your API key/);
});

test("NextOffy: an expired pass is renewed once; an empty balance is a 402 that says where to top up", async () => {
  asked.length = 0;
  answer = ({ headers }) => (headers["x-nextoffy-pass"] === "pass-2"
    ? { body: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } }
    : { status: 401, body: { type: "error", error: { type: "invalid_pass", code: "invalid_pass", message: "no" } } });
  const talk = make().talk("i1", NEXTOFFY);
  const ask = () => talk.client.messages.create({ model: talk.model, max_tokens: 5, messages: [{ role: "user", content: "x" }] });
  assert.deepEqual(await ask(), { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] });
  assert.equal(asked.length, 2);
  answer = () => ({ status: 402, body: { error: { code: "balance_empty", message: "empty" } } });
  const error = await ask().catch((thrown) => thrown);
  assert.equal(error.status, 402);
  assert.ok(!error.message.includes("noa_test"));
  assert.equal(asked.length, 3);
  for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
    assert.match(serviceText(language, { service: "NextOffy", status: 402 }), /my\.nextoffy\.com/);
    assert.match(meetingProblem(language, "captions", { service: "NextOffy", status: 402 }), /my\.nextoffy\.com/);
    assert.doesNotMatch(serviceText(language, { service: "OpenAI", status: 402 }), /my\.nextoffy\.com/);
  }
});

test("tools and structured answers in both providers' words", async () => {
  const service = (path) => api({ service: "X", url: `${url}${path}`, key: "k" });
  const schema = { type: "object", properties: {}, required: [], additionalProperties: false };
  const request = {
    model: "m", max_tokens: 9, system: "S", tools: [{ name: "look", description: "d", input_schema: schema }], output_config: { format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "text", text: "b" }, { type: "tool_use", id: "t1", name: "look", input: { q: 1 } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "found" }] }] }],
  };
  asked.length = 0;
  answer = () => ({ body: { choices: [{ message: { content: null, tool_calls: [{ id: "t2", function: { name: "look", arguments: '{"q":2}' } }] }, finish_reason: "tool_calls" }] } });
  assert.deepEqual(await completionsClient(service("/c")).messages.create(request), { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "look", input: { q: 2 } }] });
  assert.deepEqual(asked[0].body.messages.slice(2), [
    { role: "assistant", content: "b", tool_calls: [{ id: "t1", type: "function", function: { name: "look", arguments: '{"q":1}' } }] },
    { role: "tool", tool_call_id: "t1", content: "found" },
  ]);
  assert.equal(asked[0].body.response_format.json_schema.strict, true);

  const output = [{ type: "reasoning", encrypted_content: "z" }, { type: "function_call", call_id: "t3", name: "look", arguments: "{}" }];
  answer = () => ({ body: { status: "completed", output } });
  const client = responsesClient(service("/r"));
  const first = await client.messages.create(request);
  assert.equal(first.stop_reason, "tool_use");
  await client.messages.create({ ...request, messages: [{ role: "user", content: "a" }, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t3", content: [{ type: "image", source: { media_type: "image/png", data: "AA" } }] }] }] });
  const { body } = asked.at(-1);
  assert.equal(body.store, false);
  assert.equal(body.instructions, "S");
  assert.deepEqual(body.input.slice(1), [...output, { type: "function_call_output", call_id: "t3", output: [{ type: "input_image", image_url: "data:image/png;base64,AA" }] }]);
});

test("OpenAI: streamed words, a hang-up, and a failure that is told", async () => {
  answer = () => ({ events: [
    { type: "response.output_text.delta", delta: "Goodbye." },
    { type: "response.output_item.added", item: { type: "function_call", name: "end_call" } },
    { type: "response.completed", response: { status: "completed" } },
  ] });
  asked.length = 0;
  const talk = make().talk("i1", OPENAI);
  assert.equal((await turn(talk)).join(""), "Goodbye. [[END]]");
  assert.equal(asked[0].path, "/v1/responses");
  assert.equal(asked[0].headers["x-nextoffy-pass"], undefined);
  answer = () => ({ events: [{ type: "response.failed", response: { status: "failed", error: { code: "insufficient_quota", message: "no money" } } }] });
  await assert.rejects(turn(talk), (error) => error.status === 402);
});

test("NextOffy: hearing sends a WAV and tells the language from the words", async () => {
  asked.length = 0;
  answer = () => ({ body: { text: " 你好，我想问一下。 ", usage: { seconds: 1 } } });
  const hear = make().hear("i1", NEXTOFFY);
  assert.deepEqual(await hear.transcribe({ pcm: Buffer.alloc(48_000), language: "zh-CN" }), { text: "你好，我想问一下。", language: "zh" });
  assert.equal(asked[0].body.model, "qwen3-asr");
  assert.equal(asked[0].body.language, "zh");
  assert.equal(Buffer.from(asked[0].body.input_audio.data, "base64").subarray(0, 4).toString(), "RIFF");
  assert.deepEqual(await hear.transcribe({ pcm: Buffer.alloc(100) }), { text: "", language: "" });
});

test("NextOffy: 44.1 kHz speech arrives at 24 kHz, and is kept per model and voice", async () => {
  const second = Buffer.alloc(44_100 * 2);
  for (let i = 0; i < 44_100; i += 1) second.writeInt16LE(Math.round(8_000 * Math.sin((2 * Math.PI * 440 * i) / 44_100)), i * 2);
  answer = () => ({ headers: { "x-sound-rate": "44100", "x-sound-channels": "1" }, events: [
    ...[0, 30_001, 60_003].map((at, i, starts) => ({ type: "speech.audio.delta", audio: second.subarray(at, starts[i + 1]).toString("base64") })),
    { type: "speech.audio.done", usage: { seconds: 1 } },
  ] });
  asked.length = 0;
  const pcm = Buffer.concat(await all(make().speak("i1", NEXTOFFY).speak({ text: "Hello, how can I help you today?" })));
  assert.ok(Math.abs(pcm.length / 2 - 24_000) < 60, `${pcm.length / 2} samples`);
  let worst = 0;
  for (let i = 200; i < 23_000; i += 1) worst = Math.max(worst, Math.abs(pcm.readInt16LE(i * 2) - 8_000 * Math.sin((2 * Math.PI * 440 * i) / 24_000)));
  assert.ok(worst < 120, `off by ${worst}`);
  assert.deepEqual([asked[0].body.model, asked[0].body.voice, asked[0].body.language], ["ming-3-tts", "emma", "en"]);
  const name = (own) => SpeechCache.name({ engine: make().speak("i1", own), voice: own.voice, text: "Hello" });
  const names = [NEXTOFFY, { ...NEXTOFFY, nextoffy_voice: "ming-3-tts/james" }, { ...NEXTOFFY, nextoffy_voice: "qwen3-tts/ryan" }, OPENAI, { speak_provider: "elevenlabs" }].map(name);
  assert.equal(new Set(names).size, 5);
  assert.equal(names[4], SpeechCache.name({ text: "Hello" }), "what ElevenLabs spoke before is still found");
});

test("sound that needs no change passes, and stereo becomes mono", () => {
  const same = new Resampler({ rate: 24_000 });
  assert.deepEqual(Buffer.concat([same.push(Buffer.from([1, 0, 2])), same.push(Buffer.from([0])), same.flush()]), Buffer.from([1, 0, 2, 0]));
  const stereo = Buffer.alloc(48_000 * 4);
  for (let i = 0; i < 48_000; i += 1) (stereo.writeInt16LE(1_000, i * 4), stereo.writeInt16LE(3_000, i * 4 + 2));
  const mono = new Resampler({ rate: 48_000, channels: 2 }).push(stereo);
  assert.ok(Math.abs(mono.readInt16LE(20_000) - 2_000) <= 1);
});

test("OpenAI: a realtime model reads the text; an error reaches the call", async () => {
  const events = [];
  socketEvent = (event, send) => {
    events.push(event);
    if (event.type !== "response.create") return;
    send({ type: "response.output_audio.delta", delta: Buffer.from([1, 2]).toString("base64") });
    send({ type: "response.output_audio.delta", delta: Buffer.from([3, 4]).toString("base64") });
    send({ type: "response.done", response: { status: "completed" } });
  };
  asked.length = 0;
  const say = (signal) => all(make().speak("i1", { ...OPENAI, openai_voice: "gpt-realtime-2.1-mini/cedar" }).speak({ text: "Read me.", signal }));
  assert.deepEqual(Buffer.concat(await say()), Buffer.from([1, 2, 3, 4]));
  assert.equal(asked[0].path, "/v1/realtime?model=gpt-realtime-2.1-mini");
  assert.equal(events[1].session.audio.output.voice, "cedar");
  assert.equal(events[2].response.input[0].content[0].text, "Read me.");
  socketEvent = (event, send) => event.type === "response.create" && send({ type: "error", error: { code: "invalid_api_key", message: "no" } });
  await assert.rejects(say(), (error) => error.status === 401);
  await assert.rejects(say(AbortSignal.abort()), { name: "AbortError" });
  assert.equal(typeof openaiSpeak, "function");
});

test("live hearing says itself when a sentence is over, and sends nothing in silence", async () => {
  const sent = [];
  socketEvent = (event, send) => {
    sent.push(event.type);
    if (event.type === "open") send({ type: "session.created" });
    if (event.type === "input_audio_buffer.commit") {
      send({ type: "conversation.item.input_audio_transcription.delta", item_id: "a", delta: "We meet " });
      send({ type: "conversation.item.input_audio_transcription.delta", item_id: "a", delta: "on Monday" });
      send({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "We meet on Monday and that is it." });
    }
  };
  asked.length = 0;
  const partials = [];
  const loud = Buffer.alloc(FRAME_BYTES);
  for (let i = 0; i < FRAME_BYTES; i += 2) loud.writeInt16LE(i % 4 ? 9_000 : -9_000, i);
  let ears;
  const final = new Promise((resolve, reject) => {
    ears = make().hear("i1", NEXTOFFY).live({ onPartial: (text) => partials.push(text), onFinal: (text, language) => resolve([text, language]), onFailure: reject });
  });
  const frames = async (frame, count) => {
    for (let i = 0; i < count; i += 1) {
      ears.push(frame);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  await frames(loud, 30);
  await frames(Buffer.alloc(FRAME_BYTES), 100);
  assert.deepEqual(await final, ["We meet on Monday and that is it.", "en"]);
  assert.deepEqual(partials, ["We meet", "We meet on Monday"]);
  assert.equal(asked[0].path, "/ai/v1/realtime?model=qwen3-asr");
  assert.equal(asked[0].headers["x-nextoffy-pass"], "pass-1");
  assert.equal(sent[1], "session.update");
  assert.equal(sent.filter((type) => type === "input_audio_buffer.commit").length, 1);
  const before = sent.length;
  await frames(Buffer.alloc(FRAME_BYTES), 20);
  assert.equal(sent.length, before, "silence is not sent");
  ears.stop();
});

test("facts: Wikipedia for models without a web search, a provider's own search otherwise", async () => {
  const client = { messages: { create: async () => ({ content: [{ type: "text", text: '{"language":"zh","searches":["赤壁之战"]}' }] }) } };
  const places = [];
  const fetch = async (address) => {
    places.push(new URL(address));
    return { ok: true, json: async () => ({ query: { pages: [{ index: 1, title: "赤壁之战", extract: "公元208年……", fullurl: "https://zh.wikipedia.org/wiki/X" }] } }) };
  };
  const found = await research({ search: "wikipedia", client, model: "m", options: {}, question: "赤壁", fetch });
  assert.equal(places[0].hostname, "zh.wikipedia.org");
  assert.deepEqual(found.pages, [{ url: "https://zh.wikipedia.org/wiki/X", title: "赤壁之战", site: "Wikipedia", date: "" }]);

  // Busy for a moment, and one of two questions without an answer.
  let tries = 0;
  const busy = async (url, options) => {
    tries += 1;
    if (tries === 1) return { ok: true, json: async () => ({ error: { code: "ratelimited" } }) };
    if (tries === 2) return { ok: false, status: 500 };
    return fetch(url, options);
  };
  const two = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ language: "zh", searches: ["赤壁之战", "曹操"] }) }] }) } };
  const some = await research({ search: "wikipedia", client: two, model: "m", options: {}, question: "赤壁", fetch: busy, retryMs: 1 });
  assert.deepEqual([tries, some.pages.length], [3, 1]);
  await assert.rejects(research({ search: "wikipedia", client: two, model: "m", options: {}, question: "赤壁", fetch: async () => ({ ok: false, status: 500 }), retryMs: 1 }), /answered 500/);
  assert.match(found.notes, /208/);

  answer = () => ({ body: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Opened in 1932 ([a](https://a.example/x)).", annotations: [{ type: "url_citation", url: "https://www.a.example/x", title: "A" }] }] }] } });
  asked.length = 0;
  const talk = make().talk("i1", OPENAI);
  const web = await research({ ...talk, question: "bridge" });
  assert.deepEqual(asked[0].body.tools, [{ type: "web_search" }]);
  assert.equal(asked[0].body.max_tool_calls, 3);
  assert.deepEqual(web, { notes: "Opened in 1932 .", pages: [{ url: "https://www.a.example/x", title: "A", site: "a.example", date: "" }] });
});

test("languages and goodbyes are told from the words", () => {
  for (const [text, language] of [["Hey, can he come over tomorrow?", "en"], ["これは何ですか", "ja"], ["여보세요, 지금 계세요?", "ko"], ["Hola, quiero hablar con él por favor", "es"], ["Bonjour, je voudrais parler à votre chef", "fr"], ["Ich möchte bitte mit ihm sprechen", "de"], ["Vorrei parlare con il capo, è urgente", "it"], ["OK", ""], ["Taxi", ""]]) assert.equal(guessLanguage(text), language, text);
  for (const text of ["No, that's all, bye", "再见！", "Auf Wiederhören", "Au revoir", "안녕히 계세요"]) assert.ok(farewell(text), text);
  for (const text of ["Can he call me?", "你好", "I'd like to buy it"]) assert.ok(!farewell(text), text);
});
