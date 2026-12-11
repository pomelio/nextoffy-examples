import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_VOICE, SpeechCache, speak, voiceFor } from "../speech.mjs";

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
  const hello = { installation: "01a2-ab", key: "k", voice: "", text: "Hi" };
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
