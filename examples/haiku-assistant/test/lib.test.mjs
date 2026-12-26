import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  MODEL,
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
