import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { ffmpegArgs, photoCard, sttConfig, verifySignature } from "../lib.mjs";
import { runVoiceAgent } from "../intent.mjs";

test("signed events are verified and the speech provider is configured", () => {
  const secret = "test"; const t = 1000;
  const mac = createHmac("sha256", secret).update(`${t}.data`).digest("hex");
  assert.ok(verifySignature(secret, `t=${t},v1=${mac}`, "data", 1100));
  assert.ok(!verifySignature(secret, `t=${t},v1=${mac}`, "changed", 1100));
  assert.equal(sttConfig({}).language, undefined);
  assert.equal(sttConfig({ WHISPER_LANGUAGE: "english" }).language, "english");
  assert.throws(() => sttConfig({ STT_PROVIDER: "elevenlabs" }), /ELEVENLABS_API_KEY/);
  assert.ok(ffmpegArgs().includes("16000"));
});

test("the model invokes a photo tool for an explicit visual question", async () => {
  const captures = [];
  const client = { messages: { create: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "take_stage_photo", input: {} }] }) } };
  assert.deepEqual(await runVoiceAgent({ text: "What is on stage?", client, capture: async (shot) => captures.push(shot) }), { captured: true });
  assert.deepEqual(captures, [{ kind: "photo" }]);
  assert.match(photoCard({ file: "file-1", description: "The opera house." }), /Opera house|opera house/);
});

test("ordinary questions do not access the camera", async () => {
  const client = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "Hello!" }] }) } };
  assert.deepEqual(await runVoiceAgent({ text: "Hello", client, capture: () => assert.fail("unexpected capture") }), { answer: "Hello!", captured: false });
});

test("unknown tools and invalid video durations are rejected", async () => {
  for (const use of [{ name: "delete", input: {} }, { name: "record_stage_video", input: { seconds: 300 } }]) {
    const client = { messages: { create: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", ...use }] }) } };
    await assert.rejects(runVoiceAgent({ text: "test", client, capture: () => assert.fail("unexpected capture") }));
  }
});
