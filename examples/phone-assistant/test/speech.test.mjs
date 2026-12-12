import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtemp, readdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_VOICE, SpeechCache, speak, speechKey, transcribe, voiceFor } from "../speech.mjs";

test("the owner's voice wins; otherwise Sarah, without asking ElevenLabs", async () => {
  assert.equal(await voiceFor({ voice: "cjVigY5qzO86Huf0OWal" }), "cjVigY5qzO86Huf0OWal");
  assert.equal(await voiceFor({ voice: null }), DEFAULT_VOICE);
  assert.equal(await voiceFor({ voice: "not a voice id!" }), DEFAULT_VOICE);
  assert.equal(DEFAULT_VOICE, "EXAVITQu4vr4xnSDxMaL");
});

test("a refusal says ElevenLabs' reason", async () => {
  const fetch = async (url) =>
    String(url).endsWith("/voices")
      ? new Response(JSON.stringify({ voices: [{ voice_id: "v", category: "premade" }] }))
      : new Response(JSON.stringify({ detail: { status: "payment_required", message: "Upgrade." } }), { status: 402 });
  await assert.rejects(
    async () => {
      for await (const _ of speak({ key: "k3", text: "Hi", fetch })) {
        // Nothing comes.
      }
    },
    /text-to-speech answered 402 \(payment_required: Upgrade\.\)/,
  );
});

test("the greeting's audio is made once, then played from disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "speech-cache-"));
  let requests = 0;
  const cache = new SpeechCache({
    dir,
    async *speak({ text }) {
      requests += 1;
      yield Buffer.from(`${text}-1`);
      yield Buffer.from(`${text}-2`);
    },
  });
  const play = async (options) => {
    const parts = [];
    for await (const pcm of cache.speak(options)) parts.push(pcm);
    return Buffer.concat(parts).toString();
  };
  const hello = { installation: "01a2-ab", key: "k", voice: "", text: "Hi", kind: "greeting" };
  await cache.prepare(hello);
  assert.equal(await play(hello), "Hi-1Hi-2");
  assert.equal(requests, 1);
  // A new greeting (or voice) is made again, and only the latest is kept.
  assert.equal(await play({ ...hello, text: "Hello" }), "Hello-1Hello-2");
  assert.equal(requests, 2);
  assert.equal((await readdir(join(dir, "greetings", "01a2-ab"))).length, 1);
  await assert.rejects(play({ ...hello, installation: "../x" }), /bad installation/);
  // A greeting cut short is not kept.
  const stop = new AbortController();
  stop.abort();
  await play({ ...hello, text: "Cut", signal: stop.signal });
  await play({ ...hello, text: "Cut" });
  assert.equal(requests, 4);
});

test("speech to text is told the call's language once it is known", async () => {
  const forms = [];
  const fetch = async (_url, { body }) => {
    forms.push(body);
    return new Response(JSON.stringify({ text: " No, that's all ", language_code: "eng" }), { status: 200 });
  };
  const pcm = Buffer.alloc(4800);
  assert.deepEqual(await transcribe({ key: "k", pcm, fetch }), { text: "No, that's all", language: "eng" });
  await transcribe({ key: "k", pcm, language: "eng", fetch });
  assert.equal(forms[0].get("language_code"), null);
  assert.equal(forms[1].get("language_code"), "eng");
});

test("phrases are kept too: punctuation, case and spacing don't matter", async () => {
  const dir = await mkdtemp(join(tmpdir(), "speech-cache-"));
  const made = [];
  const cache = new SpeechCache({
    dir,
    limit: 2,
    async *speak({ text }) {
      made.push(text);
      yield Buffer.from(text);
    },
  });
  const play = async (text) => {
    const parts = [];
    for await (const pcm of cache.speak({ installation: "i1", key: "k", voice: "", text })) parts.push(pcm);
    return Buffer.concat(parts).toString();
  };
  assert.equal(speechKey("  Is there   ANYTHING else?! "), "is there anything else");
  assert.equal(speechKey("好的，再见！"), "好的 再见");
  await play("Is there anything else?");
  assert.equal(await play("is there anything else"), "Is there anything else?");
  await play("好的，再见！");
  assert.equal(await play("好的 再见"), "好的，再见！");
  assert.deepEqual(made, ["Is there anything else?", "好的，再见！"]);
  // Only `limit` phrases are kept: the least recently used goes first.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await play("Is there anything else?");
  await play("Goodbye!");
  assert.equal((await readdir(join(dir, "phrases", "i1"))).length, 2);
  await play("Is there anything else");
  await play("好的，再见");
  assert.deepEqual(made, ["Is there anything else?", "好的，再见！", "Goodbye!", "好的，再见"]);
  // Nothing but punctuation is spoken as is, never kept.
  await play("…");
  assert.equal(made.at(-1), "…");
});

test("phrases not played for 30 days are deleted; recent ones and the greeting stay", async () => {
  const dir = await mkdtemp(join(tmpdir(), "speech-cache-"));
  const cache = new SpeechCache({
    dir,
    async *speak({ text }) {
      yield Buffer.from(text);
    },
  });
  for await (const _ of cache.speak({ installation: "i1", key: "k", voice: "", text: "Old phrase" }));
  for await (const _ of cache.speak({ installation: "i1", key: "k", voice: "", text: "New phrase" }));
  for await (const _ of cache.speak({ installation: "i1", key: "k", voice: "", text: "Hi", kind: "greeting" }));
  const folder = join(dir, "phrases", "i1");
  const old = join(folder, SpeechCache.name({ voice: "", text: "Old phrase" }));
  const longAgo = new Date(Date.now() - 31 * 86_400_000);
  await utimes(old, longAgo, longAgo);
  assert.equal(await cache.sweep(), 1);
  assert.deepEqual(await readdir(folder), [SpeechCache.name({ voice: "", text: "New phrase" })]);
  assert.equal((await readdir(join(dir, "greetings", "i1"))).length, 1);
});
