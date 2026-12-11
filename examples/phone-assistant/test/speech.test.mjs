import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_VOICE, speak, voiceFor } from "../speech.mjs";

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
