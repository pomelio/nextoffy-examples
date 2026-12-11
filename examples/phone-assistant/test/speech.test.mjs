import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_VOICE, speak, voiceFor } from "../speech.mjs";

const listing = (voices) => async (url) => {
  assert.match(String(url), /\/v1\/voices$/);
  return new Response(JSON.stringify({ voices }), { status: 200 });
};

test("the owner's voice wins; otherwise one their account may use", async () => {
  assert.equal(await voiceFor({ key: "k0", voice: "chosen", fetch: () => assert.fail("no lookup") }), "chosen");
  const voices = [
    { voice_id: "cloned1", category: "cloned" },
    { voice_id: "premade1", category: "premade" },
  ];
  assert.equal(await voiceFor({ key: "k1", fetch: listing(voices) }), "premade1");
  // Found once per key.
  assert.equal(await voiceFor({ key: "k1", fetch: () => assert.fail("cached") }), "premade1");
  assert.equal(await voiceFor({ key: "k2", fetch: listing([{ voice_id: "mine", category: "generated" }]) }), "mine");
  // A key without voices_read gets a default voice.
  const refused = async () => new Response(JSON.stringify({ detail: { status: "missing_permissions" } }), { status: 401 });
  assert.equal(await voiceFor({ key: "k4", fetch: refused }), DEFAULT_VOICE);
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
