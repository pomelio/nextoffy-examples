import assert from "node:assert/strict";
import { test } from "node:test";

import { EchoGuard } from "../echo.mjs";
import { FRAME_BYTES } from "../lib.mjs";
import { speech } from "./helpers.mjs";

/** How often (0 to 1) what is heard is taken for the bot, after the first half second. */
function judged({ bot, heard }) {
  const guard = new EchoGuard();
  let echo = 0;
  let judged = 0;
  for (let at = 0; at + FRAME_BYTES <= Math.min(bot.length, heard.length); at += FRAME_BYTES) {
    const now = 5_000 + (at / FRAME_BYTES) * 20;
    guard.sent(bot.subarray(at, at + FRAME_BYTES), now + 40);
    const verdict = guard.heard(heard.subarray(at, at + FRAME_BYTES), now);
    if (at < FRAME_BYTES * 50) continue;
    judged += 1;
    if (verdict) echo += 1;
  }
  return echo / judged;
}

/** `pcm` played by a phone: later, quieter, with a few reflections. */
function played(pcm, delay) {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length / 2; i += 1) {
    let value = 0;
    for (const [ms, gain] of [[0, 0.3], [13, 0.12], [31, -0.08], [57, 0.05]]) {
      const from = i - (delay + ms) * 24;
      if (from >= 0) value += pcm.readInt16LE(from * 2) * gain;
    }
    out.writeInt16LE(Math.round(value), i * 2);
  }
  return out;
}

test("the bot's own voice coming back is told from the caller's", () => {
  const bot = speech(5_000, 1);
  for (const delay of [100, 400, 900]) assert.ok(judged({ bot, heard: played(bot, delay) }) > 0.9, `echo after ${delay} ms`);
  for (const [seed, pitch] of [[5, 120], [6, 190], [7, 230]]) {
    assert.ok(judged({ bot, heard: speech(5_000, seed, pitch) }) < 0.1, `caller ${seed}`);
  }
});

test("nothing is an echo when the bot has not spoken for a while", () => {
  const bot = speech(1_000, 1);
  const guard = new EchoGuard();
  assert.equal(guard.heard(bot.subarray(0, FRAME_BYTES), 0), false);
  for (let i = 0; i < 50; i += 1) guard.sent(bot.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES), i * 20);
  assert.ok(guard.audible(1_500));
  assert.ok(!guard.audible(4_000));
});
