import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  MODEL,
  buildPrompt,
  cleanReply,
  rateLimiter,
  verifySignature,
} from "../lib.mjs";

test("signatures verify within five minutes only", () => {
  const tag = createHmac("sha256", "nobs_s").update("1000.a,b").digest("hex");
  assert.ok(verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,b", 1100));
  assert.ok(!verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,b", 1400));
  assert.ok(!verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,c", 1000));
  assert.ok(!verifySignature("other", `t=1000,v1=${tag}`, "a,b", 1000));
  assert.ok(!verifySignature("nobs_s", "garbage", "a,b", 1000));
});

test("the prompt carries the conversation and the latest message", () => {
  const prompt = buildPrompt({ authorName: 'Bob "B"', text: "Lunch?", transcript: "Bob at 10:00:\nHi" });
  assert.match(prompt, /<conversation>\nBob at 10:00:\nHi\n<\/conversation>/);
  assert.match(prompt, /<latest_message from="Bob  B ">\nLunch\?/);
  assert.ok(!buildPrompt({ authorName: "Bob", text: "Hi", transcript: "" }).includes("<conversation>"));
});

test("SKIP and empty answers send nothing", () => {
  assert.equal(cleanReply("SKIP"), null);
  assert.equal(cleanReply(" skip. "), null);
  assert.equal(cleanReply(""), null);
  assert.equal(cleanReply(" Sure, Friday works. "), "Sure, Friday works.");
  assert.equal(cleanReply("x".repeat(3000)).length, 2000);
});

test("one reply per conversation per gap", () => {
  const allow = rateLimiter(1000);
  assert.ok(allow("c", 0));
  assert.ok(!allow("c", 500));
  assert.ok(allow("d", 500));
  assert.ok(allow("c", 1500));
});

test("the model is the cheapest Haiku", () => {
  assert.equal(MODEL, "claude-haiku-5-5");
});

test("copilot questions say where the owner is and keep the question apart", async () => {
  const { buildAskPrompt } = await import("../lib.mjs");
  const camera = buildAskPrompt({ ownerName: "Jay", question: "What building is this?", context: "meeting.camera", hasPicture: true });
  assert.match(camera, /screenshot is from the shared meeting stage/);
  assert.match(camera, /<question from="Jay">\nWhat building is this\?\n<\/question>/);
  const blind = buildAskPrompt({ ownerName: "Jay", question: "Hi", context: "meeting", hasPicture: false });
  assert.match(blind, /no picture is available/);
  const chat = buildAskPrompt({ ownerName: 'J"ay', question: "What now?", context: "chat", transcript: "Ava: hello" });
  assert.match(chat, /<conversation>\nAva: hello\n<\/conversation>/);
  assert.match(chat, /from="J ay"/);
});
